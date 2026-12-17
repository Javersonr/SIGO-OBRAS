// t0192 — Agente de Despesas (WhatsApp): arquivo reenviado fecha a cópia velha (migração 0192), no PGlite.
// Spec: docs/superpowers/specs/2026-11-26-agente-despesas-whatsapp-design.md, §7.16. Só dados inventados
// (e-mails @exemplo.com.br; UUIDs de exemplo; SHA-256 sorteados).
//   cd supabase/tests/financeiro && npm i --no-save @electric-sql/pglite && node t0192.mjs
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

const E1 = "00000000-0000-0000-0000-0000000000e1",
  E2 = "00000000-0000-0000-0000-0000000000e2";
const hex = () => crypto.randomBytes(32).toString("hex");
const uuid = () => crypto.randomUUID();
const refReal = (e) => `comprovantes/${e}/agente-despesas/real/2026/12/${uuid()}.pdf`;
const MOTIVO = "O mesmo arquivo foi reenviado no grupo: ficou o envio mais novo.";
// a assinatura que a camada da função chama: o p_empresa_id ela injeta em toda RPC do agente (camada.ts)
const FN = "agente_despesas_resolver_reenviados(uuid,uuid,text[])";

// O mesmo recorte do t0191: o que a 0185/0186/0188/0191 leem e o harness não tem, mais a porta da tela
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

const MIGRACOES = [
  "0185_agente_despesas.sql",
  "0186_agente_despesas_fornecedor.sql",
  "0188_agente_despesas_fundo_fixo.sql",
  "0191_agente_despesas_documentos_tela.sql",
  "0192_agente_despesas_reenviados.sql",
];
async function aplicarOk(db, arquivo) {
  const r = await db.exec(fs.readFileSync(path.join(MIG, arquivo), "utf8"));
  assert.equal(r.at(-1).rows[0].res, "ok", `${arquivo} termina em ok`);
}

const db = await novoBanco();
await db.exec(EXTRAS);
await db.query("insert into empresa(id,nome) values ($1,'A'),($2,'B')", [E1, E2]);
await aplicar(db, "0155_extrato_derivado_da_transacao.sql");
for (const m of MIGRACOES) await aplicarOk(db, m);
await aplicarOk(db, "0192_agente_despesas_reenviados.sql"); // aplicada duas vezes
console.log("0192 aplica (depois de 0185, 0186, 0188 e 0191) e reaplica: OK");

// ---------- ajudantes ----------
async function canal(e, grupos) {
  return (
    await um(
      db,
      "insert into agente_despesas_config(empresa_id, chave_hash, modo, grupos_hash, nome) values ($1,$2,'real',$3,$4) returning id",
      [e, hex(), grupos, `despesas-${crypto.randomBytes(3).toString("hex")}`]
    )
  ).id;
}
// o lote mais velho já terminou (concluido); o que chama a RPC ainda está aberto (ela roda antes de ele concluir)
async function lote(e, cfg, grupo, em, modo = "real", situacao = "concluido") {
  return (
    await um(
      db,
      `insert into agente_despesas_lote(empresa_id, config_id, chave, modo, grupo_hash, remetente_hash, remetente_nome,
         primeira_mensagem_em, ultima_mensagem_em, situacao, resultado)
       values ($1,$2,$3,$4,$5,$6,'Remetente Exemplo',$7,$7,$8,$9) returning id`,
      [
        e,
        cfg,
        hex(),
        modo,
        grupo,
        hex(),
        em,
        situacao,
        situacao === "concluido" ? "aguardando" : null,
      ]
    )
  ).id;
}
// arquivo que o lote recebeu (item)
const item = (e, l, indice, sha) =>
  db.query(
    `insert into agente_despesas_item(empresa_id, lote_id, indice, tipo, arquivo_mime, arquivo_sha256, arquivo_ref, estado)
     values ($1,$2,$3,'arquivo','application/pdf',$4,$5,'lido')`,
    [e, l, indice, sha, refReal(e)]
  );
