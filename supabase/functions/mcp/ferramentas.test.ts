// node --test supabase/functions/mcp/ferramentas.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FERRAMENTAS,
  INSTRUCOES,
  INSTRUCOES_BASE,
  permissoesEfetivas,
  PROMPTS,
} from "./ferramentas.ts";
import { INSTRUCOES_ARQUIVOS } from "./ferramentas-arquivos.ts";
import { INSTRUCOES_EDITAL } from "./ferramentas-edital.ts";
import { INSTRUCOES_ACERVO } from "./ferramentas-acervo.ts";
import { INSTRUCOES_ORCAMENTO } from "./ferramentas-orcamento.ts";
import { INSTRUCOES_HABILITACAO } from "./ferramentas-habilitacao.ts";
import {
  exigenciaDaFerramenta,
  NEGAR,
  NOMES_FERRAMENTAS,
} from "../_shared/conector/permissoes-ferramentas.ts";
import { camadaDaEmpresa } from "../_shared/conector/camada-empresa.ts";
import { criarFakeAdmin } from "../_shared/conector/testes/fake-admin.ts";
import type { ContextoMcp } from "./contexto.ts";

const E = "00000000-0000-4000-8000-000000000001";
const NOMES_QUE_GRAVAM_ARQUIVO = [
  "anexar_habilitacao",
  "anexar_acervo",
  "gerar_documentos_proposta",
  "gerar_declaracoes",
  "anexar_edital_por_url",
  "anexar_arquivo_do_chat",
];

function ctx(vinculo: ContextoMcp["vinculo"]): ContextoMcp {
  return {
    autorizacaoId: "00000000-0000-4000-8000-0000000000a1",
    cliente: "Claude",
    usuario: { id: "00000000-0000-4000-8000-0000000000b1", email: "u@exemplo.test", nome: "U" },
    empresa: { id: E, nome: "Empresa Teste", cnpj: "00.000.000/0001-00", uf: "MG" },
    vinculo,
    vinculoId: "00000000-0000-4000-8000-0000000000c1",
  };
}

/** Todo objeto com properties precisa de additionalProperties:false (desce em properties e items). */
function objetosAbertos(s: unknown, caminho = "inputSchema"): string[] {
  if (!s || typeof s !== "object") return [];
  const o = s as Record<string, unknown>;
  const abertos: string[] = [];
  const tipos = Array.isArray(o.type) ? o.type : [o.type];
  if ((tipos.includes("object") || o.properties) && o.additionalProperties !== false) {
    abertos.push(caminho);
  }
  if (o.properties && typeof o.properties === "object") {
    for (const [k, v] of Object.entries(o.properties)) {
      abertos.push(...objetosAbertos(v, `${caminho}.${k}`));
    }
  }
  if (o.items) abertos.push(...objetosAbertos(o.items, `${caminho}[]`));
  return abertos;
}

test("nomes de ferramenta únicos", () => {
  const nomes = FERRAMENTAS.map((f) => f.def.name);
  assert.equal(new Set(nomes).size, nomes.length);
  assert.equal(nomes[0], "empresa_atual");
});

test("todo def: title, anotações certas e inputSchema fechado em todos os objetos", () => {
  for (const { def } of FERRAMENTAS) {
    assert.ok(def.title, `${def.name}: sem title`);
    assert.ok(def.description, `${def.name}: sem description`);
    // só anexar_edital_por_url sai para a internet (baixa o edital de um link público)
    assert.equal(def.annotations.openWorldHint, def.name === "anexar_edital_por_url", def.name);
    assert.equal(typeof def.annotations.idempotentHint, "boolean", def.name);
    assert.equal(typeof def.annotations.readOnlyHint, "boolean", def.name);
    // o valor certo de cada uma é conferido em catalogo.test.ts
    if (!def.annotations.readOnlyHint)
      assert.equal(typeof def.annotations.destructiveHint, "boolean", def.name);
    assert.equal(def.inputSchema.type, "object", def.name);
    assert.ok(Array.isArray(def.inputSchema.required), `${def.name}: sem required`);
    assert.deepEqual(objetosAbertos(def.inputSchema), [], def.name);
  }
});

test("toda ferramenta registrada tem exigência diferente de NEGAR", () => {
  for (const { def } of FERRAMENTAS) {
    assert.notDeepEqual(exigenciaDaFerramenta(def.name, {}), NEGAR, def.name);
  }
});

