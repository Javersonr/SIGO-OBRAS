// t0195 — limpeza dos arquivos enviados e nunca registrados (migração 0195) no PGlite (Postgres em WASM):
// sem Docker, sem tocar em produção. cron, pg_net e as tabelas vizinhas são stubs; mcp_link_envio e
// conector_limpeza_envio saem da 0149 de verdade.
//   cd supabase/tests/conector && npm i --no-save --prefix . @electric-sql/pglite && node t0195.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const ler = (f) =>
  fs.readFileSync(new URL(`../../migrations/${f}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const trecho = (t, inicio, fim) => {
  const a = t.indexOf(inicio);
  const b = t.indexOf(fim, a);
  assert.ok(a >= 0 && b > a, `trecho não achado: ${inicio}`);
  return t.slice(a, b + fim.length);
};
const m0149 = ler("0149_conector_envio_texto.sql");
const m0195 = ler("0195_conector_limpeza_arquivos.sql");

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create table empresa (id uuid primary key);
  create table conector_autorizacao (id uuid primary key);
  create table usuario_custom (id uuid primary key);
  create table oportunidade (id uuid primary key);
  create table acervo_atestado (id uuid primary key);
  create function chamador_eh_servidor() returns boolean language sql stable as
    $$ select coalesce(current_setting('teste.servidor', true), 'sim') = 'sim' $$;
  create schema cron;
  create table cron.job (jobname text primary key, schedule text, command text);
  create function cron.schedule(n text, s text, c text) returns bigint language sql as
    $$ insert into cron.job values (n, s, c); select 1::bigint $$;
  create function cron.unschedule(n text) returns boolean language plpgsql as
    $$ begin delete from cron.job where jobname = n;
       if not found then raise exception 'sem o job %', n; end if; return true; end $$;
  create schema storage;
  create table storage.objects (bucket_id text, name text, created_at timestamptz, updated_at timestamptz);
  create schema net;
  create table net.pedido (url text, headers jsonb, body jsonb);
  create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int)
    returns bigint language sql as $$ insert into net.pedido values (url, headers, body); select 1::bigint $$;
`);
await db.exec(trecho(m0149, "create table if not exists public.mcp_link_envio", "\n);"));
await db.exec(trecho(m0149, "create or replace function public.conector_limpeza_envio()", "$$;"));

// duas vezes: a migração é idempotente
for (let i = 0; i < 2; i++) await db.exec(m0195);

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
await db.exec(`
  insert into empresa values ('${uid(1)}'); insert into conector_autorizacao values ('${uid(2)}');
  insert into usuario_custom values ('${uid(3)}'); insert into oportunidade values ('${uid(4)}');
`);
const link = (n, venceu, limpo) =>
  db.query(
    `insert into mcp_link_envio (id, empresa_id, autorizacao_id, usuario_custom_id, alvo, oportunidade_id, bucket,
       arquivos, expira_em, arquivos_limpos_em)
     values ($1, $2, $3, $4, 'oportunidade', $5, 'anexos-oportunidade', '[]', now() - $6::interval,
       case when $7 then now() end)`,
    [uid(n), uid(1), uid(2), uid(3), uid(4), venceu, limpo]
  );
const valor = async (sql) => Object.values((await db.query(sql)).rows[0])[0];
const acionar = () => valor("select conector_limpeza_arquivos_acionar()");
const pedidos = () => valor("select count(*)::int from net.pedido");

const jobs = (await db.query("select jobname, schedule from cron.job")).rows;
assert.deepEqual(jobs, [{ jobname: "conector_limpeza_arquivos", schedule: "50 */6 * * *" }]);

// nada vencido há mais de 3 h, ou já limpo: não chama a função
await link(10, "2 hours", false);
await link(11, "2 days", true);
assert.equal(await acionar(), false);
assert.equal(await pedidos(), 0);

// um por limpar: chama uma vez, no mcp-oauth, sem chave nenhuma no pedido
await link(12, "4 hours", false);
assert.equal(await acionar(), true);
const [p] = (await db.query("select * from net.pedido")).rows;
assert.match(p.url, /\/functions\/v1\/mcp-oauth$/);
assert.deepEqual(p.body, { acao: "limpar_envios" });
assert.deepEqual(Object.keys(p.headers), ["Content-Type"]);

// partes: só as de conector-partes, no bucket certo, paradas há mais de 1 dia; e elas também acionam
await db.exec(`update mcp_link_envio set arquivos_limpos_em = now(); delete from net.pedido`);
assert.equal(await acionar(), false);
await db.exec(`insert into storage.objects values
  ('anexos-oportunidade', 'e/conector-partes/a/x-2/parte-001', now() - interval '2 days', now() - interval '2 days'),
  ('anexos-oportunidade', 'e/conector-partes/a/x-2/parte-002', now() - interval '2 days', now()),
  ('anexos-oportunidade', 'e/2026/12/edital.pdf', now() - interval '9 days', null),
  ('certificados', 'e/conector-partes/a/x-2/parte-001', now() - interval '2 days', null)`);
const partes = (await db.query("select * from conector_partes_vencidas() as nome")).rows;
assert.deepEqual(partes, [{ nome: "e/conector-partes/a/x-2/parte-001" }]);
assert.equal(await acionar(), true);
assert.equal(await pedidos(), 1);
await db.exec(`update mcp_link_envio set arquivos_limpos_em = null where id = '${uid(12)}'`);

// a linha só sai depois de 30 dias E de limpa
await link(13, "31 days", false);
await link(14, "31 days", true);
assert.equal(await valor("select conector_limpeza_envio()"), 1);
const ids = (await db.query("select id from mcp_link_envio order by id")).rows.map((r) => r.id);
assert.deepEqual(ids, [10, 11, 12, 13].map(uid));

// só o servidor executa
for (const f of [
  "conector_limpeza_envio()",
  "conector_partes_vencidas()",
  "conector_limpeza_arquivos_acionar()",
]) {
  for (const [papel, pode] of [
    ["anon", false],
    ["authenticated", false],
    ["service_role", true],
  ]) {
    assert.equal(
      await valor(`select has_function_privilege('${papel}', 'public.${f}', 'execute')`),
      pode,
      `${papel} ${f}`
    );
  }
  await db.exec("set teste.servidor = 'nao'");
  await assert.rejects(db.query(`select ${f}`), /Acesso negado/);
  await db.exec("set teste.servidor = 'sim'");
}
console.log("t0195: ok");