async function documento(e, l, indice, sha, o = {}) {
  return (
    await um(
      db,
      `insert into agente_despesas_documento(empresa_id, lote_id, indice, tipo, arquivo_ref, arquivo_sha256,
         emitente_nome, valor, situacao, transacao_id, resolvido_em, resolvido_por, motivo_descarte)
       values ($1,$2,$3,$4,$5,$6,'Loja Exemplo',120,$7,$8,$9,$10,$11) returning id`,
      [
        e,
        l,
        indice,
        o.tipo ?? "boleto",
        refReal(e),
        sha,
        o.situacao ?? "aguardando",
        o.transacao_id ?? null,
        o.situacao && o.situacao !== "aguardando" ? "2026-12-09T10:00:00Z" : null,
        o.resolvido_por ?? null,
        o.motivo_descarte ?? null,
      ]
    )
  ).id;
}
async function novaTx(e) {
  return (
    await um(
      db,
      `insert into transacao_financeira(empresa_id,tipo,status,valor,data,descricao,fornecedor_nome)
       values ($1,'Despesa','pago',120,'2026-12-09','Material Exemplo','Loja Exemplo') returning id`,
      [e]
    )
  ).id;
}
// chama como o PostgREST: pelos NOMES, com as chaves que a camada manda (p_lote_id e p_shas do acoes.ts, mais o
// p_empresa_id). Faltou ou sobrou nome, o PostgREST não acha a função (PGRST202) e a falha só vai para o log
const resolver = async (l, shas, e = E1) =>
  (
    await um(
      db,
      "select agente_despesas_resolver_reenviados(p_lote_id => $1::uuid, p_shas => $2::text[], p_empresa_id => $3::uuid) as r",
      [l, shas, e]
    )
  ).r;
const contar = async (sql, p = []) => (await um(db, `select count(*)::int as n from ${sql}`, p)).n;
const doc = (id) => um(db, "select * from agente_despesas_documento where id=$1", [id]);
const fotos = async (idsDoc) =>
  new Map(
    (
      await todos(
        db,
        "select id, to_jsonb(d)::text as j from agente_despesas_documento d where id = any($1::uuid[])",
        [idsDoc]
      )
    ).map((x) => [x.id, x.j])
  );
const ordenados = (xs) => [...xs].sort();
const VAZIO = { resolvidos: 0, documentos: [] };
async function erro(p) {
  try {
    await p;
  } catch (e) {
    return { code: e.code, message: e.message };
  }
  throw new Error("era para falhar e não falhou");
}
async function comoPapel(papel, fn) {
  await db.exec(`set role ${papel}`);
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}
// a tela, pelo Admin da empresa 1 (Financeiro → Despesas)
await db.query(
  "insert into usuario_empresa(usuario_email, empresa_id, nome_completo, perfil) values ('admin@exemplo.com.br',$1,'Admin Exemplo','Admin')",
  [E1]
);
const ADMIN = {
  sub: "123e4567-e89b-12d3-a456-426614174002",
  email: "admin@exemplo.com.br",
  app_metadata: { empresa_id: E1 },
};
async function naTela() {
  await comoUsuario(db, ADMIN);
  try {
    return new Set(
      (await um(db, "select agente_despesas_documentos_tela() as r")).r.map((x) => x.id)
    );
  } finally {
    await comoUsuario(db, null);
  }
}

// ---------- permissões ----------
const pode = async (papel) =>
  (await um(db, "select has_function_privilege($1, $2, 'execute') as ok", [papel, `public.${FN}`]))
    .ok;
assert.equal(await pode("service_role"), true, "service_role executa");
assert.equal(await pode("anon"), false, "anon não executa");
assert.equal(await pode("authenticated"), false, "authenticated não executa");
console.log("permissões: só service_role: OK");

// ---------- assinatura: uma só, com os nomes que a camada manda ----------
const assinaturas = async () =>
  (
    await todos(
      db,
      "select pg_get_function_identity_arguments(oid) as a from pg_proc where pronamespace = 'public'::regnamespace and proname = 'agente_despesas_resolver_reenviados'"
    )
  ).map((x) => x.a);
assert.deepEqual(
  await assinaturas(),
  ["p_empresa_id uuid, p_lote_id uuid, p_shas text[]"],
  "uma assinatura só, com o p_empresa_id que a camada injeta"
);
console.log("assinatura (p_empresa_id, p_lote_id, p_shas), sem sobra de outra: OK");

