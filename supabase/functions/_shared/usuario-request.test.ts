// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/_shared/usuario-request.test.ts
//
// usuario-request.ts importa o supabase-js por URL (esm.sh), que o Node não baixa. O gancho
// abaixo troca esse import por um módulo falso que devolve o `admin` do teste, e um `Deno`
// mínimo dá as variáveis de ambiente. Assim o teste exercita o código de verdade da função.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(especificador, contexto, proximo) {
    if (especificador.startsWith("https://esm.sh/@supabase/supabase-js")) {
      return {
        shortCircuit: true,
        url:
          "data:text/javascript," +
          encodeURIComponent("export const createClient = () => globalThis.__adminFalso;"),
      };
    }
    return proximo(especificador, contexto);
  },
});

// deno-lint-ignore no-explicit-any
const g = globalThis as any;
g.Deno = { env: { get: (k: string) => `valor-sintetico-${k}` } };

const { usuarioDaRequisicao } = await import("./usuario-request.ts");

// Dados sintéticos.
const AUTH_ID = "00000000-0000-4000-8000-0000000000a1";
const EMPRESA_1 = "00000000-0000-4000-8000-000000000001";
const EMAIL = "fulano@exemplo.test";

interface Cenario {
  appMetadata: Record<string, unknown>;
  usuario: Record<string, unknown> | null;
  /** várias linhas ligadas à conta (substitui `usuario`) */
  usuarios?: Record<string, unknown>[];
  /** linhas do e-mail sem conta ligada (só quando nenhuma está ligada) */
  porEmail?: Record<string, unknown>[];
  vinculos: Record<string, unknown>[];
  erroVinculo?: { message: string } | null;
}

let consultas: { tabela: string; filtros: unknown[][] }[] = [];

/** Admin falso: getUser devolve o dono do token; from() registra os filtros de cada consulta. */
function montarAdmin(c: Cenario) {
  return {
    auth: {
      getUser: async () => ({
        data: { user: { id: AUTH_ID, email: EMAIL, app_metadata: c.appMetadata } },
        error: null,
      }),
    },
    from(tabela: string) {
      const registro = { tabela, filtros: [] as unknown[][] };
      consultas.push(registro);
      const resultado = () => {
        if (tabela === "usuario_custom") {
          const porAuthId = registro.filtros.some((f) => f[0] === "eq" && f[1] === "auth_user_id");
          if (porAuthId) return { data: c.usuarios ?? (c.usuario ? [c.usuario] : []), error: null };
          return { data: c.porEmail ?? [], error: null };
        }
        return { data: c.erroVinculo ? null : c.vinculos, error: c.erroVinculo ?? null };
      };
      // deno-lint-ignore no-explicit-any
      const q: any = {
        select: (...a: unknown[]) => (registro.filtros.push(["select", ...a]), q),
        eq: (...a: unknown[]) => (registro.filtros.push(["eq", ...a]), q),
        ilike: (...a: unknown[]) => (registro.filtros.push(["ilike", ...a]), q),
        is: (...a: unknown[]) => (registro.filtros.push(["is", ...a]), q),
        // a função não usa maybeSingle: com duplicata ele daria erro
        maybeSingle: async () => {
          throw new Error("maybeSingle não esperado");
        },
        then: (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) =>
          Promise.resolve(resultado()).then(ok, erro),
      };
      return q;
    },
  };
}

const req = () =>
  new Request("https://exemplo.test/fn", { headers: { Authorization: "Bearer x" } });
const usuario = (extra: Record<string, unknown> = {}) => ({
  email: EMAIL,
  is_super_admin: false,
  ativo: true,
  deleted_at: null,
  ...extra,
});
const vinculo = (extra: Record<string, unknown> = {}) => ({
  usuario_email: EMAIL,
  empresa_id: EMPRESA_1,
  perfil: "Gestor",
  ativo: true,
  deleted_at: null,
  ...extra,
});

function semConsole<T>(fn: () => Promise<T>): Promise<T> {
  const { error, warn } = console;
  console.error = () => {};
  console.warn = () => {};
  return fn().finally(() => {
    console.error = error;
    console.warn = warn;
  });
}

beforeEach(() => {
  consultas = [];
});

test("vínculo ativo na empresa da sessão: devolve o usuário (mesmo formato de antes)", async () => {
  g.__adminFalso = montarAdmin({
    appMetadata: { empresa_id: EMPRESA_1, perfil: "Gestor", is_super_admin: false },
    usuario: usuario(),
    vinculos: [vinculo()],
  });
  assert.deepEqual(await usuarioDaRequisicao(req()), {
    email: EMAIL,
    is_super_admin: false,
    empresa_id: EMPRESA_1,
  });
  const v = consultas.find((c) => c.tabela === "usuario_empresa");
  assert.ok(v, "leu o vínculo");
  assert.ok(v.filtros.some((f) => f[0] === "eq" && f[1] === "empresa_id" && f[2] === EMPRESA_1));
  assert.ok(v.filtros.some((f) => f[0] === "is" && f[1] === "deleted_at" && f[2] === null));
});

