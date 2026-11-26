// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/trocar-empresa/regras.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bearerDaRequisicao,
  encerrarSessaoAlheia,
  sessaoEhDoChamador,
  vinculoParaTroca,
} from "./regras.ts";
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

// ------------------------------------------------- sessão emitida para a conta certa
const DONO = "00000000-0000-4000-8000-000000000001";
const OUTRO = "00000000-0000-4000-8000-000000000002";
const TOKEN_ALHEIO = "token.de.outra.conta";

test("sessaoEhDoChamador: só a sessão com token e do mesmo auth user do JWT", () => {
  assert.equal(sessaoEhDoChamador({ access_token: "a.b", user: { id: DONO } }, DONO), true);
  // magic link que saiu para outra conta (e-mail que trocou de dono, por exemplo)
  assert.equal(sessaoEhDoChamador({ access_token: "a.b", user: { id: OUTRO } }, DONO), false);
  // sem token ou sem usuário não serve como sessão nova
  assert.equal(sessaoEhDoChamador({ user: { id: DONO } }, DONO), false);
  assert.equal(sessaoEhDoChamador({ access_token: "a.b" }, DONO), false);
  assert.equal(sessaoEhDoChamador(null, DONO), false);
  assert.equal(sessaoEhDoChamador(undefined, DONO), false);
  // chamador sem id nunca casa (nem com sessão também sem id)
  assert.equal(sessaoEhDoChamador({ access_token: "a.b", user: {} }, ""), false);
});

/** admin falso: guarda as chamadas de signOut e responde o que o teste mandar. */
function adminFalso(resposta: () => Promise<{ error: { message: string } | null }>) {
  const chamadas: Array<[string, string]> = [];
  return {
    chamadas,
    auth: {
      admin: {
        signOut: (jwt: string, escopo: string) => {
          chamadas.push([jwt, escopo]);
          return resposta();
        },
      },
    },
  };
}

/** Captura o console.error durante `fn`. */
async function comConsoleError(fn: () => Promise<unknown>): Promise<string[]> {
  const original = console.error;
  const linhas: string[] = [];
  console.error = (...args: unknown[]) => {
    linhas.push(args.map(String).join(" "));
  };
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return linhas;
}

test("encerrarSessaoAlheia: encerra SÓ a sessão emitida (escopo local)", async () => {
  const admin = adminFalso(async () => ({ error: null }));
  const linhas = await comConsoleError(() => encerrarSessaoAlheia(admin, TOKEN_ALHEIO));
  assert.deepEqual(admin.chamadas, [[TOKEN_ALHEIO, "local"]]);
  assert.deepEqual(linhas, []);
});

test("encerrarSessaoAlheia: erro ou exceção do Auth não sobe e o log não leva o token", async () => {
  const comErro = adminFalso(async () => ({ error: { message: `falhou ${TOKEN_ALHEIO}` } }));
  const l1 = await comConsoleError(() => encerrarSessaoAlheia(comErro, TOKEN_ALHEIO));
  assert.equal(l1.length, 1);
  assert.ok(!l1[0].includes(TOKEN_ALHEIO));

  const lanca = adminFalso(async () => {
    throw new Error(`rede ${TOKEN_ALHEIO}`);
  });
  const l2 = await comConsoleError(() => encerrarSessaoAlheia(lanca, TOKEN_ALHEIO));
  assert.equal(l2.length, 1);
  assert.ok(!l2[0].includes(TOKEN_ALHEIO));
});

test("encerrarSessaoAlheia: sem token não chama o Auth", async () => {
  const admin = adminFalso(async () => ({ error: null }));
  await comConsoleError(() => encerrarSessaoAlheia(admin, ""));
  assert.deepEqual(admin.chamadas, []);
});