// ---------- 1. a cópia velha do mesmo grupo fecha; o resto não muda ----------
const G1 = hex(),
  G2 = hex();
const cfg = await canal(E1, [G1, G2]);
const cfgOutro = await canal(E1, [G1]); // outro canal da mesma empresa, mesmo grupo
const cfgE2 = await canal(E2, [G1]);
const [S1, S2, S3, S4] = [hex(), hex(), hex(), hex()];
const lAtual = await lote(E1, cfg, G1, "2026-12-10T12:00:00Z", "real", "aberto");
await item(E1, lAtual, 1, S1);
await item(E1, lAtual, 2, S2);
await item(E1, lAtual, 3, S4); // arquivo do lote que a função não mandou (não foi guardado)
{
  // mais velhos, mesmo canal e grupo, aguardando: fecham
  const lV1 = await lote(E1, cfg, G1, "2026-12-09T08:00:00Z");
  const dA = await documento(E1, lV1, 1, S1);
  const dS3 = await documento(E1, lV1, 2, S3); // S3 vem na lista, mas não é arquivo do lote atual
  const dS4 = await documento(E1, lV1, 3, S4); // S4 é arquivo do lote atual, mas não veio na lista
  const lV2 = await lote(E1, cfg, G1, "2026-12-10T11:59:59Z");
  const dB = await documento(E1, lV2, 1, S1, { tipo: "comprovante" });
  const dC = await documento(E1, lV2, 2, S2, { tipo: "nota_fiscal" });
  // mais velho, mas já resolvido
  const lV3 = await lote(E1, cfg, G1, "2026-12-08T08:00:00Z");
  const tx = await novaTx(E1);
  const dAnexado = await documento(E1, lV3, 1, S1, {
    situacao: "anexado",
    transacao_id: tx,
    resolvido_por: "agente",
  });
  const dDescartado = await documento(E1, lV3, 2, S1, {
    situacao: "descartado",
    resolvido_por: "usuario",
    motivo_descarte: "Não é despesa da empresa",
  });
  // mais velho, mas de ensaio; de outro grupo; de outro canal; de outra empresa; mais novo
  const dEnsaioVelho = await documento(
    E1,
    await lote(E1, cfg, G1, "2026-12-09T09:00:00Z", "ensaio"),
    1,
    S1
  );
  const dOutroGrupo = await documento(E1, await lote(E1, cfg, G2, "2026-12-09T09:00:00Z"), 1, S1);
  const dOutroCanal = await documento(
    E1,
    await lote(E1, cfgOutro, G1, "2026-12-09T09:00:00Z"),
    1,
    S1
  );
  const dOutraEmpresa = await documento(
    E2,
    await lote(E2, cfgE2, G1, "2026-12-09T09:00:00Z"),
    1,
    S1
  );
  const dNovo = await documento(E1, await lote(E1, cfg, G1, "2026-12-10T12:00:01Z"), 1, S1);

  const FECHAM = [dA, dB, dC];
  const FICAM = [
    dS3,
    dS4,
    dAnexado,
    dDescartado,
    dEnsaioVelho,
    dOutroGrupo,
    dOutroCanal,
    dOutraEmpresa,
    dNovo,
  ];
  const antes = await fotos(FICAM);
  const txAntes = JSON.stringify(await todos(db, "select * from transacao_financeira order by id"));
  const anexosAntes = await contar("transacao_anexo");
  const audAntes = await contar("audit_log");
  const telaAntes = await naTela();
  for (const d of [...FECHAM, dS3, dS4, dOutroGrupo, dOutroCanal, dNovo])
    assert.equal(telaAntes.has(d), true, "aguardando de lote real aparece na tela antes");

  const r = await resolver(lAtual, [S1, S2, S3]);
  assert.deepEqual(r, { resolvidos: 3, documentos: ordenados(FECHAM) }, "fecha as 3, por id");
  for (const id of FECHAM) {
    const d = await doc(id);
    assert.equal(d.situacao, "descartado");
    assert.equal(d.motivo_descarte, MOTIVO);
    assert.equal(d.resolvido_por, "agente");
    assert.ok(d.resolvido_em, "resolvido_em gravado");
    assert.equal(d.transacao_id, null);
    assert.equal(d.arquivo_removido_em, null, "o arquivo sai depois, pela limpeza");
  }
  const depois = await fotos(FICAM);
  for (const id of FICAM) assert.equal(depois.get(id), antes.get(id), `não muda: ${id}`);
  assert.equal(
    JSON.stringify(await todos(db, "select * from transacao_financeira order by id")),
    txAntes,
    "nenhuma despesa muda"
  );
  assert.equal(await contar("transacao_anexo"), anexosAntes, "nenhum anexo novo");

  // auditoria: uma linha por documento fechado
  assert.equal(await contar("audit_log"), audAntes + 3);
  for (const id of FECHAM) {
    const aud = await todos(db, "select * from audit_log where entidade_id=$1", [id]);
    assert.equal(aud.length, 1);
    assert.equal(aud[0].empresa_id, E1);
    assert.equal(aud[0].usuario_email, "agente-despesas");
    assert.equal(aud[0].usuario_nome, "Agente de Despesas (WhatsApp)");
    assert.equal(aud[0].tipo_acao, "descartar");
    assert.equal(aud[0].entidade, "agente_despesas_documento");
    assert.equal(
      aud[0].descricao,
      "Documento do WhatsApp fechado sozinho: o mesmo arquivo foi reenviado no grupo"
    );
    assert.equal(aud[0].modulo, "Financeiro");
    assert.deepEqual(aud[0].dados_novos, { documento_id: id, lote_novo: lAtual });
    assert.equal(aud[0].status, "sucesso");
  }

  // a tela não mostra mais os fechados; os outros aguardando da empresa continuam
  const telaDepois = await naTela();
  for (const d of FECHAM) assert.equal(telaDepois.has(d), false, "fechado sai da tela");
  for (const d of [dS3, dS4, dOutroGrupo, dOutroCanal, dNovo])
    assert.equal(telaDepois.has(d), true, "aguardando que não fechou continua na tela");

  // idempotente: a segunda chamada não acha nada nem audita outra vez
  assert.deepEqual(await resolver(lAtual, [S1, S2, S3]), VAZIO);
  assert.equal(await contar("audit_log"), audAntes + 3);
  console.log(
    "cópia velha aguardando do mesmo canal e grupo fecha (motivo, agente, auditoria, sai da tela); resto intacto; idempotente: OK"
  );
}

