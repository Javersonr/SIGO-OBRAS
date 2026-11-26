// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/_shared/auth-bridge.test.ts
//
// auth-bridge.ts importa o supabase-js por URL (esm.sh), que o Node não baixa: o gancho abaixo
// troca esse import por um módulo falso: createClient devolve o cliente anon do teste
// (globalThis.__anonFalso, usado na troca do magic link por sessão) ou lança.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(especificador, contexto, proximo) {
    if (especificador.startsWith("https://esm.sh/@supabase/supabase-js")) {
      return {
        shortCircuit: true,
        url:
          "data:text/javascript," +
          encodeURIComponent(
            "export const createClient = () => { if (globalThis.__anonFalso) return globalThis.__anonFalso; throw new Error('sem rede'); };"
          ),
      };
    }
    return proximo(especificador, contexto);
  },
});

// deno-lint-ignore no-explicit-any
const g = globalThis as any;
g.Deno = { env: { get: (k: string) => `valor-sintetico-${k}` } };

const { ensureAuthUser, montarSessao } = await import("./auth-bridge.ts");

// Dados sintéticos.
const AUTH_ID = "00000000-0000-4000-8000-0000000000a1";
const EMPRESA_1 = "00000000-0000-4000-8000-000000000001";
const EMAIL = "fulano@exemplo.test";
const META = { empresa_id: EMPRESA_1, perfil: "Gestor", is_super_admin: false };

/** Admin falso do Auth: registra as chamadas. */
function adminFalso(opcoes: { usuarios?: { id: string; email: string }[] } = {}) {
  const chamadas: { fn: string; args: unknown[] }[] = [];
  return {
    chamadas,
    auth: {
      admin: {
        listUsers: async (...args: unknown[]) => {
          chamadas.push({ fn: "listUsers", args });
          return { data: { users: opcoes.usuarios ?? [] }, error: null };
        },
        getUserById: async (...args: unknown[]) => {
          chamadas.push({ fn: "getUserById", args });
          return { data: { user: { id: args[0], email: EMAIL, app_metadata: {} } }, error: null };
        },
        updateUserById: async (...args: unknown[]) => {
          chamadas.push({ fn: "updateUserById", args });
          return { data: {}, error: null };
        },
        generateLink: async (...args: unknown[]) => {
          chamadas.push({ fn: "generateLink", args });
          return { data: { properties: { hashed_token: "hash-sintetico" } }, error: null };
        },
        createUser: async (...args: unknown[]) => {
          chamadas.push({ fn: "createUser", args });
          return { data: { user: { id: AUTH_ID, email: EMAIL } }, error: null };
        },
      },
    },
  };
}

const atualizacoes = (admin: ReturnType<typeof adminFalso>) =>
  admin.chamadas
    .filter((c) => c.fn === "updateUserById")
    .map((c) => c.args[1] as Record<string, unknown>);

test("conta-espelho já ligada: a atualização do app_metadata tira o banimento", async () => {
  const admin = adminFalso();
  const conta = await ensureAuthUser(admin, {
    email: EMAIL,
    authUserId: AUTH_ID,
    appMetadata: META,
  });
  assert.equal(conta.authUserId, AUTH_ID);
  const ups = atualizacoes(admin);
  assert.equal(ups.length, 1);
  assert.equal(ups[0].ban_duration, "none");
  assert.deepEqual(ups[0].app_metadata, META);
  assert.equal("password" in ups[0], false, "conta existente nunca recebe senha");
});

test("conta adotada pelo e-mail: a adoção e a atualização tiram o banimento", async () => {
  const admin = adminFalso({ usuarios: [{ id: AUTH_ID, email: EMAIL }] });
  const conta = await ensureAuthUser(admin, { email: EMAIL, authUserId: null, appMetadata: META });
  assert.equal(conta.authUserId, AUTH_ID);
  const ups = atualizacoes(admin);
  assert.equal(ups.length, 2);
  // 1ª: adoção (senha aleatória derruba as sessões de quem criou a conta), sem app_metadata
  assert.equal(typeof ups[0].password, "string");
  assert.equal(ups[0].ban_duration, "none");
  assert.equal("app_metadata" in ups[0], false);
  // 2ª: app_metadata
  assert.equal(ups[1].ban_duration, "none");
  assert.deepEqual(ups[1].app_metadata, META);
});

test("conta nova: nasce sem banimento (createUser) e não chama updateUserById", async () => {
  const admin = adminFalso();
  await ensureAuthUser(admin, { email: EMAIL, authUserId: null, appMetadata: META });
  assert.equal(admin.chamadas.filter((c) => c.fn === "createUser").length, 1);
  assert.equal(atualizacoes(admin).length, 0);
});

test("login: o banimento sai ANTES de emitir a sessão (recriado com a conta banida)", async () => {
  // conta adotada pelo e-mail (usuário apagado e cadastrado de novo: a conta antiga ficou banida)
  const admin = adminFalso({ usuarios: [{ id: AUTH_ID, email: EMAIL }] });
  // deno-lint-ignore no-explicit-any
  (admin as any).from = () => ({ update: () => ({ eq: async () => ({ error: null }) }) });
  g.__anonFalso = {
    auth: {
      verifyOtp: async () => {
        admin.chamadas.push({ fn: "verifyOtp", args: [] });
        return {
          data: { session: { access_token: "token-sintetico", user: { id: AUTH_ID } } },
          error: null,
        };
      },
    },
  };
  try {
    const sessao = await montarSessao(admin, {
      email: EMAIL,
      usuarioCustomId: "00000000-0000-4000-8000-0000000000c1",
      authUserId: null,
      empresa_id: EMPRESA_1,
      perfil: "Gestor",
      is_super_admin: false,
    });
    assert.equal(sessao.access_token, "token-sintetico");
  } finally {
    g.__anonFalso = undefined;
  }
  const ordem = admin.chamadas.map((c) => c.fn);
  const emitir = ordem.indexOf("generateLink");
  assert.ok(emitir > 0, "emitiu o magic link");
  const desbanidas = admin.chamadas
    .map((c, i) => ({ c, i }))
    .filter(
      ({ c }) =>
        c.fn === "updateUserById" && (c.args[1] as Record<string, unknown>).ban_duration === "none"
    );
  assert.equal(desbanidas.length, 2, "adoção e app_metadata tiram o banimento");
  assert.ok(
    desbanidas.every(({ i }) => i < emitir),
    "todas antes da emissão da sessão"
  );
});
