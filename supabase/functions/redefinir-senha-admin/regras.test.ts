// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/redefinir-senha-admin/regras.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { controlaCredenciais, motivoSemControle, senhaDoAdmin } from "./regras.ts";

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

// ------------------------------------------------------------ motivoSemControle
const v = (empresa_id: string, perfil = "Gestor", is_owner: boolean | null = false) => ({
  empresa_id,
  perfil,
  is_owner,
});
const admin = v(E1, "Admin");

test("motivoSemControle: administra todas as empresas em que o alvo entra → controla", () => {
  assert.equal(motivoSemControle([admin], [v(E1)]), null);
  assert.equal(motivoSemControle([admin, v(E2, "Admin")], [v(E1), v(E2)]), null);
  assert.equal(motivoSemControle([admin], []), null, "alvo sem acesso nenhum");
  assert.match(String(motivoSemControle([admin], [v(E1), v(E2)])), /outras empresas/);
  assert.match(String(motivoSemControle([v(E1)], [v(E1)])), /outras empresas/, "Gestor");
});

test("motivoSemControle: Admin que não é dono NÃO redefine a senha do dono (C-08)", () => {
  const dono = v(E1, "Admin", true);
  assert.match(String(motivoSemControle([admin], [dono])), /Só o dono/);
  assert.equal(motivoSemControle([dono], [dono]), null, "o dono redefine a de outro dono");
  // ser dono de OUTRA empresa não basta
  assert.match(
    String(motivoSemControle([dono, v(E2, "Admin")], [v(E1), v(E2, "Admin", true)])),
    /Só o dono/
  );
});

test("motivoSemControle: a senha do Admin Holding, que vê o grupo, só outro Admin Holding redefine", () => {
  const holding = v(E1, "Admin Holding");
  assert.match(String(motivoSemControle([admin], [holding])), /Admin Holding/);
  assert.match(String(motivoSemControle([v(E1, "Admin", true)], [holding])), /Admin Holding/);
  assert.equal(motivoSemControle([holding], [holding]), null);
  assert.equal(motivoSemControle([holding], [admin]), null);
  // Holding em outra empresa não vale nesta
  assert.match(
    String(motivoSemControle([admin, v(E2, "Admin Holding")], [holding])),
    /Admin Holding/
  );
});