// ---------- 2. mesma primeira_mensagem_em: desempata pelo id, num sentido só ----------
{
  const G = hex();
  const S5 = hex();
  const em = "2026-12-11T09:00:00Z";
  const la = await lote(E1, cfg, G, em);
  const lb = await lote(E1, cfg, G, em);
  const [menor, maior] = (
    await todos(db, "select id from agente_despesas_lote where id = any($1::uuid[]) order by id", [
      [la, lb],
    ])
  ).map((x) => x.id);
  await item(E1, menor, 1, S5);
  await item(E1, maior, 1, S5);
  const dMenor = await documento(E1, menor, 1, S5);
  const dMaior = await documento(E1, maior, 1, S5);
  assert.deepEqual(await resolver(menor, [S5]), VAZIO, "o de id menor não fecha o do id maior");
  assert.deepEqual(await resolver(maior, [S5]), { resolvidos: 1, documentos: [dMenor] });
  assert.deepEqual(await resolver(menor, [S5]), VAZIO);
  assert.equal((await doc(dMenor)).situacao, "descartado");
  assert.equal((await doc(dMaior)).situacao, "aguardando", "um sentido só: um dos dois fica");
  console.log("mesma chegada: só o lote de id maior fecha a cópia do de id menor: OK");
}

// ---------- 2b. lote mais velho ainda aberto (gravando ou à espera de retomada): a cópia dele fica ----------
{
  const G = hex();
  const S9 = hex();
  const lVelho = await lote(E1, cfg, G, "2026-12-11T07:00:00Z", "real", "aberto");
  const dVelho = await documento(E1, lVelho, 1, S9, { tipo: "nota_fiscal" });
  const lNovo = await lote(E1, cfg, G, "2026-12-11T07:30:00Z", "real", "aberto");
  await item(E1, lNovo, 1, S9);
  const antes = await fotos([dVelho]);
  assert.deepEqual(await resolver(lNovo, [S9]), VAZIO, "lote velho aberto não perde a cópia");
  assert.equal((await fotos([dVelho])).get(dVelho), antes.get(dVelho));
  // o lote velho termina: a próxima chamada (a retomada do novo) fecha
  await db.query(
    "update agente_despesas_lote set situacao = 'concluido', resultado = 'aguardando' where id = $1",
    [lVelho]
  );
  assert.deepEqual(await resolver(lNovo, [S9]), { resolvidos: 1, documentos: [dVelho] });
  console.log("lote mais velho ainda aberto: a cópia dele fica; depois de concluído, fecha: OK");
}

