// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/_shared/sessoes-auth.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  derrubarOutrasSessoes,
  deveDerrubarOutrasSessoes,
  ehLimiteDoAuth,
  revogarSessoesAuth,
  senhaAleatoriaAuth,
} from "./sessoes-auth.ts";

// Dados sintéticos.
const AUTH_ID = "00000000-0000-4000-8000-0000000000a1";
const EMPRESA_A = "00000000-0000-4000-8000-000000000001";
const EMPRESA_B = "00000000-0000-4000-8000-000000000002";
const TOKEN = "token-sintetico-do-chamador";

/** Admin falso: registra as chamadas ao Auth e devolve o que o teste mandar. */
function adminFalso(
  opcoes: {
    signOut?: (n: number) => { error: { message: string } | null } | Promise<never>;
    updateErro?: { message: string } | null;
    usuarios?: { id: string; email: string }[];
  } = {}
) {
  const chamadas: { fn: string; args: unknown[] }[] = [];
  let nSignOut = 0;
  return {
    chamadas,
    auth: {
      admin: {
        signOut: async (...args: unknown[]) => {
          chamadas.push({ fn: "signOut", args });
          nSignOut++;
          return opcoes.signOut ? await opcoes.signOut(nSignOut) : { error: null };
        },
        updateUserById: async (...args: unknown[]) => {
          chamadas.push({ fn: "updateUserById", args });
          return { data: {}, error: opcoes.updateErro ?? null };
        },
        listUsers: async (...args: unknown[]) => {
          chamadas.push({ fn: "listUsers", args });
          return { data: { users: opcoes.usuarios ?? [] }, error: null };
        },
      },
    },
  };
}

function semConsoleError<T>(fn: () => Promise<T>): Promise<{ r: T; logs: string[] }> {
  const original = console.error;
  const logs: string[] = [];
  console.error = (...a: unknown[]) => logs.push(a.map(String).join(" "));
  return fn()
    .then((r) => ({ r, logs }))
    .finally(() => (console.error = original));
}

// ------------------------------------------------------------ senhaAleatoriaAuth
test("senhaAleatoriaAuth: 32 bytes em base64url (43 caracteres, sem padding) e sempre diferente", () => {
  const vistas = new Set<string>();
  for (let i = 0; i < 50; i++) {
    const s = senhaAleatoriaAuth();
    assert.match(s, /^[A-Za-z0-9_-]{43}$/);
    vistas.add(s);
  }
  assert.equal(vistas.size, 50);
});

// ------------------------------------------------------------ deveDerrubarOutrasSessoes
test("deveDerrubarOutrasSessoes: só quando a empresa MUDA", () => {
  assert.equal(deveDerrubarOutrasSessoes(EMPRESA_A, EMPRESA_B), true);
  assert.equal(deveDerrubarOutrasSessoes(EMPRESA_A, EMPRESA_A), false);
  // primeira sessão (conta sem empresa gravada): nada a derrubar
  assert.equal(deveDerrubarOutrasSessoes(null, EMPRESA_A), false);
  assert.equal(deveDerrubarOutrasSessoes("", EMPRESA_A), false);
  assert.equal(deveDerrubarOutrasSessoes(undefined, EMPRESA_A), false);
});

// ------------------------------------------------------------ derrubarOutrasSessoes
test("derrubarOutrasSessoes: signOut(token, 'others') — mantém a sessão do token", async () => {
  const admin = adminFalso();
  assert.equal(await derrubarOutrasSessoes(admin, TOKEN), true);
  assert.deepEqual(admin.chamadas, [{ fn: "signOut", args: [TOKEN, "others"] }]);
});

test("derrubarOutrasSessoes: tenta de novo uma vez quando o Auth falha", async () => {
  const admin = adminFalso({
    signOut: (n) => ({ error: n === 1 ? { message: "instável" } : null }),
  });
  const { r } = await semConsoleError(() => derrubarOutrasSessoes(admin, TOKEN));
  assert.equal(r, true);
  assert.equal(admin.chamadas.length, 2);
});

