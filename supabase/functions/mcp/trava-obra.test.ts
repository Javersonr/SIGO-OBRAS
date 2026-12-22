// node --test supabase/functions/mcp/trava-obra.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChamadaFake } from "../_shared/conector/testes/fake-admin.ts";
import { FERRAMENTAS } from "./ferramentas.ts";
import { sucesso, type Ferramenta } from "./registro.ts";
import { comTravaDeObra, gravaEmOportunidade } from "./trava-obra.ts";
import { E, montarDeps, OP, sc } from "./testes/deps-habilitacao.ts";

const OBRA = {
  id: "00000000-0000-4000-8000-0000000000c9",
  nome: "Obra Teste",
  status_nome: "Em andamento",
};
const comObra = (obra: unknown) =>
  montarDeps((c: ChamadaFake) =>
    c.tabela === "projeto" ? { data: obra ? [obra] : [] } : undefined
  );

function gravadora() {
  const recebidos: Record<string, unknown>[] = [];
  const f: Ferramenta = {
    def: {
      name: "grava",
      title: "Grava",
      description: "x",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: { oportunidade_id: { type: "string" }, valor: { type: "number" } },
        required: ["oportunidade_id"],
      },
      annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
    },
    async executar(args) {
      recebidos.push(args);
      return sucesso({ ok: true });
    },
  };
  return { f, recebidos };
}

test("toda ferramenta que grava com oportunidade_id tem a trava; as outras não ganham o parâmetro", () => {
  const travadas = FERRAMENTAS.filter(
    (f) => "confirmar_ganha" in (f.def.inputSchema.properties as Record<string, unknown>)
  ).map((f) => f.def.name);
  assert.deepEqual(
    travadas,
    FERRAMENTAS.filter(gravaEmOportunidade).map((f) => f.def.name)
  );
  assert.deepEqual([...travadas].sort(), [
    "adicionar_nota",
    "anexar_acervo",
    "anexar_arquivo_do_chat",
    "anexar_edital_por_url",
    "anexar_habilitacao",
    "aplicar_desconto",
    "criar_ou_atualizar_oportunidade",
    "gerar_declaracoes",
    "gerar_documentos_proposta",
    "gerar_link_envio",
    "importar_cronograma",
    "importar_orcamento",
    "registrar_atende",
    "registrar_proposta",
  ]);
});

test("oportunidade que já virou obra: nada é executado, e a resposta diz qual obra e como confirmar", async () => {
  const { f, recebidos } = gravadora();
  const m = comObra(OBRA);
  const r = await comTravaDeObra(f).executar({ oportunidade_id: OP, valor: 1 }, m.deps);
  assert.equal(r.resultado.isError, true);
  assert.deepEqual([sc(r).motivo, r.alvo, recebidos.length], ["ja_virou_obra", OP, 0]);
  assert.match(String(sc(r).erro), /já virou a obra "Obra Teste".*confirmar_ganha: true/s);
  assert.deepEqual(sc(r).obra, {
    nome: "Obra Teste",
    status: "Em andamento",
    link: "https://www.sigoobras.com.br/Projetos",
  });
  const consulta = m.fake.chamadas.find((c) => c.tabela === "projeto")!;
  assert.deepEqual(
    consulta.filtros.filter((x) => x.metodo === "eq" || x.metodo === "is").map((x) => x.args),
    [
      ["empresa_id", E],
      ["oportunidade_origem_id", OP],
      ["deleted_at", null],
    ]
  );
});

test("com a confirmação do usuário grava; a ferramenta não recebe o parâmetro da trava", async () => {
  const { f, recebidos } = gravadora();
  const args = { oportunidade_id: OP, valor: 1 };
  await comTravaDeObra(f).executar({ ...args, confirmar_ganha: true }, comObra(OBRA).deps);
  assert.deepEqual(recebidos, [args]);
  // só o booleano true vale
  for (const confirmar_ganha of ["true", 1, false, null]) {
    const r = await comTravaDeObra(f).executar({ ...args, confirmar_ganha }, comObra(OBRA).deps);
    assert.equal(sc(r).motivo, "ja_virou_obra");
  }
  assert.equal(recebidos.length, 1);
});

test("sem obra, sem id ou com id inválido: a ferramenta roda como antes", async () => {
  const { f, recebidos } = gravadora();
  await comTravaDeObra(f).executar({ oportunidade_id: OP }, comObra(null).deps);
  const m = comObra(OBRA);
  await comTravaDeObra(f).executar({}, m.deps);
  await comTravaDeObra(f).executar({ oportunidade_id: "x" }, m.deps);
  assert.equal(recebidos.length, 3);
  assert.equal(m.fake.chamadas.length, 0, "sem id válido não há o que consultar");
});

test("se não der para saber se virou obra, não grava: o erro do banco sobe", async () => {
  const { f, recebidos } = gravadora();
  const m = montarDeps((c) =>
    c.tabela === "projeto" ? { error: { message: "timeout" } } : undefined
  );
  await assert.rejects(
    () => comTravaDeObra(f).executar({ oportunidade_id: OP }, m.deps),
    /timeout/
  );
  assert.equal(recebidos.length, 0);
});