// ---------- 3. lote atual de ensaio não fecha nada ----------
{
  const G = hex();
  const S6 = hex();
  const dVelho = await documento(E1, await lote(E1, cfg, G, "2026-12-11T08:00:00Z"), 1, S6);
  const lEnsaio = await lote(E1, cfg, G, "2026-12-11T10:00:00Z", "ensaio");
  await item(E1, lEnsaio, 1, S6);
  const antes = await fotos([dVelho]);
  assert.deepEqual(await resolver(lEnsaio, [S6]), VAZIO);
  assert.equal((await fotos([dVelho])).get(dVelho), antes.get(dVelho), "ensaio não mexe");
  // o mesmo arquivo num lote real mais novo fecha (o caso acima não passou por acaso)
  const lReal = await lote(E1, cfg, G, "2026-12-11T11:00:00Z");
  await item(E1, lReal, 1, S6);
  assert.deepEqual(await resolver(lReal, [S6]), { resolvidos: 1, documentos: [dVelho] });
  console.log("lote atual de ensaio: nada fecha; o real mais novo fecha: OK");
}

// ---------- 4. entrada ----------
{
  assert.deepEqual(await resolver(lAtual, null), VAZIO, "p_shas nulo");
  assert.deepEqual(await resolver(lAtual, []), VAZIO, "p_shas vazio");
  const invalidas = [
    [S1.toUpperCase()],
    ["abc"],
    ["g".repeat(64)],
    [`${S1} `],
    [S1, null],
    Array.from({ length: 201 }, hex),
  ];
  for (const shas of invalidas) {
    const e = await erro(resolver(lAtual, shas));
    assert.match(e.message, /agente_despesas:campo:p_shas/, JSON.stringify(shas).slice(0, 80));
    assert.equal(e.code, "P0001");
  }
  // 200 entradas válidas passam (o limite é > 200)
  assert.deepEqual(await resolver(lAtual, [S1, ...Array.from({ length: 199 }, hex)]), VAZIO);
  for (const l of [uuid(), null]) {
    const e = await erro(resolver(l, [S1]));
    assert.match(e.message, /agente_despesas:lote_nao_encontrado/);
    assert.equal(e.code, "P0001");
  }
  // sem o p_empresa_id (a forma que a camada nunca manda) a função não existe
  const semEmpresa = await erro(
    um(
      db,
      "select agente_despesas_resolver_reenviados(p_lote_id => $1::uuid, p_shas => $2::text[]) as r",
      [lAtual, [S1]]
    )
  );
  assert.equal(semEmpresa.code, "42883", "sem p_empresa_id: função não existe");
  console.log(
    "entrada: nulo ou vazio = 0; SHA-256 inválido ou mais de 200 = campo:p_shas; lote inexistente; sem p_empresa_id não existe: OK"
  );
}

