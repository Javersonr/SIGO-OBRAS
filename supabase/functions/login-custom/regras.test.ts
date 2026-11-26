// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/login-custom/regras.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cargaDoTokenTroca,
  ESCOPO_TROCA_SENHA,
  exigeTrocaDeSenha,
  impressaoDoHash,
  respostaTrocaObrigatoria,
  VALIDADE_TOKEN_TROCA_SEG,
} from "./regras.ts";

// Dados sintéticos.
const U1 = "00000000-0000-4000-8000-000000000001";
const HASH = "$2a$10$abcdefghijklmnopqrstuuRk7m1ZbH8Wn3l6eXbQ9cP0dTt5yVv2";

// ------------------------------------------------------------ exigeTrocaDeSenha
test("exigeTrocaDeSenha: só senha_provisoria === true exige a troca", () => {
  assert.equal(exigeTrocaDeSenha({ senha_provisoria: true }), true);
  for (const v of [false, null, undefined, "true", 1]) {
    assert.equal(exigeTrocaDeSenha({ senha_provisoria: v }), false, String(v));
  }
  assert.equal(exigeTrocaDeSenha(null), false);
});

test("exigeTrocaDeSenha: vale para qualquer perfil (Cliente e super admin inclusive)", () => {
  assert.equal(exigeTrocaDeSenha({ senha_provisoria: true, is_super_admin: true }), true);
  assert.equal(exigeTrocaDeSenha({ senha_provisoria: true, perfil: "Cliente" }), true);
});

// ------------------------------------------------------------ impressaoDoHash
test("impressaoDoHash: 16 primeiros hexadecimais do SHA-256 do hash", async () => {
  // SHA-256("abc") = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
  assert.equal(await impressaoDoHash("abc"), "ba7816bf8f01cfea");
  const v = await impressaoDoHash(HASH);
  assert.match(v, /^[0-9a-f]{16}$/);
  assert.equal(await impressaoDoHash(HASH), v, "determinística");
  assert.notEqual(await impressaoDoHash(HASH + "x"), v, "hash novo = impressão nova");
});

// ------------------------------------------------------------ cargaDoTokenTroca
test("cargaDoTokenTroca: escopo de troca, sub = id do usuario_custom, v = impressão", () => {
  assert.equal(ESCOPO_TROCA_SENHA, "troca-senha");
  assert.deepEqual(cargaDoTokenTroca(U1, "0123456789abcdef"), {
    escopo: "troca-senha",
    sub: U1,
    v: "0123456789abcdef",
  });
});

test("cargaDoTokenTroca: sem 'scope' nem empresa — nenhum portal aceita o token como dele", () => {
  const carga = cargaDoTokenTroca(U1, "0123456789abcdef") as Record<string, unknown>;
  assert.equal("scope" in carga, false);
  assert.equal("empresa_id" in carga, false);
});

test("VALIDADE_TOKEN_TROCA_SEG: 15 minutos", () => {
  assert.equal(VALIDADE_TOKEN_TROCA_SEG, 15 * 60);
});

// ------------------------------------------------------------ respostaTrocaObrigatoria
test("respostaTrocaObrigatoria: sem sessão, sem token de portal, sem empresa nem vínculo", () => {
  const usuario = {
    id: U1,
    email: "fulano@exemplo.test",
    nome_completo: "Fulano de Teste",
    empresa_id: "00000000-0000-4000-8000-000000000009",
    is_super_admin: true,
    senha_hash: HASH,
    senha_provisoria: true,
    auth_user_id: "00000000-0000-4000-8000-000000000002",
  };
  assert.deepEqual(respostaTrocaObrigatoria(usuario, "tok.assinado"), {
    troca_obrigatoria: true,
    must_change_password: true,
    token_troca: "tok.assinado",
    session: null,
    usuario: { email: "fulano@exemplo.test", nome_completo: "Fulano de Teste" },
  });
});