test("vínculo desativado: null (como sessão inválida)", async () => {
  g.__adminFalso = montarAdmin({
    appMetadata: { empresa_id: EMPRESA_1, perfil: "Gestor" },
    usuario: usuario(),
    vinculos: [vinculo({ ativo: false })],
  });
  assert.equal(await semConsole(() => usuarioDaRequisicao(req())), null);
});

test("vínculo virou Cliente: null", async () => {
  g.__adminFalso = montarAdmin({
    appMetadata: { empresa_id: EMPRESA_1, perfil: "Gestor" },
    usuario: usuario(),
    vinculos: [vinculo({ perfil: "Cliente" })],
  });
  assert.equal(await semConsole(() => usuarioDaRequisicao(req())), null);
});

test("cadastro inativo: null (como antes)", async () => {
  g.__adminFalso = montarAdmin({
    appMetadata: { empresa_id: EMPRESA_1 },
    usuario: usuario({ ativo: false }),
    vinculos: [vinculo()],
  });
  assert.equal(await semConsole(() => usuarioDaRequisicao(req())), null);
});

test("super admin só no token: null", async () => {
  g.__adminFalso = montarAdmin({
    appMetadata: { empresa_id: EMPRESA_1, is_super_admin: true },
    usuario: usuario({ is_super_admin: false }),
    vinculos: [vinculo()],
  });
  assert.equal(await semConsole(() => usuarioDaRequisicao(req())), null);
});

test("super admin real sem vínculo: passa, sem ler usuario_empresa", async () => {
  g.__adminFalso = montarAdmin({
    appMetadata: { empresa_id: EMPRESA_1, is_super_admin: true },
    usuario: usuario({ is_super_admin: true }),
    vinculos: [],
  });
  assert.deepEqual(await usuarioDaRequisicao(req()), {
    email: EMAIL,
    is_super_admin: true,
    empresa_id: EMPRESA_1,
  });
  assert.equal(
    consultas.some((c) => c.tabela === "usuario_empresa"),
    false
  );
});

test("erro ao ler o vínculo: null (fecha, não abre)", async () => {
  g.__adminFalso = montarAdmin({
    appMetadata: { empresa_id: EMPRESA_1 },
    usuario: usuario(),
    vinculos: [vinculo()],
    erroVinculo: { message: "falha sintética" },
  });
  assert.equal(await semConsole(() => usuarioDaRequisicao(req())), null);
});

test("duplicata ligada à MESMA conta (super em uma linha): passa como super (antes dava erro)", async () => {
  g.__adminFalso = montarAdmin({
    appMetadata: { empresa_id: EMPRESA_1, is_super_admin: true },
    usuario: null,
    usuarios: [usuario({ is_super_admin: false }), usuario({ is_super_admin: true })],
    vinculos: [],
  });
  assert.deepEqual(await usuarioDaRequisicao(req()), {
    email: EMAIL,
    is_super_admin: true,
    empresa_id: EMPRESA_1,
  });
});

test("recriado: nenhuma linha viva ligada à conta, cadastro novo pelo e-mail sem conta ligada", async () => {
  g.__adminFalso = montarAdmin({
    appMetadata: { empresa_id: EMPRESA_1, perfil: "Gestor" },
    usuario: null,
    porEmail: [usuario()],
    vinculos: [vinculo()],
  });
  assert.deepEqual(await usuarioDaRequisicao(req()), {
    email: EMAIL,
    is_super_admin: false,
    empresa_id: EMPRESA_1,
  });
  const q = consultas.filter((c) => c.tabela === "usuario_custom");
  assert.equal(q.length, 2);
  assert.ok(q[1].filtros.some((f) => f[0] === "is" && f[1] === "auth_user_id" && f[2] === null));
  assert.ok(q[1].filtros.some((f) => f[0] === "is" && f[1] === "deleted_at" && f[2] === null));
});

test("pelo e-mail, só a linha com o e-mail EXATO (curinga do ilike não casa outro)", async () => {
  g.__adminFalso = montarAdmin({
    appMetadata: { empresa_id: EMPRESA_1 },
    usuario: null,
    porEmail: [usuario({ email: "fulanoxexemplo.test" })],
    vinculos: [vinculo({ usuario_email: "fulanoxexemplo.test" })],
  });
  assert.equal(await semConsole(() => usuarioDaRequisicao(req())), null);
});

test("sem linha ligada e sem empresa nem super no token: não procura pelo e-mail", async () => {
  g.__adminFalso = montarAdmin({
    appMetadata: {},
    usuario: null,
    porEmail: [usuario()],
    vinculos: [],
  });
  assert.equal(await usuarioDaRequisicao(req()), null);
  assert.equal(consultas.filter((c) => c.tabela === "usuario_custom").length, 1);
});

test("todas as linhas ligadas desativadas: null", async () => {
  g.__adminFalso = montarAdmin({
    appMetadata: { empresa_id: EMPRESA_1 },
    usuario: null,
    usuarios: [usuario({ ativo: false }), usuario({ ativo: false })],
    vinculos: [vinculo()],
  });
  assert.equal(await semConsole(() => usuarioDaRequisicao(req())), null);
});
