// node --test supabase/functions/agente-despesas/camada.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { camadaDoAgente, ErroAgente, RPCS_AGENTE, traduzirErro } from "./camada.ts";
import { criarBanco, rpcsDoAgente } from "./teste-banco.ts";

const EMPRESA = "00000000-0000-4000-8000-00000000000a";
const OUTRA = "00000000-0000-4000-8000-00000000000b";

function montar() {
  const b = criarBanco();
  rpcsDoAgente(b);
  return { b, c: camadaDoAgente(b.admin, EMPRESA) };
}

const codigo = (cod: string) => (e: unknown) => e instanceof ErroAgente && e.codigo === cod;

test("empresa que não é UUID lança", () => {
  const b = criarBanco();
  assert.throws(() => camadaDoAgente(b.admin, "x"), codigo("id_invalido"));
});

test("tabela fora da lista lança antes do banco", async () => {
  const { b, c } = montar();
  // deno-lint-ignore no-explicit-any
  await assert.rejects(c.lerLinhas("usuario" as any, "id"), codigo("tabela_nao_permitida"));
  assert.equal(b.chamadas.length, 0);
});

test("leitura filtra a empresa e, quando a tabela tem, deleted_at", async () => {
  const { b, c } = montar();
  b.tabela("projeto").push(
    { id: "p1", empresa_id: EMPRESA, nome: "Obra Alfa", deleted_at: null },
    { id: "p2", empresa_id: OUTRA, nome: "Obra Beta", deleted_at: null },
    { id: "p3", empresa_id: EMPRESA, nome: "Obra Gama", deleted_at: "2026-01-01T00:00:00Z" }
  );
  b.tabela("agente_despesas_lote").push(
    { id: "l1", empresa_id: EMPRESA },
    { id: "l2", empresa_id: OUTRA }
  );
  const ps = await c.lerLinhas<{ id: string }>("projeto", "id,nome");
  assert.deepEqual(
    ps.map((p) => p.id),
    ["p1"]
  );
  const ls = await c.lerLinhas<{ id: string }>("agente_despesas_lote", "id");
  assert.deepEqual(
    ls.map((l) => l.id),
    ["l1"]
  );
});

test("INSERT força empresa_id e recusa empresa diferente", async () => {
  const { b, c } = montar();
  const [l] = await c.inserir<{ id: string }>("agente_despesas_item", [
    { lote_id: "x", indice: 0 },
  ]);
  assert.equal(b.tabela("agente_despesas_item")[0].empresa_id, EMPRESA);
  assert.ok(l.id);
  await assert.rejects(
    c.inserir("agente_despesas_item", [{ lote_id: "x", indice: 1, empresa_id: OUTRA }]),
    codigo("campo_proibido")
  );
  await assert.rejects(
    c.inserir("agente_despesas_item", [{ lote_id: "x", indice: 2, created_at: "2026-01-01" }]),
    codigo("campo_proibido")
  );
});

test("INSERT e UPDATE só nas três tabelas do agente", async () => {
  const { b, c } = montar();
  for (const t of [
    "transacao_financeira",
    "transacao_anexo",
    "agente_despesas_lancamento",
    "agente_despesas_config",
  ]) {
    // deno-lint-ignore no-explicit-any
    await assert.rejects(c.inserir(t as any, [{ a: 1 }]), codigo("tabela_nao_permitida"));
    // deno-lint-ignore no-explicit-any
    await assert.rejects(c.atualizar(t as any, EMPRESA, { a: 1 }), codigo("tabela_nao_permitida"));
  }
  assert.equal(b.chamadas.length, 0);
});

test("UPDATE filtra a empresa e recusa id, empresa_id e created_at no patch", async () => {
  const { b, c } = montar();
  const id1 = "00000000-0000-4000-8000-000000000001";
  const id2 = "00000000-0000-4000-8000-000000000002";
  b.tabela("agente_despesas_lote").push(
    { id: id1, empresa_id: EMPRESA, situacao: "aberto" },
    { id: id2, empresa_id: OUTRA, situacao: "aberto" }
  );
  assert.ok(await c.atualizar("agente_despesas_lote", id1, { situacao: "concluido" }));
  assert.equal(await c.atualizar("agente_despesas_lote", id2, { situacao: "concluido" }), null);
  assert.equal(b.tabela("agente_despesas_lote")[1].situacao, "aberto");
  for (const k of ["id", "empresa_id", "created_at"]) {
    await assert.rejects(
      c.atualizar("agente_despesas_lote", id1, { [k]: "x" }),
      codigo("campo_proibido")
    );
  }
});