test("derrubarOutrasSessoes: duas falhas (ou exceção) devolvem false, nunca lançam, e o log não leva o token", async () => {
  const comErro = adminFalso({ signOut: () => ({ error: { message: "fora do ar" } }) });
  const a = await semConsoleError(() => derrubarOutrasSessoes(comErro, TOKEN));
  assert.equal(a.r, false);
  assert.equal(comErro.chamadas.length, 2);
  assert.ok(a.logs.length > 0);
  assert.ok(a.logs.every((l) => !l.includes(TOKEN)));

  const lanca = adminFalso({ signOut: () => Promise.reject(new Error(`falhou ${TOKEN}`)) });
  const b = await semConsoleError(() => derrubarOutrasSessoes(lanca, TOKEN));
  assert.equal(b.r, false);
  assert.ok(b.logs.every((l) => !l.includes(TOKEN)));
});

test("derrubarOutrasSessoes: sem token não chama o Auth", async () => {
  const admin = adminFalso();
  const { r } = await semConsoleError(() => derrubarOutrasSessoes(admin, ""));
  assert.equal(r, false);
  assert.equal(admin.chamadas.length, 0);
});

// ------------------------------------------------------------ revogarSessoesAuth
test("revogarSessoesAuth: derruba trocando a senha do Auth por uma aleatória (nunca a do usuário)", async () => {
  const admin = adminFalso();
  await revogarSessoesAuth(admin, { email: "fulano@exemplo.test", authUserId: AUTH_ID });
  assert.equal(admin.chamadas.length, 1);
  const [id, attrs] = admin.chamadas[0].args as [string, Record<string, unknown>];
  assert.equal(admin.chamadas[0].fn, "updateUserById");
  assert.equal(id, AUTH_ID);
  assert.deepEqual(Object.keys(attrs), ["password"]);
  assert.match(String(attrs.password), /^[A-Za-z0-9_-]{43}$/);
});

test("revogarSessoesAuth: sem o id, acha a conta pelo e-mail (como antes); sem conta, não faz nada", async () => {
  const admin = adminFalso({ usuarios: [{ id: AUTH_ID, email: "Fulano@Exemplo.test" }] });
  await revogarSessoesAuth(admin, { email: "fulano@exemplo.test", authUserId: null });
  assert.deepEqual(
    admin.chamadas.map((c) => c.fn),
    ["listUsers", "updateUserById"]
  );
  assert.equal(admin.chamadas[1].args[0], AUTH_ID);

  const vazio = adminFalso();
  await revogarSessoesAuth(vazio, { email: "ninguem@exemplo.test" });
  assert.deepEqual(
    vazio.chamadas.map((c) => c.fn),
    ["listUsers"]
  );
});

test("revogarSessoesAuth: erro do Auth é lançado (o chamador registra e segue)", async () => {
  const admin = adminFalso({ updateErro: { message: "falhou" } });
  await assert.rejects(revogarSessoesAuth(admin, { email: "x@exemplo.test", authUserId: AUTH_ID }));
});

// ------------------------------------------------------------ ehLimiteDoAuth
test("ehLimiteDoAuth: reconhece o 429 do GoTrue", () => {
  assert.equal(ehLimiteDoAuth({ status: 429, message: "rate limit" }), true);
  assert.equal(ehLimiteDoAuth({ status: 400 }), false);
  assert.equal(ehLimiteDoAuth(new Error("x")), false);
  assert.equal(ehLimiteDoAuth(null), false);
});

// ------------------------------------------------------------ guarda do código
// O ponto do Lote 3: a senha do SIGO nunca mais vai para o Auth. Varre o código das funções (sem os
// testes) e só aceita `password:` com a senha aleatória; `signInWithPassword` não pode voltar.
test("nenhuma função envia ao Auth outra senha que não a aleatória", () => {
  const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
  const arquivos: string[] = [];
  const andar = (dir: string) => {
    for (const nome of readdirSync(dir)) {
      if (nome === "node_modules" || nome.startsWith(".")) continue;
      const p = join(dir, nome);
      if (statSync(p).isDirectory()) andar(p);
      else if (nome.endsWith(".ts") && !nome.endsWith(".test.ts")) arquivos.push(p);
    }
  };
  andar(raiz);
  const problemas: string[] = [];
  for (const arq of arquivos) {
    const texto = readFileSync(arq, "utf8");
    const rel = relative(raiz, arq).replace(/\\/g, "/");
    if (/signInWithPassword/.test(texto)) problemas.push(`${rel}: signInWithPassword`);
    for (const m of texto.matchAll(/\bpassword\s*:\s*([^,}\n]+)/g)) {
      if (m[1].trim() !== "senhaAleatoriaAuth()")
        problemas.push(`${rel}: password: ${m[1].trim()}`);
    }
  }
  assert.deepEqual(problemas, []);
});