// ---------- 5. quem chama ----------
{
  const G = hex();
  const S7 = hex();
  const dVelho = await documento(E1, await lote(E1, cfg, G, "2026-12-12T08:00:00Z"), 1, S7);
  const lNovo = await lote(E1, cfg, G, "2026-12-12T09:00:00Z");
  await item(E1, lNovo, 1, S7);
  // anon e authenticated: sem EXECUTE
  for (const papel of ["anon", "authenticated"]) {
    const e = await comoPapel(papel, () => erro(resolver(lNovo, [S7])));
    assert.match(e.message, /permission denied/, papel);
    assert.equal(e.code, "42501", papel);
  }
  // JWT de usuário (anon ou authenticated) em quem tem EXECUTE: a porta recusa
  for (const claims of [ADMIN, { ...ADMIN, role: "anon" }]) {
    await comoUsuario(db, claims);
    const e = await erro(resolver(lNovo, [S7]));
    await comoUsuario(db, null);
    assert.match(e.message, /agente_despesas:acesso/);
    assert.equal(e.code, "42501");
  }
  assert.equal((await doc(dVelho)).situacao, "aguardando", "recusado não mexe");
  // service_role (a função agente-despesas): passa e fecha
  await comoUsuario(db, { role: "service_role" });
  const r = await comoPapel("service_role", () => resolver(lNovo, [S7]));
  await comoUsuario(db, null);
  assert.deepEqual(r, { resolvidos: 1, documentos: [dVelho] });
  assert.equal((await doc(dVelho)).resolvido_por, "agente");
  // a trava em ordem (FOR UPDATE por id) não dá para provar com uma conexão só: confere o texto
  const src = (
    await um(
      db,
      "select prosrc from pg_proc where proname = 'agente_despesas_resolver_reenviados' and pronamespace = 'public'::regnamespace"
    )
  ).prosrc;
  assert.match(src, /order by d\.id\s+for update of d/);
  console.log(
    "quem chama: anon e authenticated sem EXECUTE, JWT de usuário recusado, service_role passa: OK"
  );
}

// ---------- 6. a empresa é a da camada: lote de outra empresa não é achado ----------
{
  const G = hex();
  const S8 = hex();
  const dVelhoE2 = await documento(E2, await lote(E2, cfgE2, G, "2026-12-13T08:00:00Z"), 1, S8);
  const lNovoE2 = await lote(E2, cfgE2, G, "2026-12-13T09:00:00Z");
  await item(E2, lNovoE2, 1, S8);
  const antes = await fotos([dVelhoE2]);
  const audAntes = await contar("audit_log");
  for (const e of [E1, null]) {
    const r = await erro(resolver(lNovoE2, [S8], e));
    assert.match(r.message, /agente_despesas:lote_nao_encontrado/, `empresa ${e}`);
    assert.equal(r.code, "P0001");
  }
  assert.equal(
    (await fotos([dVelhoE2])).get(dVelhoE2),
    antes.get(dVelhoE2),
    "lote de outra empresa: nada muda"
  );
  assert.equal(await contar("audit_log"), audAntes, "nem auditoria");
  // pela empresa do lote fecha (o caso acima não passou por acaso)
  assert.deepEqual(await resolver(lNovoE2, [S8], E2), { resolvidos: 1, documentos: [dVelhoE2] });
  assert.equal(
    (await um(db, "select empresa_id from audit_log where entidade_id = $1", [dVelhoE2]))
      .empresa_id,
    E2
  );
  console.log("lote de outra empresa (ou empresa nula) = lote_nao_encontrado, nada muda: OK");
}

// ---------- volta atrás (tools/desfazer-agente-despesas.sql) e reaplicação ----------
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
    "nenhuma função do agente fica (nem a da 0192)"
  );
  assert.equal(await contar("transacao_financeira"), totalTx, "o desfazer não toca em despesa");
  await desfazer(); // reaplicável
  // banco onde ficou o rascunho sem p_empresa_id: a 0192 tira a sobra (senão seriam duas assinaturas)
  await db.exec(
    "create function public.agente_despesas_resolver_reenviados(p_lote_id uuid, p_shas text[]) returns jsonb language sql as 'select null::jsonb'"
  );
  for (const m of MIGRACOES) await aplicarOk(db, m);
  assert.equal(await pode("service_role"), true, "de volta: service_role executa");
  assert.equal(await pode("authenticated"), false, "de volta: authenticated não executa");
  assert.deepEqual(await assinaturas(), ["p_empresa_id uuid, p_lote_id uuid, p_shas text[]"]);
  await falha(resolver(uuid(), [S1]), /agente_despesas:lote_nao_encontrado/);
  console.log("desfazer (com a 0192) e reaplicar 0185 a 0192: OK");
}

console.log("t0192: TUDO OK");
