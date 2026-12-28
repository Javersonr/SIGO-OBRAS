// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/redefinir-senha-admin/regras.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { controlaCredenciais, podeRedefinirSenhaDeDono, senhaDoAdmin } from "./regras.ts";

// Dados sintéticos.
const E1 = "00000000-0000-4000-8000-000000000001";
const E2 = "00000000-0000-4000-8000-000000000002";

// ------------------------------------------------------------ senhaDoAdmin
test("senhaDoAdmin: sem senha no corpo → o sistema gera; senha provisória sempre", () => {
  for (const v of [undefined, null, ""]) {
    assert.deepEqual(senhaDoAdmin(v), { ok: true, senha: null, provisoria: true });
  }
});

test("senhaDoAdmin: senha escolhida pelo admin segue a política única (6 caracteres não passam mais)", () => {
  assert.deepEqual(senhaDoAdmin("abc123"), {
    ok: false,
    erro: "Senha deve ter ao menos 8 caracteres",
  });
  assert.deepEqual(senhaDoAdmin("abcdefg1"), {
    ok: false,
    erro: "Senha precisa de pelo menos 1 letra maiúscula",
  });
  assert.equal(senhaDoAdmin(12345678).ok, false);
  assert.equal(senhaDoAdmin("   ").ok, false);
});

test("senhaDoAdmin: senha boa é aceita (sem os espaços das pontas, como antes) e SEMPRE provisória", () => {
  assert.deepEqual(senhaDoAdmin("  Obra2026x "), {
    ok: true,
    senha: "Obra2026x",
    provisoria: true,
  });
});

// ------------------------------------------------------------ controlaCredenciais
test("controlaCredenciais: Admin, Admin Holding e dono; os outros perfis não", () => {
  for (const perfil of ["Admin", "Admin Holding"]) {
    assert.equal(controlaCredenciais({ perfil, is_owner: false }), true, perfil);
  }
  assert.equal(controlaCredenciais({ perfil: "Gestor", is_owner: true }), true);
  for (const perfil of ["Gestor", "Financeiro", "Cliente", null]) {
    assert.equal(controlaCredenciais({ perfil, is_owner: null }), false, String(perfil));
  }
});

// ------------------------------------------------------------ podeRedefinirSenhaDeDono
test("podeRedefinirSenhaDeDono: alvo que não é dono em lugar nenhum → qualquer admin autorizado", () => {
  assert.equal(
    podeRedefinirSenhaDeDono({
      chamadorSuperAdmin: false,
      vinculosChamador: [{ empresa_id: E1, is_owner: false }],
      vinculosAlvo: [{ empresa_id: E1, is_owner: false }],
    }),
    true
  );
  assert.equal(
    podeRedefinirSenhaDeDono({
      chamadorSuperAdmin: false,
      vinculosChamador: [],
      vinculosAlvo: [{ empresa_id: E1, is_owner: null }],
    }),
    true
  );
});

test("podeRedefinirSenhaDeDono: Admin que não é dono NÃO redefine a senha do dono (C-08)", () => {
  assert.equal(
    podeRedefinirSenhaDeDono({
      chamadorSuperAdmin: false,
      vinculosChamador: [{ empresa_id: E1, is_owner: false }],
      vinculosAlvo: [{ empresa_id: E1, is_owner: true }],
    }),
    false
  );
});

test("podeRedefinirSenhaDeDono: o dono redefine a de outro dono da MESMA empresa", () => {
  assert.equal(
    podeRedefinirSenhaDeDono({
      chamadorSuperAdmin: false,
      vinculosChamador: [{ empresa_id: E1, is_owner: true }],
      vinculosAlvo: [{ empresa_id: E1, is_owner: true }],
    }),
    true
  );
});

test("podeRedefinirSenhaDeDono: ser dono de OUTRA empresa não basta", () => {
  assert.equal(
    podeRedefinirSenhaDeDono({
      chamadorSuperAdmin: false,
      vinculosChamador: [
        { empresa_id: E1, is_owner: true },
        { empresa_id: E2, is_owner: false },
      ],
      vinculosAlvo: [
        { empresa_id: E1, is_owner: false },
        { empresa_id: E2, is_owner: true },
      ],
    }),
    false
  );
});

test("podeRedefinirSenhaDeDono: super admin real sempre pode", () => {
  assert.equal(
    podeRedefinirSenhaDeDono({
      chamadorSuperAdmin: true,
      vinculosChamador: [],
      vinculosAlvo: [{ empresa_id: E1, is_owner: true }],
    }),
    true
  );
});
