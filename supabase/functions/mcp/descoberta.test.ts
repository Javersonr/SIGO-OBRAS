// node --test supabase/functions/mcp/descoberta.test.ts
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { PRAZO_DA_CHAVE_MS, responderDescoberta } from "./descoberta.ts";

const CORPO = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "server/discover",
  params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
});
const pedir = (resolver: Parameters<typeof responderDescoberta>[3], prazo?: number) =>
  responderDescoberta(new Headers(), CORPO, "teste@exemplo.test", resolver, prazo);

test("a mesma resposta 200 para quem tem acesso, para quem perdeu e com o banco fora ou lento", async () => {
  const erro = mock.method(console, "error", () => {});
  const respostas = await Promise.all([
    pedir(async () => ({ ok: true })),
    pedir(async () => ({ ok: false, motivo: "sem_vinculo" })),
    pedir(async () => ({ ok: false, motivo: "indisponivel" })),
    pedir(async () => {
      throw new Error("banco fora");
    }),
    pedir(() => new Promise(() => {}), 20),
  ]);
  for (const r of respostas) {
    assert.equal(r?.status, 200);
    assert.deepEqual(r, respostas[0]);
  }
  assert.match(respostas[0]?.body ?? "", /io\.modelcontextprotocol\/files/);
  erro.mock.restore();
});

test("chave inválida: null, para o index responder 401", async () => {
  assert.equal(await pedir(async () => ({ ok: false, motivo: "chave_invalida" })), null);
});

test("o prazo da chave deixa folga nos 2 s que o Claude espera", () => {
  assert.ok(PRAZO_DA_CHAVE_MS <= 1_500);
});
