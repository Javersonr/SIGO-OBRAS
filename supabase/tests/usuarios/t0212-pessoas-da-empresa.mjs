// 0212: a lista de pessoas da empresa (nome, e-mail e perfil), sem abrir a tabela. Só dados inventados.
// Rodar: node --test "supabase/tests/usuarios/*.mjs"   (PGlite: npm i --no-save @electric-sql/pglite)
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import fs from "node:fs";
import { after, test } from "node:test";

const migracao = (nome) =>
  fs.readFileSync(new URL(`../../migrations/${nome}`, import.meta.url), "utf8");
const funcao = (arquivo, nome) =>
  migracao(arquivo).match(
    new RegExp(`create or replace function public\\.${nome}\\([\\s\\S]*?\\n\\$\\$;`)
  )[0];
const MIGRACAO = migracao("0212_pessoas_da_empresa.sql");

const E1 = "11111111-1111-4111-8111-111111111111";
const E2 = "22222222-2222-4222-8222-222222222222";
const U = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PESSOAS = [
  [E1, "bia@exemplo.com", "Bia Reis", "Gestor", true, null],
  [E1, "ana@exemplo.com", "ana Melo", "Admin", true, null],
  [E1, "sem.nome@exemplo.com", " ", "Gestor", true, null],
  [E1, "inativo@exemplo.com", "Ivo Inativo", "Gestor", false, null],
  [E1, "removida@exemplo.com", "Rita Removida", "Gestor", true, "2026-01-01"],
  [E1, "cliente@exemplo.com", "Cida Cliente", "Cliente", true, null],
  [E2, "outra@exemplo.com", "Olga Outra", "Admin", true, null],
];

const db = new PGlite();
after(() => db.close());
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; grant usage on schema auth to public;
  create function auth.jwt() returns jsonb language sql stable as $$
    select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
  create table public.usuario_empresa (
    id uuid primary key default gen_random_uuid(), empresa_id uuid not null, usuario_email text not null,
    nome_completo text, perfil text not null, ativo boolean default true, deleted_at timestamptz,
    documento text default '000.000.000-00', telefone text default '(00) 00000-0000', endereco text default 'Rua A',
    permissoes jsonb default '{}', created_at timestamptz default now());
  alter table public.usuario_empresa enable row level security;
  grant usage on schema public to anon, authenticated, service_role;
  grant select on public.usuario_empresa to authenticated;
  create policy propria on public.usuario_empresa for select to authenticated
    using (lower(usuario_email) = lower(auth.jwt() ->> 'email'));`);
for (const nome of ["current_empresa_id", "current_user_is_super_admin"])
  await db.exec(funcao("0014_rls_policies.sql", nome));
for (const nome of ["chamador_eh_servidor", "exigir_empresa_do_chamador"])
  await db.exec(funcao("0110_rpc_security_definer_tenant.sql", nome));
for (const p of PESSOAS)
  await db.query(
    `insert into public.usuario_empresa(empresa_id, usuario_email, nome_completo, perfil, ativo, deleted_at)
     values ($1, $2, $3, $4, $5, $6)`,
    p
  );
await db.exec(MIGRACAO);

/** Chama como a pessoa do token, no papel que o PostgREST usaria. */
async function como(papel, claims, empresa) {
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    claims ? JSON.stringify({ role: papel, ...claims }) : "",
  ]);
  await db.exec(`set role ${papel}`);
  try {
    return (await db.query("select * from public.pessoas_da_empresa($1)", [empresa])).rows;
  } finally {
    await db.exec("reset role");
  }
}
const pessoa = (email, empresa, mais = {}) => ({
  sub: U,
  email,
  app_metadata: { empresa_id: empresa, ...mais },
});
const NEGADO = { code: "42501" };

test("quem é da empresa vê os colegas ativos, em ordem de nome", async () => {
  const lista = await como("authenticated", pessoa("bia@exemplo.com", E1), E1);
  assert.deepEqual(
    lista.map((p) => [p.usuario_email, p.nome_completo, p.perfil]),
    [
      ["ana@exemplo.com", "ana Melo", "Admin"],
      ["bia@exemplo.com", "Bia Reis", "Gestor"],
      ["sem.nome@exemplo.com", null, "Gestor"],
    ]
  );
  // o id é o do vínculo: é por ele que as telas guardam o responsável
  const { rows } = await db.query(
    "select id from public.usuario_empresa where usuario_email = 'bia@exemplo.com'"
  );
  assert.equal(lista[1].id, rows[0].id);
});

test("só saem id, e-mail, nome e perfil: nada de documento, telefone, endereço nem permissões", async () => {
  const [p] = await como("authenticated", pessoa("bia@exemplo.com", E1), E1);
  assert.deepEqual(Object.keys(p).sort(), ["id", "nome_completo", "perfil", "usuario_email"]);
});

test("outra empresa, empresa vazia e quem não entrou: recusado", async () => {
  const bia = pessoa("bia@exemplo.com", E1);
  await assert.rejects(como("authenticated", bia, E2), NEGADO);
  await assert.rejects(como("authenticated", bia, null), NEGADO);
  await assert.rejects(como("authenticated", pessoa("bia@exemplo.com", null), E1), NEGADO);
  await assert.rejects(como("anon", null, E1), NEGADO);
  await assert.rejects(como("anon", {}, E1), NEGADO);
});

test("super admin vê qualquer empresa, uma de cada vez", async () => {
  const chefe = pessoa("chefe@exemplo.com", E1, { is_super_admin: true });
  const emails = async (e) => (await como("authenticated", chefe, e)).map((p) => p.usuario_email);
  assert.deepEqual(await emails(E2), ["outra@exemplo.com"]);
  assert.equal((await emails(E1)).length, 3);
  assert.deepEqual(await emails(null), []);
});

test("a tabela segue fechada e rodar de novo não muda nada", async () => {
  await db.exec(MIGRACAO);
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify(pessoa("bia@exemplo.com", E1)),
  ]);
  await db.exec("set role authenticated");
  const { rows } = await db.query("select usuario_email from public.usuario_empresa");
  await db.exec("reset role");
  assert.deepEqual(rows, [{ usuario_email: "bia@exemplo.com" }]);
});
