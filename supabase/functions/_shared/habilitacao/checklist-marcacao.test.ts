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
  { chave: "requisitos_habilitacao", titulo: "Declaração de requisitos de habilitação" },
  { chave: "fato_impeditivo", titulo: "Declaração de fato impeditivo" },
  { chave: "me_epp", titulo: "Declaração ME/EPP" },
  { chave: "vinculo_rt", titulo: "Declaração de vínculo do RT" },
];

const pdfDoModelo = (chave: string): ArquivoChecklist => ({
  id: `pdf-${chave}`,
  nome: `Declaração - ${chave}.pdf`,
  pasta: null,
  categoria: null,
  origem: `declaracao:${chave}:pdf`,
  assinatura: "assinado",
});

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
    // a lista vazia é resposta ("nenhum destes tipos serve"), não ausência
    { descricao: "Y", pagina: null, tipos_documento: [] },
  ]);
});

// ─── a marcação soma às palavras: nunca esconde outra exigência da linha (revisão de 21/12) ────

const situacoes = (c: ReturnType<typeof checklist>) => c.outros_documentos.map((o) => o.situacao);
const exigidas = (c: ReturnType<typeof checklist>) =>
  c.declaracoes.filter((d) => d.exigida_no_edital).map((d) => [d.chave, d.situacao]);

test("modelo padrão marcado não esconde a outra declaração da linha", () => {
  const duas = checklist(
    [
      {
        descricao:
          "Declaração de que não emprega menor e declaração de que cumpre as normas de segurança do trabalho",
        declaracao_modelo: "nao_emprega_menor",
      },
    ],
    { arquivos: [pdfDoModelo("nao_emprega_menor")] }
  );
  assert.deepEqual(situacoes(duas), ["verificar"]);
  const umaComDoisModelos = checklist(
    [
      {
        descricao:
          "Declaração de que não emprega menor e de que cumpre os requisitos de habilitação",
        declaracao_modelo: "nao_emprega_menor",
      },
    ],
    { arquivos: [pdfDoModelo("nao_emprega_menor")] }
  );
  assert.deepEqual(exigidas(umaComDoisModelos), [
    ["nao_emprega_menor", "ok"],
    ["requisitos_habilitacao", "falta"],
  ]);
});

test("no_portal em linha com duas declarações não decide sozinho: verificar", () => {
  const c = checklist([
    {
      descricao:
        "Declaração de que não emprega menor, marcada no portal, e declaração de disponibilidade de equipe técnica, assinada e anexada",
      no_portal: true,
    },
  ]);
  assert.deepEqual(situacoes(c), ["verificar"]);
  assert.equal(c.resumo.no_portal, 0);
});

test("título do edital: só o PDF dele cobre; o de outra declaração parecida ou de um só modelo, não", () => {
  const unificada = checklist(
    [
      {
        descricao: "Declaração unificada, conforme Anexo IV",
        declaracao_titulo:
          "Declaração unificada de que não emprega menor, inexistência de fato impeditivo e cumprimento dos requisitos de habilitação",
      },
    ],
    { arquivos: [pdfDoModelo("nao_emprega_menor")] }
  );
  assert.equal(exigidas(unificada)[0][1], "falta");
  // os três modelos que o título cita, todos na pasta: cobrem
  const comOsTres = checklist(
    [
      {
        descricao: "Declaração unificada, conforme Anexo IV",
        declaracao_titulo:
          "Declaração de que não emprega menor, de inexistência de fato impeditivo e de que cumpre os requisitos de habilitação",
      },
    ],
    {
      arquivos: ["nao_emprega_menor", "fato_impeditivo", "requisitos_habilitacao"].map(pdfDoModelo),
    }
  );
  assert.ok(exigidas(comOsTres).every(([, s]) => s === "ok"));

  const parecidas = checklist(
    [
      { descricao: "Anexo V", declaracao_titulo: "Declaração de responsabilidade técnica" },
      {
        descricao: "Anexo VI",
        declaracao_titulo: "Declaração de vínculo e de responsabilidade técnica do profissional",
      },
    ],
    { arquivos: [pdfDoEdital("Declaração de responsabilidade técnica")] }
  );
  assert.deepEqual(
    exigidas(parecidas).map(([, s]) => s),
    ["ok", "falta"]
  );
  // o mesmo título com "(Anexo V)" a mais é a mesma declaração
  const comAnexo = checklist(
    [
      {
        descricao: "Anexo V",
        declaracao_titulo: "Declaração de responsabilidade técnica (Anexo V)",
      },
    ],
    { arquivos: [pdfDoEdital("Declaração de responsabilidade técnica")] }
  );
  assert.deepEqual(exigidas(comAnexo), [["edital_declaracao_de_responsabilidade_tecnica", "ok"]]);
});

