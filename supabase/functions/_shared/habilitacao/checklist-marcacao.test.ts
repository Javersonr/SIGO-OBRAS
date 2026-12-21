// node --test supabase/functions/_shared/habilitacao/checklist-marcacao.test.ts
// A marcação que o Claude manda em habilitacao.outros_documentos (spec 2026-12-21 §B) e a cobertura da
// declaração feita com o modelo do próprio edital.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chaveDoItem, nomeArquivoDeclaracao } from "../documentos/declaracoes.ts";
import { sanearEdital } from "../edital/edital-regras.ts";
import {
  montarChecklist,
  tiposExigidosNoEdital,
  type ArquivoChecklist,
  type EntradaChecklist,
} from "./checklist.ts";

const MODELOS = [
  { chave: "nao_emprega_menor", titulo: "Declaração de que não emprega menor" },
  { chave: "me_epp", titulo: "Declaração ME/EPP" },
  { chave: "vinculo_rt", titulo: "Declaração de vínculo do RT" },
];

const pdfDoEdital = (titulo: string, assinatura: string | null = "assinado"): ArquivoChecklist => ({
  id: `pdf-${titulo}`,
  nome: nomeArquivoDeclaracao(titulo, "pdf"),
  pasta: null,
  categoria: null,
  origem: `declaracao:${chaveDoItem({ tipo: "texto", titulo, texto: "x" })}:pdf`,
  assinatura,
});

function checklist(
  outros: unknown[],
  extra: Partial<EntradaChecklist> & { extraido?: Record<string, unknown> } = {}
) {
  return montarChecklist({
    atende: null,
    arquivos: [],
    documentos: [],
    atestados: [],
    modelos: MODELOS,
    hojeISO: "2026-12-21",
    ...extra,
    extraido: { habilitacao: { outros_documentos: outros }, ...extra.extraido },
  });
}

test("tipos_documento: vale a marcação, mesmo com texto que as palavras não reconhecem", () => {
  const c = checklist([
    {
      descricao: "Prova de identidade do administrador",
      tipos_documento: ["documento_representante"],
    },
  ]);
  assert.deepEqual(c.outros_documentos[0].classificado_como, ["documento_representante"]);
  assert.equal(c.outros_documentos[0].situacao, "coberto");
  assert.equal(
    c.certidoes.find((x) => x.tipo === "documento_representante")?.exigido_no_edital,
    true
  );
});

test("tipos_documento: 'outro' e tipo inventado não contam: a linha continua em verificar", () => {
  const c = checklist([
    { descricao: "Licença do Corpo de Bombeiros", tipos_documento: ["outro", "licenca_x"] },
  ]);
  assert.deepEqual(c.outros_documentos[0].classificado_como, []);
  assert.equal(c.resumo.verificar, 1);
});

test("tipos_documento não esconde a declaração que a mesma linha pede", () => {
  const c = checklist([
    {
      descricao: "Balanço patrimonial e declaração do contador sobre os índices",
      tipos_documento: ["balanco_dre"],
    },
  ]);
  assert.equal(c.certidoes.find((x) => x.tipo === "balanco_dre")?.exigido_no_edital, true);
  assert.equal(c.outros_documentos[0].situacao, "verificar");
});

test("declaracao_modelo: exige o modelo da empresa; modelo que a empresa não tem é ignorado", () => {
  const c = checklist([
    { descricao: "Declaração de disponibilidade do profissional", declaracao_modelo: "vinculo_rt" },
    { descricao: "Declaração de sustentabilidade", declaracao_modelo: "nao_existe" },
  ]);
  assert.deepEqual(c.outros_documentos[0].classificado_como, ["declaracao:vinculo_rt"]);
  assert.deepEqual(
    c.declaracoes.map((d) => [d.chave, d.exigida_no_edital, d.situacao]),
    [["vinculo_rt", true, "falta"]]
  );
  assert.equal(c.outros_documentos[1].situacao, "verificar");
});

test("declaracao_titulo: o PDF gerado com o mesmo título cobre a exigência", () => {
  const titulo = "Declaração de dispensa de vistoria";
  const item = {
    descricao: "Vistoria facultativa: apresentar declaração (Anexo V)",
    declaracao_titulo: titulo,
  };
  const sem = checklist([item]);
  assert.deepEqual(
    sem.declaracoes.map((d) => [d.titulo, d.exigida_no_edital, d.situacao]),
    [[titulo, true, "falta"]]
  );
  assert.ok(
    sem.proximos_passos.some(
      (p) => p.includes("gerar_declaracoes") && p.includes(`título "${titulo}"`)
    )
  );

  const com = checklist([item], { arquivos: [pdfDoEdital(titulo, "pendente")] });
  assert.equal(com.resumo.verificar, 0);
  assert.deepEqual(
    com.declaracoes.map((d) => [d.exigida_no_edital, d.situacao]),
    [[true, "falta_assinar"]]
  );
});

test("sem marcação: o PDF do modelo do edital cobre a exigência que tem todas as palavras do título", () => {
  const c = checklist(
    [
      {
        descricao: "Atestado de vistoria ou declaração de dispensa de vistoria, conforme o Anexo V",
      },
    ],
    { arquivos: [pdfDoEdital("Declaração de dispensa de vistoria")] }
  );
  assert.equal(c.outros_documentos[0].situacao, "coberto");
  assert.equal(c.resumo.verificar, 0);
  assert.deepEqual(
    c.declaracoes.map((d) => [d.exigida_no_edital, d.situacao]),
    [[true, "ok"]]
  );
});

