// t0191 — Agente de Despesas (WhatsApp): Documentos do WhatsApp no SIGO (migração 0191), no PGlite.
// Spec: docs/superpowers/specs/2026-11-26-agente-despesas-whatsapp-design.md, §7.15 e §9.1. Só dados inventados
// (CNPJ gerado aqui, com DV válido; e-mails @exemplo.com.br; UUIDs de exemplo).
//   cd supabase/tests/financeiro && npm i --no-save @electric-sql/pglite && node t0191.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { novoBanco, um, todos, falha, aplicar, comoUsuario, MIG } from "./harness.mjs";

const ler = (f) => fs.readFileSync(path.join(MIG, f), "utf8");
const linhas = (f, de, ate) =>
  ler(f)
    .split(/\r?\n/)
    .slice(de - 1, ate)
    .join("\n");
function trecho(f, inicio, fim) {
  const t = ler(f);
  const a = t.indexOf(inicio);
  const b = t.indexOf(fim, a);
  if (a < 0 || b < 0) throw new Error(`trecho não achado em ${f}`);
  return t.slice(a, b + fim.length);
}

// CNPJ inventado com DV válido (o mesmo cálculo de teste-ajudantes.ts)
function dvCnpj(base) {
  const pesos =
    base.length === 12
      ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
      : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  let soma = 0;
  for (let i = 0; i < base.length; i++) soma += Number(base[i]) * pesos[i];
  const r = soma % 11;
  return r < 2 ? 0 : 11 - r;
}
const gerarCnpj = (b12) => {
  const d1 = dvCnpj(b12);
  return b12 + d1 + dvCnpj(b12 + d1);
};

const E1 = "00000000-0000-0000-0000-0000000000e1",
  E2 = "00000000-0000-0000-0000-0000000000e2",
  E3 = "00000000-0000-0000-0000-0000000000e3";
const CNPJ_LOJA = gerarCnpj("445556660001");
const hex = () => crypto.randomBytes(32).toString("hex");
const uuid = () => crypto.randomUUID();
const refReal = (e, ext = "pdf") =>
  `comprovantes/${e}/agente-despesas/real/2026/12/${uuid()}.${ext}`;

// O que a 0185/0186/0188 leem e o harness não tem (como no t0188), mais o que a porta da tela usa:
// current_user_email (0061), o recorte de usuario_empresa (0001) e tem_permissao (0147)
const EXTRAS = `
alter table public.empresa add column if not exists cnpj text;
alter table public.projeto add column if not exists deleted_at timestamptz,
  add column if not exists arquivado boolean default false,
  add column if not exists titulo text, add column if not exists numero_contrato text;
alter table public.fornecedor add column if not exists deleted_at timestamptz,
  add column if not exists nome_fantasia text,
  add column if not exists tipo_pessoa text check (tipo_pessoa in ('PF','PJ')),
  add column if not exists cnpj text, add column if not exists endereco text,
  add column if not exists dados_bancarios text, add column if not exists observacoes text,
  add column if not exists ativo boolean default true,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();
${linhas("0002_permissoes_auditoria.sql", 142, 166)}
alter table public.audit_log drop constraint if exists audit_log_tipo_acao_check;
${trecho("0173_audit_log_so_insercao.sql", "create or replace function public.audit_log_imutavel()", "for each statement execute function public.audit_log_imutavel();")}
create table public.nota_fiscal_eletronica (
  id uuid primary key default gen_random_uuid(), empresa_id uuid not null,
  transacao_id uuid references public.transacao_financeira(id) on delete set null, deleted_at timestamptz);
${linhas("0105_recibo_pagamento_fornecedor.sql", 12, 28)}
create schema if not exists cron;
create table if not exists cron.job (jobname text primary key, schedule text, command text);
create or replace function cron.schedule(n text, s text, c text) returns bigint language plpgsql as $$
begin
  insert into cron.job values (n, s, c) on conflict (jobname) do update set schedule = s, command = c;
  return 1;
end $$;
create or replace function cron.unschedule(n text) returns boolean language plpgsql as $$
begin
  delete from cron.job where jobname = n;
  if not found then raise exception 'could not find valid entry for job ''%''', n; end if;
  return true;
end $$;
${trecho("0118_referencias_da_mesma_empresa.sql", "create or replace function public.exigir_referencias_da_empresa()", "$$;")}
${trecho("0061_identidade_backend.sql", "create or replace function public.current_user_email()", "$$;")}
create table public.usuario_empresa (
  id uuid primary key default gen_random_uuid(),
  usuario_email text not null,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  nome_completo text,
  perfil text not null,
  permissoes jsonb,
  is_owner boolean default false,
  ativo boolean default true,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (usuario_email, empresa_id)
);
${trecho("0147_permissoes_ead.sql", "create or replace function public.permissoes_como_objeto(", "$$;")}
${trecho("0147_permissoes_ead.sql", "create or replace function public.tem_permissao(", "$$;")}
`;

async function aplicarOk(db, arquivo) {
  const r = await db.exec(fs.readFileSync(path.join(MIG, arquivo), "utf8"));
  assert.equal(r.at(-1).rows[0].res, "ok", `${arquivo} termina em ok`);
}

const db = await novoBanco();
await db.exec(EXTRAS);
await db.query("insert into empresa(id,nome) values ($1,'A'),($2,'B'),($3,'C')", [E1, E2, E3]);
await aplicar(db, "0155_extrato_derivado_da_transacao.sql");
await aplicarOk(db, "0185_agente_despesas.sql");
await aplicarOk(db, "0186_agente_despesas_fornecedor.sql");
await aplicarOk(db, "0188_agente_despesas_fundo_fixo.sql");
await aplicarOk(db, "0191_agente_despesas_documentos_tela.sql");
await aplicarOk(db, "0191_agente_despesas_documentos_tela.sql"); // aplicada duas vezes
console.log("0191 aplica e reaplica: OK");

