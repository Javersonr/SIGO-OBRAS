// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/trocar-empresa/regras.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { bearerDaRequisicao, vinculoParaTroca } from "./regras.ts";
import { ehPerfilCliente } from "../_shared/perfis.ts";

// Dados sintéticos.
const GRUPO = "00000000-0000-4000-8000-0000000000f1";
const staff = { perfil: "Operador", is_owner: false, grupo_id: GRUPO };
const dono = { perfil: "Admin", is_owner: true, grupo_id: GRUPO };
const cliente = { perfil: "Cliente", is_owner: false, grupo_id: GRUPO };

test("vinculoParaTroca: staff com vínculo troca com o próprio vínculo", () => {
  assert.deepEqual(vinculoParaTroca(staff, false), { permitido: true, vinculo: staff });
  assert.deepEqual(vinculoParaTroca(dono, false), { permitido: true, vinculo: dono });
  assert.deepEqual(vinculoParaTroca(staff, true), { permitido: true, vinculo: staff });
});

test("vinculoParaTroca: sem vínculo só o super admin entra (como Admin sem vínculo)", () => {
  assert.deepEqual(vinculoParaTroca(null, false), { permitido: false });
  assert.deepEqual(vinculoParaTroca(null, true), { permitido: true, vinculo: null });
});

test("vinculoParaTroca: vínculo Cliente NÃO vira sessão da empresa (C-01)", () => {
  assert.deepEqual(vinculoParaTroca(cliente, false), { permitido: false });
});

test("vinculoParaTroca: super admin com vínculo Cliente é tratado como super admin sem vínculo", () => {
  assert.deepEqual(vinculoParaTroca(cliente, true), { permitido: true, vinculo: null });
});

test("ehPerfilCliente: mesmo critério do login-custom (igualdade exata com 'Cliente')", () => {
  assert.equal(ehPerfilCliente("Cliente"), true);
  assert.equal(ehPerfilCliente("Admin"), false);
  assert.equal(ehPerfilCliente(null), false);
  assert.equal(ehPerfilCliente(undefined), false);
});

test("bearerDaRequisicao: extrai o token do Authorization (como o getCallerFromJWT)", () => {
  const req = (h: Record<string, string>) =>
    new Request("https://x.supabase.co/functions/v1/trocar-empresa", {
      method: "POST",
      headers: h,
    });
  assert.equal(bearerDaRequisicao(req({ authorization: "Bearer abc.def" })), "abc.def");
  assert.equal(bearerDaRequisicao(req({ Authorization: "bearer   abc.def  " })), "abc.def");
  assert.equal(bearerDaRequisicao(req({})), "");
});