test("INSTRUCOES: base com as 8 linhas, ≤ 4400 caracteres; cada parte ≤ 800", () => {
  assert.equal(INSTRUCOES_BASE.length, 8);
  assert.ok(INSTRUCOES.startsWith(INSTRUCOES_BASE[0]));
  // o teto era 4000 com as quatro partes do Plano 2; a parte da habilitação (≤ 800) e o texto novo das
  // instruções de arquivos e de orçamento somaram uns 1000 caracteres
  assert.ok(INSTRUCOES.length <= 4400, `INSTRUCOES com ${INSTRUCOES.length} caracteres`);
  // folga de ao menos 150 caracteres sob o teto: a próxima frase que alguém precisar acrescentar não estoura o limite
  assert.ok(
    INSTRUCOES.length <= 4400 - 150,
    `INSTRUCOES com ${INSTRUCOES.length} caracteres: faltou a folga de 150 sob o teto de 4400`
  );
  assert.ok(INSTRUCOES.endsWith(INSTRUCOES_HABILITACAO[INSTRUCOES_HABILITACAO.length - 1]));
  for (const [parte, linhas] of Object.entries({
    INSTRUCOES_ARQUIVOS,
    INSTRUCOES_EDITAL,
    INSTRUCOES_ACERVO,
    INSTRUCOES_ORCAMENTO,
    INSTRUCOES_HABILITACAO,
  })) {
    const total = linhas.reduce((s, l) => s + l.length, 0);
    assert.ok(total <= 800, `${parte} com ${total} caracteres`);
  }
});

test("nomes de prompt únicos", () => {
  const nomes = PROMPTS.map((p) => p.name);
  assert.equal(new Set(nomes).size, nomes.length);
});

test("empresa_atual: usuário, empresa com UF, permissões e ferramentas liberadas", async () => {
  const { admin, storage } = criarFakeAdmin();
  const leitor = ctx({
    perfil: "Usuario",
    ativo: true,
    permissoes: { Oportunidades: { Lista: { visualizar: true } } },
  });
  const f = FERRAMENTAS.find((x) => x.def.name === "empresa_atual")!;
  const r = await f.executar(
    {},
    { ctx: leitor, db: camadaDaEmpresa(admin, E), storage, fetchFn: fetch, agora: new Date() }
  );
  const sc = r.resultado.structuredContent as Record<string, unknown>;
  assert.equal(r.resultado.isError, false);
  assert.deepEqual(sc.usuario, { nome: "U", email: "u@exemplo.test" });
  assert.deepEqual(sc.empresa, {
    id: E,
    nome: "Empresa Teste",
    cnpj: "00.000.000/0001-00",
    uf: "MG",
  });
  assert.equal(sc.conectado_por, "Claude");
  assert.deepEqual(sc.permissoes, {
    ler_oportunidades_e_acervo: true,
    criar_oportunidade: false,
    editar_oportunidade: false,
    anexar_arquivos: false,
    editar_orcamento: false,
  });
  const ferramentas = sc.ferramentas as Record<string, boolean>;
  assert.deepEqual(
    Object.keys(ferramentas),
    FERRAMENTAS.map((x) => x.def.name)
  );
  assert.equal(ferramentas.empresa_atual, true);
  // quem só vê a Lista confere a habilitação, mas não grava arquivo pelo servidor
  assert.equal(ferramentas.checklist_habilitacao, true);
  for (const nome of NOMES_QUE_GRAVAM_ARQUIVO) assert.equal(ferramentas[nome], false, nome);
});

test("empresa_atual: com Lista e Arquivos → criar, as seis ferramentas da habilitação ficam liberadas", async () => {
  const { admin, storage } = criarFakeAdmin();
  const quemAnexa = ctx({
    perfil: "Usuario",
    ativo: true,
    permissoes: { Oportunidades: { Lista: { visualizar: true }, Arquivos: { criar: true } } },
  });
  const f = FERRAMENTAS.find((x) => x.def.name === "empresa_atual")!;
  const r = await f.executar(
    {},
    { ctx: quemAnexa, db: camadaDaEmpresa(admin, E), storage, fetchFn: fetch, agora: new Date() }
  );
  const ferramentas = (r.resultado.structuredContent as Record<string, unknown>)
    .ferramentas as Record<string, boolean>;
  for (const nome of [...NOMES_QUE_GRAVAM_ARQUIVO, "checklist_habilitacao"]) {
    assert.equal(ferramentas[nome], true, nome);
  }
  // sem editar a oportunidade nem o orçamento, o resto continua fechado
  assert.equal(ferramentas.registrar_atende, false);
  assert.equal(ferramentas.importar_orcamento, false);
});