test("INSERT repetido de documento por (lote_id, indice) devolve a linha existente", async () => {
  const { b, c } = montar();
  const linha = {
    lote_id: "l1",
    indice: 2,
    tipo: "recibo",
    arquivo_ref: "r",
    arquivo_sha256: "a".repeat(64),
  };
  const d1 = await c.inserirDocumento(linha);
  const d2 = await c.inserirDocumento({ ...linha, tipo: "nota_fiscal" });
  assert.equal(d1.id, d2.id);
  assert.equal(d2.tipo, "recibo");
  assert.equal(b.tabela("agente_despesas_documento").length, 1);
});

test("RPC fora da lista lança; as oito passam com p_empresa_id injetado", async () => {
  const { b, c } = montar();
  // deno-lint-ignore no-explicit-any
  await assert.rejects(c.rpc("financeiro_marcar_parcela" as any, {}), codigo("rpc_nao_permitida"));
  await assert.rejects(
    c.rpc("agente_despesas_buscar", { p_empresa_id: OUTRA }),
    codigo("campo_proibido")
  );
  assert.equal(b.chamadas.length, 0);
  assert.equal(RPCS_AGENTE.length, 8);
  for (const nome of RPCS_AGENTE) await c.rpc(nome, { p_x: 1 }).catch(() => undefined);
  const rpcs = b.chamadas.filter((x) => x.op === "rpc");
  assert.equal(rpcs.length, 8);
  for (const r of rpcs) assert.equal((r.payload as Record<string, unknown>).p_empresa_id, EMPRESA);
});

test("erro da RPC vira código do contrato, sem relançar o erro do banco", () => {
  const e = (m: string, code = "P0001") => traduzirErro({ message: m, code });
  assert.equal(e("agente_despesas:modo").codigo, "modo_mudou");
  assert.equal(e("agente_despesas:documento_nao_encontrado").codigo, "documento_nao_encontrado");
  assert.equal(e("agente_despesas:documento_ja_resolvido").codigo, "documento_ja_resolvido");
  assert.equal(e("agente_despesas:despesa_invalida").codigo, "despesa_invalida");
  const campo = e("agente_despesas:campo:p_indice");
  assert.equal(campo.codigo, "defeito");
  assert.equal(campo.interno, "campo:p_indice");
  assert.equal(e("agente_despesas:referencia:arquivo_ref").codigo, "defeito");
  assert.equal(e("duplicate key", "23505").codigo, "unico");
  const banco = e("conexão caiu com dados sensíveis", "08006");
  assert.equal(banco.codigo, "banco");
  assert.equal(banco.pg, "08006");
  assert.ok(!banco.message.includes("sensíveis"));
});

test("Storage recusa outro bucket e caminho fora de <empresa>/agente-despesas/", async () => {
  const { b, c } = montar();
  const bom = `${EMPRESA}/agente-despesas/real/2026/12/x.pdf`;
  await assert.rejects(c.storage.from("anexos").download(bom), codigo("caminho_proibido"));
  await assert.rejects(
    c.storage.from("comprovantes").download(`${EMPRESA}/outra-pasta/x.pdf`),
    codigo("caminho_proibido")
  );
  await assert.rejects(
    c.storage.from("comprovantes").download(`${OUTRA}/agente-despesas/real/x.pdf`),
    codigo("caminho_proibido")
  );
  await assert.rejects(
    c.storage.from("comprovantes").remove([bom, `${OUTRA}/agente-despesas/x.pdf`]),
    codigo("caminho_proibido")
  );
  await assert.rejects(
    c.storage.from("comprovantes").download(`${EMPRESA}/agente-despesas/../x.pdf`)
  );
  assert.equal(b.chamadasStorage.length, 0);
  const r = await c.storage.from("comprovantes").createSignedUploadUrl(bom);
  assert.ok(r.data?.signedUrl);
  // deno-lint-ignore no-explicit-any
  const s = c.storage.from("comprovantes") as any;
  assert.equal(s.upload, undefined);
  assert.equal(s.list, undefined);
});

test("não existe método de exclusão de linha", () => {
  const { c } = montar();
  const nomes = Object.keys(c);
  for (const proibido of ["excluir", "apagar", "delete", "remover", "upsert"]) {
    assert.ok(!nomes.includes(proibido), proibido);
  }
});
