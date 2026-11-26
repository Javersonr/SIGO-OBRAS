// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/alterar-senha/regras.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  camposDaSenhaNova,
  impressaoDoHash,
  modoDoPedido,
  MSG_TROCA_INVALIDA,
  subDaCargaDeTroca,
  trocaPermitida,
} from "./regras.ts";
import { cargaDoTokenTroca, impressaoDoHash as impressaoDoLogin } from "../login-custom/regras.ts";

// Dados sintéticos.
const U1 = "00000000-0000-4000-8000-000000000001";
const U2 = "00000000-0000-4000-8000-000000000002";
const HASH = "$2a$10$abcdefghijklmnopqrstuuRk7m1ZbH8Wn3l6eXbQ9cP0dTt5yVv2";
const AGORA = 1_800_000_000;

async function cenario() {
  const v = await impressaoDoLogin(HASH);
  // exp como o signPortalToken grava (verifyPortalToken já confere; aqui é a 2ª trava)
  const carga = { ...cargaDoTokenTroca(U1, v), exp: AGORA + 60 };
  const usuario = { id: U1, ativo: true, senha_provisoria: true, senha_hash: HASH };
  return { carga, usuario, impressaoAtual: await impressaoDoHash(HASH) };
}

// ------------------------------------------------------------ modoDoPedido
test("modoDoPedido: token_troca no corpo → modo sem JWT; sem ele → modo de sempre", () => {
  assert.equal(modoDoPedido({ token_troca: "a.b", nova_senha: "x" }), "token");
  // Tipo errado continua no modo token (e cai no 401), nunca escorrega para o JWT
  assert.equal(modoDoPedido({ token_troca: 123 }), "token");
  assert.equal(modoDoPedido({ senha_atual: "a", nova_senha: "b" }), "jwt");
  for (const v of [undefined, null, ""]) assert.equal(modoDoPedido({ token_troca: v }), "jwt");
  assert.equal(modoDoPedido(null), "jwt");
});

// ------------------------------------------------------------ impressão (paridade)
test("impressaoDoHash: igual à do login-custom (senão nenhum token valeria)", async () => {
  for (const h of [
    HASH,
    "abc",
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  ]) {
    assert.equal(await impressaoDoHash(h), await impressaoDoLogin(h), h);
  }
  assert.equal(await impressaoDoHash("abc"), "ba7816bf8f01cfea");
});

// ------------------------------------------------------------ subDaCargaDeTroca
test("subDaCargaDeTroca: só carga com escopo de troca e sub em texto", async () => {
  const { carga } = await cenario();
  assert.equal(subDaCargaDeTroca(carga), U1);
  assert.equal(subDaCargaDeTroca(null), null);
  assert.equal(subDaCargaDeTroca({ ...carga, escopo: "outro" }), null);
  assert.equal(subDaCargaDeTroca({ ...carga, sub: 1 }), null);
  assert.equal(subDaCargaDeTroca({ ...carga, sub: "" }), null);
  // token de portal do cliente/fornecedor não tem `escopo`
  assert.equal(
    subDaCargaDeTroca({ scope: "cliente", empresa_id: U2, sub: U1, exp: AGORA + 60 }),
    null
  );
});

// ------------------------------------------------------------ trocaPermitida
test("trocaPermitida: token do login + usuário provisório e ativo, hash igual → pode", async () => {
  const c = await cenario();
  assert.equal(trocaPermitida({ ...c, agoraSeg: AGORA }), true);
});

test("trocaPermitida: token reaproveitado depois da troca (hash mudou) → não pode", async () => {
  const c = await cenario();
  const usuario = { ...c.usuario, senha_hash: HASH + "novo", senha_provisoria: true };
  const impressaoAtual = await impressaoDoHash(usuario.senha_hash);
  assert.equal(trocaPermitida({ carga: c.carga, usuario, impressaoAtual, agoraSeg: AGORA }), false);
});

test("trocaPermitida: quem já não está com senha provisória → não pode", async () => {
  const c = await cenario();
  for (const p of [false, null, undefined]) {
    const usuario = { ...c.usuario, senha_provisoria: p };
    assert.equal(trocaPermitida({ ...c, usuario, agoraSeg: AGORA }), false, String(p));
  }
});

test("trocaPermitida: token de um usuário não serve para outro", async () => {
  const c = await cenario();
  const usuario = { ...c.usuario, id: U2 };
  assert.equal(trocaPermitida({ ...c, usuario, agoraSeg: AGORA }), false);
});

test("trocaPermitida: usuário inativo (nulo NÃO é ativo) ou ausente → não pode", async () => {
  const c = await cenario();
  for (const a of [false, null, undefined]) {
    const usuario = { ...c.usuario, ativo: a };
    assert.equal(trocaPermitida({ ...c, usuario, agoraSeg: AGORA }), false, String(a));
  }
  assert.equal(trocaPermitida({ ...c, usuario: null, agoraSeg: AGORA }), false);
});

test("trocaPermitida: escopo errado, sem impressão ou expirado → não pode", async () => {
  const c = await cenario();
  const base = { ...c, agoraSeg: AGORA };
  assert.equal(trocaPermitida({ ...base, carga: { ...c.carga, escopo: "cliente" } }), false);
  assert.equal(trocaPermitida({ ...base, carga: { ...c.carga, v: undefined } }), false);
  assert.equal(trocaPermitida({ ...base, impressaoAtual: null }), false);
  assert.equal(trocaPermitida({ ...base, carga: { ...c.carga, exp: AGORA - 1 } }), false);
  assert.equal(trocaPermitida({ ...base, carga: { ...c.carga, exp: undefined } }), false);
  assert.equal(trocaPermitida({ ...base, carga: null }), false);
});

test("MSG_TROCA_INVALIDA: uma mensagem só para qualquer falha", () => {
  assert.equal(MSG_TROCA_INVALIDA, "Pedido de troca inválido ou expirado. Entre novamente.");
});

// ------------------------------------------------------------ camposDaSenhaNova
test("camposDaSenhaNova: tira a provisória, zera a recuperação e marca a data", () => {
  assert.deepEqual(camposDaSenhaNova("$2a$10$novo", "2026-11-26T12:00:00.000Z"), {
    senha_hash: "$2a$10$novo",
    senha_provisoria: false,
    reset_token: null,
    reset_token_expira: null,
    reset_tentativas: 0,
    senha_alterada_em: "2026-11-26T12:00:00.000Z",
    updated_at: "2026-11-26T12:00:00.000Z",
  });
});