test("sem marcação: título vago, de outra declaração, ou exigência com duas declarações → verificar", () => {
  const caso = (titulo: string, descricao: string) =>
    checklist([{ descricao }], { arquivos: [pdfDoEdital(titulo)] }).outros_documentos[0].situacao;
  // só uma palavra significativa
  assert.equal(caso("Declaração de vistoria", "Declaração de vistoria do local"), "verificar");
  // palavras que não dizem o que é ("modelo", "anexo", "edital", "empresa")
  assert.equal(
    caso("Declaração modelo do edital", "Declaração conforme modelo do edital"),
    "verificar"
  );
  // fez a vistoria ≠ dispensou a vistoria
  assert.equal(
    caso("Declaração de vistoria técnica", "Declaração de dispensa de vistoria técnica"),
    "verificar"
  );
  // a outra declaração da mesma linha ficaria escondida
  assert.equal(
    caso(
      "Declaração de dispensa de vistoria",
      "Declaração de dispensa de vistoria e declaração de sustentabilidade ambiental"
    ),
    "verificar"
  );
});

test("no_portal: vira lembrete, não conta em verificar e não trava", () => {
  const c = checklist([
    { descricao: "Declaração de que cumpre a cota de aprendizagem", no_portal: true },
    { descricao: "Declaração de que não emprega menor", no_portal: true },
  ]);
  assert.deepEqual(
    c.outros_documentos.map((o) => o.situacao),
    ["no_portal", "no_portal"]
  );
  assert.deepEqual(c.declaracoes, []);
  assert.equal(c.resumo.verificar, 0);
  assert.equal(c.resumo.no_portal, 2);
  assert.ok(c.proximos_passos.some((p) => p.includes("portal da licitação") && p.includes("2")));
});

test("no_portal não esconde outra exigência: documento da mesma linha segue exigido", () => {
  const c = checklist([
    { descricao: "Alvará de funcionamento e declaração de que não emprega menor", no_portal: true },
    { descricao: "Atestado de visita técnica", no_portal: true },
    { descricao: "Certidão negativa de falência", no_portal: true },
  ]);
  assert.equal(c.certidoes.find((x) => x.tipo === "alvara")?.exigido_no_edital, true);
  // no portal só se marca declaração: o resto continua como estaria sem a marcação
  assert.deepEqual(
    c.outros_documentos.map((o) => o.situacao),
    ["no_portal", "verificar", "coberto"]
  );
});

test("licitação exclusiva ME/EPP: a declaração marcada no portal dispensa o arquivo", () => {
  const extraido = { exclusiva_me_epp: true };
  assert.deepEqual(
    checklist([], { extraido }).declaracoes.map((d) => d.chave),
    ["me_epp"]
  );
  const item = { descricao: "Declaração de enquadramento como ME/EPP", no_portal: true };
  assert.deepEqual(checklist([item], { extraido }).declaracoes, []);
  // pedida também em arquivo: continua exigida
  const emArquivo = { descricao: "Declaração de microempresa assinada, no envelope" };
  assert.deepEqual(
    checklist([item, emArquivo], { extraido }).declaracoes.map((d) => d.chave),
    ["me_epp"]
  );
});

test("exigência econômica 'outro' que é outro documento não vira balanço", () => {
  const tipos = (economica: unknown[]) => [
    ...tiposExigidosNoEdital({ habilitacao: { economica } }),
  ];
  assert.deepEqual(
    tipos([{ tipo: "outro", descricao: "Certidão negativa de recuperação judicial" }]),
    ["certidao_falencia"]
  );
  assert.deepEqual(tipos([{ tipo: "outro", descricao: "Boa situação financeira" }]), [
    "balanco_dre",
  ]);
  assert.deepEqual(tipos([{ tipo: "liquidez_geral", descricao: null }]), ["balanco_dre"]);
});

test("tiposExigidosNoEdital: a mesma leitura do checklist; sem análise, vazio", () => {
  assert.deepEqual([...tiposExigidosNoEdital(null)], []);
  assert.deepEqual(
    [
      ...tiposExigidosNoEdital({
        habilitacao: {
          outros_documentos: [
            { descricao: "CNDT" },
            { descricao: "RG do sócio", tipos_documento: ["documento_representante"] },
          ],
          registros: [{ tipo: "crea" }],
        },
      }),
    ].sort(),
    ["certidao_crea_pj", "cndt_trabalhista", "documento_representante"]
  );
});

test("sanearEdital: guarda só marcação válida, e nada quando ela não veio", () => {
  const { outros_documentos } = sanearEdital({
    habilitacao: {
      outros_documentos: [
        { descricao: "CNDT", pagina: 3 },
        {
          descricao: "Declaração X",
          tipos_documento: ["crf_fgts", "crf_fgts", "outro", 7],
          declaracao_modelo: "me_epp",
          declaracao_titulo: "  Declaração   X ",
          no_portal: true,
        },
        {
          descricao: "Y",
          tipos_documento: [],
          declaracao_modelo: "Não é chave",
          declaracao_titulo: "",
          no_portal: false,
        },
      ],
    },
  }).habilitacao;
  assert.deepEqual(outros_documentos, [
    { descricao: "CNDT", pagina: 3 },
    {
      descricao: "Declaração X",
      pagina: null,
      tipos_documento: ["crf_fgts"],
      declaracao_modelo: "me_epp",
      declaracao_titulo: "Declaração X",
      no_portal: true,
    },
    { descricao: "Y", pagina: null },
  ]);
});