// ---------- permissões ----------
const pode = async (papel, fn) =>
  (await um(db, "select has_function_privilege($1, $2, 'execute') as ok", [papel, `public.${fn}`]))
    .ok;
const TELA = [
  "agente_despesas_documentos_tela()",
  "agente_despesas_anexar_documento(uuid,uuid)",
  "agente_despesas_descartar_documento(uuid,text)",
];
const AUXILIARES = [
  "_agente_despesas_anexar_nucleo(uuid,uuid,uuid,text,text,text)",
  "_agente_despesas_usuario_da_tela()",
];
const SERVIDOR = [
  "agente_despesas_anexar(uuid,uuid,uuid,text)",
  "agente_despesas_descartar(uuid,uuid,text)",
  "agente_despesas_tem_nota_ou_recibo(transacao_financeira)",
];
for (const fn of TELA) {
  assert.equal(await pode("authenticated", fn), true, `authenticated executa ${fn}`);
  assert.equal(await pode("anon", fn), false, `anon não executa ${fn}`);
}
for (const fn of AUXILIARES)
  for (const papel of ["anon", "authenticated", "service_role"])
    assert.equal(await pode(papel, fn), false, `${papel} não executa ${fn}`);
for (const fn of SERVIDOR) {
  assert.equal(await pode("service_role", fn), true, `service_role executa ${fn}`);
  for (const papel of ["anon", "authenticated"])
    assert.equal(await pode(papel, fn), false, `${papel} não executa ${fn}`);
}
console.log(
  "permissões: tela só authenticated, auxiliares de ninguém, servidor só service_role: OK"
);