test("a negação muda a declaração: o PDF da visita não cobre a de não realização", () => {
  const visita = [pdfDoEdital("Declaração de visita técnica")];
  const semMarca = checklist(
    [{ descricao: "Declaração de que optou por não realizar a visita técnica" }],
    { arquivos: visita }
  );
  assert.deepEqual(situacoes(semMarca), ["verificar"]);
  const marcada = checklist(
    [
      {
        descricao: "Anexo VII",
        declaracao_titulo: "Declaração de não realização de visita técnica",
      },
    ],
    { arquivos: visita }
  );
  assert.equal(exigidas(marcada)[0][1], "falta");
});

test("sem marcação, um PDF do modelo do edital cobre uma linha só", () => {
  const c = checklist(
    [
      { descricao: "Declaração de indicação do responsável técnico" },
      { descricao: "Declaração de anuência do responsável técnico, assinada por ele" },
    ],
    { arquivos: [pdfDoEdital("Declaração de responsável técnico")] }
  );
  assert.deepEqual(situacoes(c), ["verificar", "verificar"]);
});

test("tipos_documento vazio = nenhum serve: com documento achado pelas palavras, verificar e nada é exigido", () => {
  const c = checklist([{ descricao: "Alvará sanitário", tipos_documento: [] }]);
  assert.deepEqual(situacoes(c), ["verificar"]);
  assert.deepEqual(
    c.certidoes.filter((x) => x.exigido_no_edital),
    []
  );
  // a lista marcada que deixa de fora um documento que o texto pede também fica em verificar
  const faltou = checklist([
    {
      descricao: "Balanço patrimonial e certidão negativa de falência",
      tipos_documento: ["balanco_dre"],
    },
  ]);
  assert.deepEqual(situacoes(faltou), ["verificar"]);
});

test("licitação exclusiva: a declaração ME/EPP pelo modelo do edital não é pedida duas vezes", () => {
  const extraido = { exclusiva_me_epp: true };
  const titulo = "Declaração de microempresa ou empresa de pequeno porte";
  const item = { descricao: "Declaração de enquadramento (Anexo III)", declaracao_titulo: titulo };
  const antes = checklist([item], { extraido });
  assert.deepEqual(
    exigidas(antes).map(([chave]) => chave),
    [chaveDoItem({ tipo: "texto", titulo, texto: "" })]
  );
  const depois = checklist([item], { extraido, arquivos: [pdfDoEdital(titulo)] });
  assert.deepEqual(
    exigidas(depois).map(([, s]) => s),
    ["ok"]
  );
});

test("exigência econômica 'outro' que fala em balanço e em outro documento pede os dois", () => {
  const tipos = (descricao: string) =>
    [
      ...tiposExigidosNoEdital({ habilitacao: { economica: [{ tipo: "outro", descricao }] } }),
    ].sort();
  for (const d of [
    "Balanço dos dois últimos exercícios e certidão negativa de falência",
    "Balanços patrimoniais dos 2 últimos exercícios e certidão negativa de falência",
  ]) {
    assert.deepEqual(tipos(d), ["balanco_dre", "certidao_falencia"], d);
  }
  assert.deepEqual(tipos("Balanço de abertura, registrado com o contrato social"), [
    "balanco_dre",
    "contrato_social",
  ]);
});