test("permissoesEfetivas: editar_orcamento exige Lista/editar e Orçamento/editar", () => {
  const p = permissoesEfetivas(
    ctx({
      perfil: "Usuario",
      ativo: true,
      permissoes: { Oportunidades: { Lista: { editar: true }, Orcamento: { editar: true } } },
    })
  );
  assert.equal(p.editar_orcamento, true);
  assert.equal(p.editar_oportunidade, true);
  assert.equal(permissoesEfetivas(ctx({ perfil: "Admin" })).editar_orcamento, true);
});

/** §5 do contrato do Plano 2: [leitura, idempotentHint, obrigatórios]. */
const DO_CONTRATO: Record<string, [boolean, boolean, string[]]> = {
  empresa_atual: [true, true, []],
  gerar_link_envio: [false, false, ["alvo", "arquivos"]],
  status_envio: [true, true, ["link_id"]],
  registrar_arquivos: [false, false, ["link_id"]],
  // 18/11/2026: o arquivo que só existe na conversa chega em base64 (a rede do chat bloqueia a upload_url)
  anexar_arquivo_do_chat: [false, true, ["oportunidade_id", "nome", "conteudo_base64", "sha256"]],
  ler_edital_anexado: [true, true, ["oportunidade_id", "arquivo_id"]],
  buscar_oportunidades: [true, true, []],
  obter_oportunidade: [true, true, ["oportunidade_id"]],
  criar_ou_atualizar_oportunidade: [false, false, ["edital"]],
  registrar_atende: [false, true, ["oportunidade_id", "itens"]],
  adicionar_nota: [false, false, ["oportunidade_id", "texto"]],
  ler_acervo: [true, true, []],
  cadastrar_atestado: [
    false,
    false,
    ["confirmado_pelo_usuario", "tipo", "objeto", "quantitativos"],
  ],
  importar_orcamento: [false, false, ["oportunidade_id", "linhas"]],
  // desconto_pct OU valor_alvo: a ferramenta confere que veio um dos dois
  aplicar_desconto: [false, true, ["oportunidade_id"]],
  importar_cronograma: [false, true, ["oportunidade_id", "meses", "linhas"]],
  registrar_proposta: [false, false, ["oportunidade_id"]],
  ler_orcamento: [true, true, ["oportunidade_id"]],
  // §5 do plano da habilitação (09/10/2026)
  anexar_habilitacao: [false, true, ["oportunidade_id"]],
  anexar_acervo: [false, true, ["oportunidade_id"]],
  gerar_documentos_proposta: [false, true, ["oportunidade_id"]],
  gerar_declaracoes: [false, true, ["oportunidade_id", "itens"]],
  anexar_edital_por_url: [false, true, ["oportunidade_id", "url", "nome", "categoria"]],
  checklist_habilitacao: [true, true, ["oportunidade_id"]],
};

test("Plano 2 + habilitação + arquivo da conversa: as 24 ferramentas na ordem de NOMES_FERRAMENTAS, como no §5, e os 4 prompts", () => {
  assert.deepEqual(
    FERRAMENTAS.map((f) => f.def.name),
    [...NOMES_FERRAMENTAS]
  );
  assert.deepEqual(Object.keys(DO_CONTRATO), [...NOMES_FERRAMENTAS]);
  for (const { def } of FERRAMENTAS) {
    const [leitura, idempotente, obrigatorios] = DO_CONTRATO[def.name];
    assert.equal(def.annotations.readOnlyHint, leitura, `${def.name}: readOnlyHint`);
    assert.equal(def.annotations.idempotentHint, idempotente, `${def.name}: idempotentHint`);
    assert.deepEqual(
      [...(def.inputSchema.required as string[])].sort(),
      [...obrigatorios].sort(),
      `${def.name}: obrigatórios`
    );
  }
  assert.deepEqual(
    PROMPTS.map((p) => p.name),
    [
      "analisar_edital",
      "cadastrar_acervo",
      "orcamento_cronograma_licitacao",
      "montar_licitacao_completa",
    ]
  );
  assert.equal(FERRAMENTAS.length, 24);
  assert.equal(PROMPTS.length, 4);
});