// ---------- ajudantes ----------
async function canal(e, modo = "real", grupos = [hex()]) {
  return (
    await um(
      db,
      "insert into agente_despesas_config(empresa_id, chave_hash, modo, grupos_hash, nome) values ($1,$2,$3,$4,$5) returning id",
      [e, hex(), modo, grupos, `despesas-${crypto.randomBytes(3).toString("hex")}`]
    )
  ).id;
}
async function lote(e, cfg, o = {}) {
  return (
    await um(
      db,
      `insert into agente_despesas_lote(empresa_id, config_id, chave, modo, grupo_hash, remetente_hash, remetente_nome,
         primeira_mensagem_em, ultima_mensagem_em)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$8) returning id`,
      [
        e,
        cfg,
        hex(),
        o.modo ?? "real",
        o.grupo ?? hex(),
        hex(),
        o.remetente_nome === undefined ? "Remetente Exemplo" : o.remetente_nome,
        o.em ?? "2026-12-10T12:00:00Z",
      ]
    )
  ).id;
}
async function documento(e, l, indice, o = {}) {
  return (
    await um(
      db,
      `insert into agente_despesas_documento(empresa_id, lote_id, indice, tipo, arquivo_ref, arquivo_nome,
         arquivo_sha256, emitente_nome, emitente_documento, valor, data_emissao, candidatas)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,coalesce($12::jsonb,'[]'::jsonb)) returning id`,
      [
        e,
        l,
        indice,
        o.tipo ?? "nota_fiscal",
        o.ref ?? refReal(e),
        o.arquivo_nome ?? null,
        hex(),
        o.emitente_nome ?? "Loja Exemplo",
        o.emitente_documento ?? null,
        o.valor ?? 120,
        o.data_emissao ?? null,
        o.candidatas ? JSON.stringify(o.candidatas) : null,
      ]
    )
  ).id;
}
async function novaTx(e, o = {}) {
  return (
    await um(
      db,
      `insert into transacao_financeira(empresa_id,tipo,status,valor,data,descricao,fornecedor_nome,deleted_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [
        e,
        o.tipo ?? "Despesa",
        o.status ?? "em_aberto",
        o.valor ?? 120,
        o.data ?? "2026-12-10",
        o.descricao ?? "Material Exemplo",
        o.fornecedor_nome ?? "Loja Exemplo",
        o.deleted_at ?? null,
      ]
    )
  ).id;
}
const contar = async (sql, p = []) => (await um(db, `select count(*)::int as n from ${sql}`, p)).n;
const doc = (id) => um(db, "select * from agente_despesas_documento where id=$1", [id]);
const anexoDe = (id) => um(db, "select * from transacao_anexo where id=$1", [id]);
const txJson = async (id) =>
  JSON.stringify(
    await um(db, "select to_jsonb(t) as j from transacao_financeira t where id=$1", [id])
  );
const temNota = async (id) =>
  (
    await um(
      db,
      "select agente_despesas_tem_nota_ou_recibo(t) as ok from transacao_financeira t where id=$1",
      [id]
    )
  ).ok;
const temComp = async (id) =>
  (
    await um(
      db,
      "select agente_despesas_tem_comprovante(t) as ok from transacao_financeira t where id=$1",
      [id]
    )
  ).ok;

// usuários da tela (sub = UUID de exemplo; e-mails inventados)
const U = {
  fin: {
    sub: "123e4567-e89b-12d3-a456-426614174001",
    email: "Financeiro.Exemplo@exemplo.com.br",
    app_metadata: { empresa_id: E1 },
  },
  admin: {
    sub: "123e4567-e89b-12d3-a456-426614174002",
    email: "admin@exemplo.com.br",
    app_metadata: { empresa_id: E1 },
  },
  semPermissao: {
    sub: "123e4567-e89b-12d3-a456-426614174003",
    email: "receitas@exemplo.com.br",
    app_metadata: { empresa_id: E1 },
  },
  inativo: {
    sub: "123e4567-e89b-12d3-a456-426614174004",
    email: "inativo@exemplo.com.br",
    app_metadata: { empresa_id: E1 },
  },
  semVinculo: {
    sub: "123e4567-e89b-12d3-a456-426614174005",
    email: "sem-vinculo@exemplo.com.br",
    app_metadata: { empresa_id: E1 },
  },
  outra: {
    sub: "123e4567-e89b-12d3-a456-426614174006",
    email: "financeiro@exemplo.com.br",
    app_metadata: { empresa_id: E2 },
  },
  semEmpresa: {
    sub: "123e4567-e89b-12d3-a456-426614174007",
    email: "financeiro.exemplo@exemplo.com.br",
  },
};
const vinculo = (email, e, perfil, permissoes, o = {}) =>
  db.query(
    "insert into usuario_empresa(usuario_email, empresa_id, nome_completo, perfil, permissoes, ativo) values ($1,$2,$3,$4,$5,$6)",
    [
      email,
      e,
      o.nome ?? null,
      perfil,
      permissoes == null ? null : JSON.stringify(permissoes),
      o.ativo ?? true,
    ]
  );
// permissoes como texto JSON (o legado grava assim): o tem_permissao desembrulha
await vinculo(
  "financeiro.exemplo@exemplo.com.br",
  E1,
  "Financeiro",
  JSON.stringify({ Financeiro: { Despesas: { ver: true } } }),
  { nome: "Pessoa Exemplo" }
);
await vinculo("admin@exemplo.com.br", E1, "Admin", null, { nome: "Admin Exemplo" });
await vinculo("receitas@exemplo.com.br", E1, "Financeiro", {
  Financeiro: { Receitas: { ver: true }, Despesas: { ver: false } },
});
await vinculo(
  "inativo@exemplo.com.br",
  E1,
  "Financeiro",
  { Financeiro: { Despesas: true } },
  { ativo: false }
);
await vinculo("financeiro@exemplo.com.br", E2, "Financeiro", { Financeiro: { Despesas: true } });
await vinculo("financeiro.exemplo@exemplo.com.br", E3, "Admin", null);

const lista = async () => (await um(db, "select agente_despesas_documentos_tela() as r")).r;
const anexarTela = async (d, t) =>
  (await um(db, "select agente_despesas_anexar_documento($1,$2) as r", [d, t])).r;
const descartarTela = async (d, m) =>
  (await um(db, "select agente_despesas_descartar_documento($1,$2) as r", [d, m])).r;
const anexarServidor = async (e, d, t, por = "agente") =>
  (await um(db, "select agente_despesas_anexar($1,$2,$3,$4) as r", [e, d, t, por])).r;
const descartarServidor = async (e, d, m = "não é despesa da empresa") =>
  (await um(db, "select agente_despesas_descartar($1,$2,$3) as r", [e, d, m])).r;
async function comoPapel(papel, fn) {
  await db.exec(`set role ${papel}`);
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}

// ---------- 1. tipos novos no documento e resolvido_por 'usuario' ----------
const GRUPO_FF = hex();
const GRUPO_PEDIDOS = hex();
const cfg1 = await canal(E1, "real", [GRUPO_FF, GRUPO_PEDIDOS]);
const cfgEnsaio = await canal(E1, "ensaio");
const cfg2 = await canal(E2, "real");
const contaFF = (
  await um(
    db,
    "insert into conta_financeira(empresa_id, nome, tipo) values ($1,'Fundo Fixo Exemplo','Fundo Fixo') returning id",
    [E1]
  )
).id;
await db.query(
  "insert into agente_despesas_fundo_fixo(config_id, empresa_id, grupo_hash, conta_id) values ($1,$2,$3,$4)",
  [cfg1, E1, GRUPO_FF, contaFF]
);
{
  const l = await lote(E1, cfg1);
  await documento(E1, l, 1, { tipo: "boleto" });
  await documento(E1, l, 2, { tipo: "comprovante" });
  await documento(E1, l, 3, { tipo: "recibo" });
  await falha(documento(E1, l, 4, { tipo: "outro" }), /agente_despesas_documento_tipo_check/);
  await falha(documento(E1, l, 4, { tipo: "documento" }), /agente_despesas_documento_tipo_check/);
  const d = await documento(E1, l, 5);
  await falha(
    db.query("update agente_despesas_documento set resolvido_por = 'pessoa' where id = $1", [d]),
    /agente_despesas_documento_resolvido_por_check/
  );
  await db.query("update agente_despesas_documento set resolvido_por = 'usuario' where id = $1", [
    d,
  ]);
  await db.query("update agente_despesas_documento set resolvido_por = null where id = $1", [d]);
  console.log("tipo aceita boleto e comprovante, recusa outro; resolvido_por aceita usuario: OK");
}

// ---------- 2 e 3. agente_despesas_anexar (servidor): tipo do anexo, nome padrão e tem_nota_ou_recibo ----------
{
  const l = await lote(E1, cfg1, { em: "2026-12-01T12:00:00Z" });
  const casos = [
    ["nota_fiscal", null, "nota_fiscal", "Nota fiscal (WhatsApp)", true],
    ["recibo", null, "recibo", "Recibo (WhatsApp)", true],
    ["boleto", null, "documento", "Boleto (WhatsApp)", false],
    ["comprovante", null, "comprovante", "Comprovante (WhatsApp)", false],
    ["boleto", "boleto-loja.pdf", "documento", "boleto-loja.pdf", false],
    ["comprovante", "  ", "comprovante", "Comprovante (WhatsApp)", false],
  ];
  for (const [i, [tipo, nome, tipoAnexo, nomeAnexo, nota]] of casos.entries()) {
    const t = await novaTx(E1);
    const d = await documento(E1, l, i, { tipo, arquivo_nome: nome });
    const r = await anexarServidor(E1, d, t, "agente");
    assert.equal(r.ja_estava, false);
    const a = await anexoDe(r.anexo_id);
    assert.equal(a.tipo, tipoAnexo, `${tipo}: tipo do anexo`);
    assert.equal(a.nome, nomeAnexo, `${tipo}: nome do anexo`);
    assert.equal(a.transacao_id, t);
    assert.equal(a.empresa_id, E1);
    assert.equal((await doc(d)).resolvido_por, "agente");
    assert.equal(await temNota(t), nota, `${tipo}: tem_nota_ou_recibo`);
    if (tipo === "comprovante")
      assert.equal(await temComp(t), true, "comprovante anexado conta como comprovante");
    const aud = await um(db, "select * from audit_log where entidade_id=$1", [r.anexo_id]);
    assert.equal(aud.usuario_email, "agente-despesas");
    assert.equal(aud.usuario_nome, "Agente de Despesas (WhatsApp)");
    assert.equal(
      aud.descricao,
      nota
        ? "Nota fiscal ou recibo anexado pelo agente de Despesas"
        : "Boleto ou comprovante anexado pelo agente de Despesas"
    );
    assert.deepEqual(aud.dados_novos, { documento_id: d, transacao_id: t });
  }
  // a varredura: a despesa só com boleto ou comprovante anexado segue "sem nota ou recibo"
  const pend = (
    await um(db, "select agente_despesas_pendencias($1,'2026-12-20',500,'2026-01-01') as r", [E1])
  ).r;
  const semNota = new Set(pend.sem_nota_ou_recibo.itens.map((i) => i.transacao_id));
  const anexadas = await todos(
    db,
    "select tipo, transacao_id from agente_despesas_documento where lote_id=$1 order by indice",
    [l]
  );
  for (const x of anexadas)
    assert.equal(
      semNota.has(x.transacao_id),
      !["nota_fiscal", "recibo"].includes(x.tipo),
      `varredura: ${x.tipo}`
    );
  console.log(
    "anexar do servidor: boleto vira 'documento', comprovante 'comprovante', nomes padrão; só nota e recibo tiram de sem nota: OK"
  );
}

// ---------- agente_despesas_anexar (servidor): as recusas e a idempotência da 0185 continuam ----------
{
  const receita = await novaTx(E1, { tipo: "Receita" });
  const apagada = await novaTx(E1, { deleted_at: "2026-12-11T00:00:00Z" });
  const deOutra = await novaTx(E2);
  const alvo = await novaTx(E1);
  const l = await lote(E1, cfg1, { em: "2026-12-02T12:00:00Z" });
  const d1 = await documento(E1, l, 1);
  await falha(anexarServidor(E1, d1, receita), /agente_despesas:despesa_invalida/);
  await falha(anexarServidor(E1, d1, apagada), /agente_despesas:despesa_invalida/);
  await falha(anexarServidor(E1, d1, deOutra), /agente_despesas:despesa_invalida/);
  await falha(anexarServidor(E1, d1, null), /agente_despesas:despesa_invalida/);
  await falha(anexarServidor(E2, d1, deOutra), /agente_despesas:documento_nao_encontrado/);
  await falha(anexarServidor(E1, d1, alvo, "pessoa"), /agente_despesas:campo:p_por/);
  await falha(anexarServidor(E1, d1, alvo, "usuario"), /agente_despesas:campo:p_por/);
  await falha(anexarServidor(E1, d1, alvo, null), /agente_despesas:campo:p_por/);
  const a1 = await anexarServidor(E1, d1, alvo, "ponte");
  assert.equal(a1.ja_estava, false);
  assert.deepEqual(await anexarServidor(E1, d1, alvo, "ponte"), {
    anexo_id: a1.anexo_id,
    ja_estava: true,
  });
  assert.equal(await contar("transacao_anexo where transacao_id=$1", [alvo]), 1);
  assert.equal((await doc(d1)).resolvido_por, "ponte");
  const aud = await todos(db, "select * from audit_log where entidade_id=$1", [a1.anexo_id]);
  assert.equal(aud.length, 1, "a repetição não grava outra auditoria");
  assert.equal(aud[0].usuario_email, "agente-despesas (ponte)");
  assert.equal(aud[0].descricao, "Nota fiscal ou recibo ligado na ponte");
  await falha(anexarServidor(E1, d1, await novaTx(E1)), /agente_despesas:documento_ja_resolvido/);
  const dRefEnsaio = await documento(E1, l, 2, {
    ref: `comprovantes/${E1}/agente-despesas/ensaio/2026/12/${uuid()}.pdf`,
  });
  await falha(anexarServidor(E1, dRefEnsaio, alvo), /agente_despesas:referencia:arquivo_ref/);
  const dRefOutra = await documento(E1, l, 3, { ref: refReal(E2) });
  await falha(anexarServidor(E1, dRefOutra, alvo), /agente_despesas:referencia:arquivo_ref/);
  const lCanalEnsaio = await lote(E1, cfgEnsaio);
  const dCanalEnsaio = await documento(E1, lCanalEnsaio, 1);
  await falha(anexarServidor(E1, dCanalEnsaio, alvo), /agente_despesas:modo/);
  await comoUsuario(db, U.admin);
  await falha(anexarServidor(E1, await documento(E1, l, 4), alvo), /agente_despesas:acesso/);
  await comoUsuario(db, null);
  // descartar do servidor: não mudou
  const d5 = await documento(E1, l, 5, { tipo: "boleto" });
  assert.deepEqual(await descartarServidor(E1, d5), { documento_id: d5, ja_estava: false });
  assert.equal((await doc(d5)).resolvido_por, "ponte");
  console.log("anexar e descartar do servidor: recusas, idempotência e auditoria da 0185: OK");
}

// ---------- 4. a lista da tela ----------
const lFF = await lote(E1, cfg1, { grupo: GRUPO_FF, em: "2026-12-15T13:00:00Z" });
const lPed = await lote(E1, cfg1, {
  grupo: GRUPO_PEDIDOS,
  em: "2026-12-16T12:00:00Z",
  remetente_nome: null, // nome expurgado depois de 90 dias
});
const lEnsaio = await lote(E1, cfgEnsaio, { modo: "ensaio", em: "2026-12-16T15:00:00Z" });
const lE2 = await lote(E2, cfg2, { em: "2026-12-16T16:00:00Z" });
const viva = await novaTx(E1, { descricao: "Cimento Exemplo", valor: 300, status: "pago" });
const morta = await novaTx(E1, { deleted_at: "2026-12-12T00:00:00Z" });
const receitaCand = await novaTx(E1, { tipo: "Receita" });
const deE2 = await novaTx(E2);
const dBoleto = await documento(E1, lFF, 1, {
  tipo: "boleto",
  valor: 120,
  emitente_nome: "Loja Exemplo",
  emitente_documento: CNPJ_LOJA,
  data_emissao: "2026-12-14",
});
const dComp = await documento(E1, lFF, 2, { tipo: "comprovante", valor: 120 });
const dNota = await documento(E1, lPed, 1, {
  valor: 300,
  arquivo_nome: "nota-exemplo.pdf",
  candidatas: [
    {
      transacao_id: viva,
      descricao: "descrição antiga",
      valor: 1,
      status: "em_aberto",
      mesmo_documento: true,
      mesmo_valor: false,
      tem_nota: true,
    },
    { transacao_id: morta, descricao: "apagada" },
    { transacao_id: receitaCand, descricao: "receita" },
    { transacao_id: deE2, descricao: "de outra empresa" },
    { transacao_id: "não é uuid" },
    "texto solto",
  ],
});
const dRecibo = await documento(E1, lPed, 2, { tipo: "recibo", arquivo_nome: "recibo-loja.pdf" });
const dEnsaio = await documento(E1, lEnsaio, 1, {
  ref: `comprovantes/${E1}/agente-despesas/ensaio/2026/12/${uuid()}.pdf`,
});
const dE2 = await documento(E2, lE2, 1);
const ids = (r) => r.map((x) => x.id);
const MEUS = [dNota, dRecibo, dBoleto, dComp];
{
  // quem não pode: anon (sem EXECUTE), servidor sem JWT, sem vínculo, sem a permissão, vínculo inativo, sem empresa
  await comoUsuario(db, null);
  await comoPapel("anon", () => falha(lista(), /permission denied/));
  await falha(lista(), /agente_despesas:acesso/);
  for (const u of [U.semVinculo, U.semPermissao, U.inativo, U.semEmpresa]) {
    await comoUsuario(db, u);
    await falha(lista(), /agente_despesas:acesso/);
  }
  await comoUsuario(db, { ...U.fin, role: "anon" });
  await falha(lista(), /agente_despesas:acesso/);

  // a pessoa com Financeiro → Despesas, pelo papel authenticated
  await comoUsuario(db, U.fin);
  const r = await comoPapel("authenticated", lista);
  const meus = r.filter((x) => MEUS.includes(x.id));
  assert.deepEqual(ids(meus), MEUS, "mais recentes primeiro; no mesmo lote, a ordem do lote");
  assert.equal(ids(r).includes(dEnsaio), false, "lote de ensaio não aparece");
  assert.equal(ids(r).includes(dE2), false, "outra empresa não aparece");
  const resolvidos = await todos(
    db,
    "select id from agente_despesas_documento where empresa_id = $1 and situacao <> 'aguardando'",
    [E1]
  );
  assert.ok(resolvidos.length >= 7, "as seções de cima deixaram documentos resolvidos");
  for (const x of resolvidos)
    assert.equal(ids(r).includes(x.id), false, "anexado ou descartado não aparece");
  const porId = new Map(r.map((x) => [x.id, x]));
  const b = porId.get(dBoleto);
  assert.deepEqual(Object.keys(b).sort(), [
    "arquivo_nome",
    "arquivo_ref",
    "candidatas",
    "conta_fundo_nome",
    "data_emissao",
    "emitente_documento",
    "emitente_nome",
    "id",
    "recebido_em",
    "remetente_nome",
    "tipo",
    "valor",
  ]);
  assert.equal(b.tipo, "boleto");
  assert.equal(b.valor, 120);
  assert.equal(b.emitente_nome, "Loja Exemplo");
  assert.equal(b.emitente_documento, CNPJ_LOJA);
  assert.equal(b.data_emissao, "2026-12-14");
  assert.equal(new Date(b.recebido_em).toISOString(), "2026-12-15T13:00:00.000Z");
  assert.equal(b.remetente_nome, "Remetente Exemplo");
  assert.equal(b.conta_fundo_nome, "Fundo Fixo Exemplo", "lote do grupo de fundo fixo");
  assert.deepEqual(b.candidatas, []);
  assert.match(b.arquivo_ref, new RegExp(`^comprovantes/${E1}/agente-despesas/real/`));
  assert.equal(b.arquivo_nome, null);
  const n = porId.get(dNota);
  assert.equal(n.conta_fundo_nome, null, "grupo de pedidos não é fundo fixo");
  assert.equal(n.remetente_nome, null);
  assert.equal(n.arquivo_nome, "nota-exemplo.pdf");
  // candidatas: só a despesa viva da empresa, com os dados de hoje e as marcas gravadas
  assert.equal(n.candidatas.length, 1);
  assert.equal(n.candidatas[0].transacao_id, viva);
  assert.equal(n.candidatas[0].descricao, "Cimento Exemplo");
  assert.equal(n.candidatas[0].valor, 300);
  assert.equal(n.candidatas[0].status, "pago");
  assert.equal(n.candidatas[0].mesmo_documento, true);
  assert.equal(n.candidatas[0].mesmo_valor, false);
  assert.equal(n.candidatas[0].tem_nota, false, "tem_nota recalculado");

  // Admin (sem permissões gravadas) também vê; a pessoa da outra empresa só vê a dela
  await comoUsuario(db, U.admin);
  assert.deepEqual(
    ids(await lista()).filter((x) => MEUS.includes(x)),
    MEUS
  );
  await comoUsuario(db, U.outra);
  assert.deepEqual(ids(await lista()), [dE2]);
  await comoUsuario(db, null);
  console.log(
    "lista: só aguardando da empresa do JWT, de lote real, mais recentes primeiro, campos, fundo e candidatas vivas: OK"
  );
}

// ---------- 4. anexar pela tela ----------
const alvo = await novaTx(E1, { descricao: "Compra Exemplo" });
{
  // porta
  await comoUsuario(db, null);
  await comoPapel("anon", () => falha(anexarTela(dBoleto, alvo), /permission denied/));
  await falha(anexarTela(dBoleto, alvo), /agente_despesas:acesso/);
  await comoUsuario(db, U.semPermissao);
  await falha(anexarTela(dBoleto, alvo), /agente_despesas:acesso/);
  // a pessoa não chama o núcleo nem a RPC do servidor
  await comoUsuario(db, U.fin);
  await comoPapel("authenticated", async () => {
    await falha(
      um(db, "select _agente_despesas_anexar_nucleo($1,$2,$3,'usuario','x@exemplo.com.br') as r", [
        E1,
        dBoleto,
        alvo,
      ]),
      /permission denied/
    );
    await falha(anexarServidor(E1, dBoleto, alvo, "ponte"), /permission denied/);
  });
  await falha(anexarServidor(E1, dBoleto, alvo, "ponte"), /agente_despesas:acesso/);

  // documento de outra empresa, de lote de ensaio ou que não existe: não encontrado
  await falha(anexarTela(dE2, alvo), /agente_despesas:documento_nao_encontrado/);
  await falha(anexarTela(dEnsaio, alvo), /agente_despesas:documento_nao_encontrado/);
  await falha(anexarTela(uuid(), alvo), /agente_despesas:documento_nao_encontrado/);
  await falha(anexarTela(null, alvo), /agente_despesas:documento_nao_encontrado/);
  // despesa de outra empresa, apagada, receita ou nenhuma: inválida
  await falha(anexarTela(dBoleto, deE2), /agente_despesas:despesa_invalida/);
  await falha(anexarTela(dBoleto, morta), /agente_despesas:despesa_invalida/);
  await falha(anexarTela(dBoleto, receitaCand), /agente_despesas:despesa_invalida/);
  await falha(anexarTela(dBoleto, uuid()), /agente_despesas:despesa_invalida/);
  await falha(anexarTela(dBoleto, null), /agente_despesas:despesa_invalida/);

  // caminho feliz (pelo papel authenticated): só o anexo, o documento e a auditoria
  const antes = await txJson(alvo);
  const audAntes = await contar("audit_log");
  const r = await comoPapel("authenticated", () => anexarTela(dBoleto, alvo));
  assert.equal(r.ja_estava, false);
  assert.match(r.anexo_id, /^[0-9a-f-]{36}$/);
  const a = await anexoDe(r.anexo_id);
  assert.equal(a.tipo, "documento");
  assert.equal(a.nome, "Boleto (WhatsApp)");
  assert.equal(a.url, (await doc(dBoleto)).arquivo_ref);
  assert.equal(a.empresa_id, E1);
  assert.equal(a.transacao_id, alvo);
  const d = await doc(dBoleto);
  assert.equal(d.situacao, "anexado");
  assert.equal(d.transacao_id, alvo);
  assert.equal(d.resolvido_por, "usuario");
  assert.ok(d.resolvido_em);
  assert.equal(await txJson(alvo), antes, "a despesa não muda");
  assert.equal(await contar("audit_log"), audAntes + 1);
  const aud = await um(db, "select * from audit_log where entidade_id=$1", [r.anexo_id]);
  assert.equal(aud.empresa_id, E1);
  assert.equal(aud.usuario_email, "financeiro.exemplo@exemplo.com.br", "e-mail de quem clicou");
  assert.equal(aud.usuario_nome, "Pessoa Exemplo");
  assert.equal(aud.tipo_acao, "anexar");
  assert.equal(aud.entidade, "transacao_anexo");
  assert.equal(aud.modulo, "Financeiro");
  assert.equal(
    aud.descricao,
    "Boleto ou comprovante do WhatsApp anexado à despesa em Documentos do WhatsApp"
  );
  assert.deepEqual(aud.dados_novos, { documento_id: dBoleto, transacao_id: alvo });
  assert.equal(await temNota(alvo), false, "boleto anexado não é nota");

  // de novo na mesma despesa: o mesmo anexo, sem duplicar nem auditar outra vez
  assert.deepEqual(await anexarTela(dBoleto, alvo), { anexo_id: r.anexo_id, ja_estava: true });
  assert.equal(await contar("transacao_anexo where transacao_id=$1", [alvo]), 1);
  assert.equal(await contar("audit_log"), audAntes + 1);
  // em outra despesa: já resolvido
  await falha(anexarTela(dBoleto, viva), /agente_despesas:documento_ja_resolvido/);

  // comprovante e recibo (com nome do arquivo) na mesma despesa
  const rc = await anexarTela(dComp, alvo);
  assert.equal((await anexoDe(rc.anexo_id)).tipo, "comprovante");
  assert.equal((await anexoDe(rc.anexo_id)).nome, "Comprovante (WhatsApp)");
  assert.equal(await temNota(alvo), false, "comprovante anexado não é nota");
  assert.equal(await temComp(alvo), true);
  const rr = await anexarTela(dRecibo, alvo);
  assert.equal((await anexoDe(rr.anexo_id)).tipo, "recibo");
  assert.equal((await anexoDe(rr.anexo_id)).nome, "recibo-loja.pdf");
  assert.equal(await temNota(alvo), true, "recibo anexado é nota ou recibo");
  assert.equal(
    (await um(db, "select descricao from audit_log where entidade_id=$1", [rr.anexo_id])).descricao,
    "Nota fiscal ou recibo do WhatsApp anexado à despesa em Documentos do WhatsApp"
  );

  // anexado pelo agente: a pessoa na mesma despesa recebe ja_estava; em outra, já resolvido
  const lAg = await lote(E1, cfg1, { em: "2026-12-03T12:00:00Z" });
  const dAg = await documento(E1, lAg, 1);
  await comoUsuario(db, null);
  const ra = await anexarServidor(E1, dAg, viva, "agente");
  await comoUsuario(db, U.fin);
  assert.deepEqual(await anexarTela(dAg, viva), { anexo_id: ra.anexo_id, ja_estava: true });
  assert.equal((await doc(dAg)).resolvido_por, "agente", "continua do agente");
  await falha(anexarTela(dAg, alvo), /agente_despesas:documento_ja_resolvido/);
  // descartado: já resolvido
  const dDesc = await documento(E1, lAg, 2);
  await descartarTela(dDesc, "Não é desta empresa");
  await falha(anexarTela(dDesc, alvo), /agente_despesas:documento_ja_resolvido/);

  // canal revogado depois: o documento real que já chegou continua na tela (o agente não anexa mais)
  const cfgVelho = await canal(E1, "real");
  const lVelho = await lote(E1, cfgVelho, { em: "2026-12-04T12:00:00Z" });
  const dVelho = await documento(E1, lVelho, 1);
  await db.query("update agente_despesas_config set revogado_em = now() where id = $1", [cfgVelho]);
  assert.equal(ids(await lista()).includes(dVelho), true);
  await comoUsuario(db, null);
  await falha(anexarServidor(E1, dVelho, viva), /agente_despesas:modo/);
  await comoUsuario(db, U.fin);
  assert.equal((await anexarTela(dVelho, viva)).ja_estava, false);

  // resolvidos saem da lista
  const agora = ids(await lista());
  for (const x of [dBoleto, dComp, dRecibo, dAg, dDesc, dVelho])
    assert.equal(agora.includes(x), false);
  assert.equal(agora.includes(dNota), true);
  await comoUsuario(db, null);
  console.log(
    "anexar pela tela: porta, não encontrado, despesa inválida, tipo e nome, auditoria com e-mail, idempotente, já resolvido: OK"
  );
}

// ---------- 4. descartar pela tela ----------
{
  const lD = await lote(E1, cfg1, { em: "2026-12-05T12:00:00Z" });
  const dX = await documento(E1, lD, 1, { tipo: "comprovante" });
  // porta
  await comoUsuario(db, null);
  await comoPapel("anon", () => falha(descartarTela(dX, "Não é despesa"), /permission denied/));
  await falha(descartarTela(dX, "Não é despesa"), /agente_despesas:acesso/);
  await comoUsuario(db, U.inativo);
  await falha(descartarTela(dX, "Não é despesa"), /agente_despesas:acesso/);
  await comoUsuario(db, U.outra);
  await falha(descartarTela(dX, "Não é despesa"), /agente_despesas:documento_nao_encontrado/);
  await comoUsuario(db, U.fin);
  await falha(descartarTela(dE2, "Não é despesa"), /agente_despesas:documento_nao_encontrado/);
  await falha(descartarTela(dEnsaio, "Não é despesa"), /agente_despesas:documento_nao_encontrado/);
  await falha(descartarTela(uuid(), "Não é despesa"), /agente_despesas:documento_nao_encontrado/);
  // motivo: 3 a 300 caracteres, sem contar os brancos das pontas (tab e quebra de linha também)
  for (const m of [
    null,
    "",
    "ab",
    "  ab  ",
    "   ",
    "\n\n\n",
    "\t \t",
    "\r\n\t\r\n",
    "\n ab \t",
    "\u00a0\u00a0\u00a0",
    "x".repeat(301),
  ])
    await falha(descartarTela(dX, m), /agente_despesas:campo:p_motivo/);
  assert.equal((await doc(dX)).situacao, "aguardando");

  const audAntes = await contar("audit_log");
  const r = await comoPapel("authenticated", () =>
    descartarTela(dX, "  Comprovante repetido de outro grupo  ")
  );
  assert.deepEqual(r, { documento_id: dX, ja_estava: false });
  const d = await doc(dX);
  assert.equal(d.situacao, "descartado");
  assert.equal(d.motivo_descarte, "Comprovante repetido de outro grupo");
  assert.equal(d.resolvido_por, "usuario");
  assert.equal(d.transacao_id, null);
  assert.equal(d.arquivo_removido_em, null, "o arquivo sai depois, pela limpeza");
  assert.equal(await contar("audit_log"), audAntes + 1);
  const aud = await um(db, "select * from audit_log where entidade_id=$1", [dX]);
  assert.equal(aud.empresa_id, E1);
  assert.equal(aud.usuario_email, "financeiro.exemplo@exemplo.com.br");
  assert.equal(aud.usuario_nome, "Pessoa Exemplo");
  assert.equal(aud.tipo_acao, "descartar");
  assert.equal(aud.entidade, "agente_despesas_documento");
  assert.equal(aud.modulo, "Financeiro");
  assert.equal(
    aud.descricao,
    "Documento do WhatsApp marcado como não despesa em Documentos do WhatsApp"
  );
  assert.deepEqual(aud.dados_novos, { documento_id: dX }, "o motivo não vai para a auditoria");
  // de novo: ja_estava, sem outra auditoria; anexado: já resolvido
  assert.deepEqual(await descartarTela(dX, "outro motivo"), { documento_id: dX, ja_estava: true });
  assert.equal((await doc(dX)).motivo_descarte, "Comprovante repetido de outro grupo");
  assert.equal(await contar("audit_log"), audAntes + 1);
  await falha(descartarTela(dBoleto, "Não é despesa"), /agente_despesas:documento_ja_resolvido/);
  // limites do motivo
  const d3 = await documento(E1, lD, 2);
  assert.equal((await descartarTela(d3, " abc ")).ja_estava, false);
  assert.equal((await doc(d3)).motivo_descarte, "abc");
  const d300 = await documento(E1, lD, 3);
  assert.equal((await descartarTela(d300, "y".repeat(300))).ja_estava, false);
  // a mesma conta da tela (trim do JavaScript, caracteres por code point): cada branco que o trim() tira o banco
  // também tira; o que o trim() não tira (U+200B, U+0085) conta como caractere nos dois
  const BRANCOS_DO_TRIM = [
    ..."\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a",
    ..."\u2028\u2029\u202f\u205f\u3000\ufeff",
  ];
  const motivosDaTela = [];
  for (const c of BRANCOS_DO_TRIM) motivosDaTela.push(c.repeat(3), `${c}ab${c}`, `${c}${c}abc${c}`);
  motivosDaTela.push("\u200bab", "ab\u0085", "\u200b\u200b", "ok \u{1f600}");
  let lM = null;
  for (const [i, m] of motivosDaTela.entries()) {
    const n = [...m.trim()].length;
    if (i % 11 === 0) lM = await lote(E1, cfg1, { em: "2026-12-05T12:00:00Z" }); // até 11 por lote
    const dM = await documento(E1, lM, i % 11);
    if (n >= 3 && n <= 300) {
      assert.equal((await descartarTela(dM, m)).ja_estava, false, `motivo ${JSON.stringify(m)}`);
      assert.equal(
        (await doc(dM)).motivo_descarte,
        m.trim(),
        `motivo ${JSON.stringify(m)} gravado`
      );
    } else {
      await falha(descartarTela(dM, m), /agente_despesas:campo:p_motivo/);
      assert.equal((await doc(dM)).situacao, "aguardando", `motivo ${JSON.stringify(m)}`);
    }
  }
  // o Admin também descarta
  await comoUsuario(db, U.admin);
  const dAdm = await documento(E1, lD, 4);
  assert.equal((await descartarTela(dAdm, "Não é despesa")).ja_estava, false);
  assert.equal(
    (await um(db, "select usuario_email from audit_log where entidade_id=$1", [dAdm]))
      .usuario_email,
    "admin@exemplo.com.br"
  );
  const agora = ids(await lista());
  for (const x of [dX, d3, d300, dAdm]) assert.equal(agora.includes(x), false);
  await comoUsuario(db, null);
  console.log(
    "descartar pela tela: porta, não encontrado, motivo 3 a 300, auditoria com e-mail sem o motivo, ja_estava, já resolvido: OK"
  );
}

// ---------- 4. no máximo 200, mais recentes primeiro ----------
{
  const cfg3 = await canal(E3, "real");
  // 19 lotes de 11 documentos = 209 aguardando; o lote g chega g minutos antes de 16/12 12:00
  await db.query(
    `with ls as (
       insert into agente_despesas_lote(empresa_id, config_id, chave, modo, grupo_hash, remetente_hash,
         primeira_mensagem_em, ultima_mensagem_em)
       select $1, $2, md5('c' || g) || md5('d' || g), 'real', md5('g' || g) || md5('h' || g),
              md5('r' || g) || md5('s' || g),
              timestamptz '2026-12-16 12:00:00+00' - make_interval(mins => g),
              timestamptz '2026-12-16 12:00:00+00' - make_interval(mins => g)
         from generate_series(1, 19) g
       returning id, primeira_mensagem_em)
     insert into agente_despesas_documento(empresa_id, lote_id, indice, tipo, arquivo_ref, arquivo_sha256)
     select $1, ls.id, i, 'nota_fiscal',
            'comprovantes/' || $3::text || '/agente-despesas/real/2026/12/' || gen_random_uuid() || '.pdf',
            md5(ls.id::text || i) || md5(i || ls.id::text)
       from ls, generate_series(0, 10) i`,
    [E3, cfg3, E3]
  );
  assert.equal(await contar("agente_despesas_documento where empresa_id=$1", [E3]), 209);
  await comoUsuario(db, { ...U.fin, app_metadata: { empresa_id: E3 } });
  const r = await lista();
  assert.equal(r.length, 200);
  const chegadas = r.map((x) => new Date(x.recebido_em).getTime());
  for (let i = 1; i < chegadas.length; i++)
    assert.ok(chegadas[i] <= chegadas[i - 1], "ordem por chegada, mais recente primeiro");
  // entram os 18 lotes mais recentes (11 x 18 = 198) e os 2 primeiros documentos do mais antigo (g = 19)
  assert.equal(new Date(r[0].recebido_em).toISOString(), "2026-12-16T11:59:00.000Z");
  assert.equal(new Date(r[197].recebido_em).toISOString(), "2026-12-16T11:42:00.000Z");
  assert.equal(new Date(r[199].recebido_em).toISOString(), "2026-12-16T11:41:00.000Z");
  await comoUsuario(db, null);
  console.log("lista: no máximo 200, mais recentes primeiro: OK");
}

// ---------- volta atrás (tools/desfazer-agente-despesas.sql, §5.13) e reaplicação ----------
{
  const ferramenta = fs.readFileSync(
    path.join(MIG, "../../tools/desfazer-agente-despesas.sql"),
    "utf8"
  );
  const desfazer = async () => assert.equal((await db.exec(ferramenta)).at(-1).rows[0].res, "ok");
  const totalTx = await contar("transacao_financeira");
  // a volta atrás só vale antes de lote real: aqui, para provar o SQL, apaga as linhas do teste antes
  await db.exec(
    "delete from agente_despesas_fundo_fixo; delete from agente_despesas_documento; delete from agente_despesas_lancamento; delete from agente_despesas_item; delete from agente_despesas_lote; delete from agente_despesas_config;"
  );
  await desfazer();
  const sobras = await todos(
    db,
    "select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like '%agente_despesas%' order by 1"
  );
  assert.deepEqual(
    sobras.map((x) => x.proname),
    [],
    "nenhuma função do agente fica (nem as da tela)"
  );
  assert.equal(
    (await um(db, "select to_regclass('public.agente_despesas_documento') as t")).t,
    null
  );
  assert.equal(await contar("transacao_financeira"), totalTx, "o desfazer não toca em despesa");
  await desfazer(); // reaplicável
  for (const m of [
    "0185_agente_despesas.sql",
    "0186_agente_despesas_fornecedor.sql",
    "0188_agente_despesas_fundo_fixo.sql",
    "0191_agente_despesas_documentos_tela.sql",
  ])
    await aplicarOk(db, m);
  for (const fn of TELA) assert.equal(await pode("authenticated", fn), true, `de volta: ${fn}`);
  console.log("desfazer (com a 0191) e reaplicar: OK");
}

console.log("t0191: TUDO OK");
