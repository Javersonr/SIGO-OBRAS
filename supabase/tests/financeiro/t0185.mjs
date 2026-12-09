// t0185 — Agente de Despesas (WhatsApp): RPCs, critérios, varredura e retenção da migração 0185 no PGlite.
// Spec: docs/superpowers/specs/2026-11-26-agente-despesas-whatsapp-design.md, §5 e §10.4. Só dados inventados.
//   cd supabase/tests/financeiro && npm i --no-save @electric-sql/pglite && node t0185.mjs
// Com COM_0186=1, a 0186 entra logo depois da 0185: os mesmos testes rodam contra a agente_despesas_lancar da 0186
// (sem fornecedor_novo ela tem de fazer exatamente o que a 0185 faz).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { novoBanco, um, comoUsuario, falha, aplicar, MIG } from "./harness.mjs";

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
  E2 = "00000000-0000-0000-0000-0000000000e2",
  E3 = "00000000-0000-0000-0000-0000000000e3";
const hex = () => crypto.randomBytes(32).toString("hex");
const uuid = () => crypto.randomUUID();
const refReal = (e, ext = "pdf") =>
  `comprovantes/${e}/agente-despesas/real/2026/11/${uuid()}.${ext}`;

// O que a 0185 lê e o harness não tem (§10.4)
const EXTRAS = `
alter table public.projeto add column if not exists deleted_at timestamptz,
  add column if not exists arquivado boolean default false,
  add column if not exists titulo text, add column if not exists numero_contrato text;
alter table public.fornecedor add column if not exists deleted_at timestamptz,
  add column if not exists cnpj text, add column if not exists dados_bancarios jsonb;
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
`;

async function aplicarOk(db, arquivo, pasta = MIG) {
  const r = await db.exec(fs.readFileSync(path.join(pasta, arquivo), "utf8"));
  assert.equal(r.at(-1).rows[0].res, "ok", `${arquivo} termina em ok`);
}

const db = await novoBanco();
await db.exec(EXTRAS);
await db.query("insert into empresa(id,nome) values ($1,'A'),($2,'B'),($3,'C')", [E1, E2, E3]);
await aplicar(db, "0155_extrato_derivado_da_transacao.sql");
await aplicarOk(db, "0185_agente_despesas.sql");
await aplicarOk(db, "0185_agente_despesas.sql"); // aplicada duas vezes
console.log("0185 aplica e reaplica: OK");
if (process.env.COM_0186) {
  await aplicarOk(db, "0186_agente_despesas_fornecedor.sql");
  console.log("com a 0186 por cima");
}

// ---------- permissões ----------
for (const [papel, fn] of [
  ["authenticated", "agente_despesas_lancar(uuid,uuid,integer,jsonb,jsonb,jsonb)"],
  ["anon", "agente_despesas_pendencias(uuid,date,integer,date)"],
  ["authenticated", "agente_despesas_tem_comprovante(transacao_financeira)"],
]) {
  const r = await um(db, "select has_function_privilege($1, $2, 'execute') as ok", [
    papel,
    `public.${fn}`,
  ]);
  assert.equal(r.ok, false, `${papel} sem EXECUTE em ${fn}`);
}
assert.equal(
  (
    await um(
      db,
      "select has_function_privilege('service_role', 'public.agente_despesas_retencao()', 'execute') as ok"
    )
  ).ok,
  true
);
for (const t of ["agente_despesas_lote", "agente_despesas_documento"]) {
  const r = await um(db, "select has_table_privilege('authenticated', $1, 'select') as ok", [
    `public.${t}`,
  ]);
  assert.equal(r.ok, false, `authenticated sem SELECT em ${t}`);
}
assert.equal(
  (await um(db, "select count(*)::int as n from cron.job where jobname='agente_despesas_retencao'"))
    .n,
  1
);

// ---------- ajudantes ----------
async function canal(e, modo = "real") {
  return (
    await um(
      db,
      "insert into agente_despesas_config(empresa_id, chave_hash, modo, grupos_hash, nome) values ($1,$2,$3,array[$4], $5) returning id",
      [e, hex(), modo, hex(), `despesas-${crypto.randomBytes(3).toString("hex")}`]
    )
  ).id;
}
async function lote(e, cfg, modo = "real", extra = {}) {
  return (
    await um(
      db,
      `insert into agente_despesas_lote(empresa_id, config_id, chave, modo, grupo_hash, remetente_hash, remetente_nome,
         primeira_mensagem_em, ultima_mensagem_em, texto_original, created_at)
       values ($1,$2,$3,$4,$5,$6,'Remetente Teste', now(), now(), 'pix 150 areia', coalesce($7::timestamptz, now()))
       returning id`,
      [e, cfg, hex(), modo, hex(), hex(), extra.created_at ?? null]
    )
  ).id;
}
const despesa = (o = {}) => ({
  valor: 150,
  data: "2026-11-20",
  data_vencimento: "2026-11-27",
  descricao: "Areia · PIX pix@exemplo.com.br",
  projeto_id: null,
  projeto_nome: null,
  fornecedor_id: null,
  fornecedor_nome: null,
  forma_pagamento: "pix",
  numero_documento: null,
  chave_nfe: null,
  observacoes: "Dados para pagamento\nPIX: pix@exemplo.com.br",
  ...o,
});
const marcas = (o = {}) => ({
  documento_favorecido: null,
  chaves_pix: ["pix@exemplo.com.br"],
  linha_digitavel: null,
  copia_e_cola_sha256: null,
  arquivos_sha256: [hex()],
  valor_lido: 150,
  faltando: [],
  vencimento_padrao: null,
  ...o,
});
async function lancar(e, l, i, d = despesa(), anexos = [], m = marcas()) {
  const r = (
    await um(db, "select agente_despesas_lancar($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb) as r", [
      e,
      l,
      i,
      JSON.stringify(d),
      JSON.stringify(anexos),
      JSON.stringify(m),
    ])
  ).r;
  if (!process.env.COM_0186) return r;
  // a 0186 só acrescenta o fornecedor à resposta; sem fornecedor_novo ele é o da despesa e nunca "criado"
  const { fornecedor_id, fornecedor_nome, fornecedor_criado, ...resto } = r;
  assert.equal(fornecedor_criado, false);
  assert.equal(fornecedor_id ?? null, d.fornecedor_id ?? null);
  void fornecedor_nome;
  return resto;
}
const contar = async (sql, p = []) => (await um(db, `select count(*)::int as n from ${sql}`, p)).n;
const tx = async (id) => um(db, "select * from transacao_financeira where id=$1", [id]);
async function novaTx(e, o = {}) {
  const c = {
    tipo: "Despesa",
    status: "em_aberto",
    valor: 100,
    data: "2026-11-20",
    data_vencimento: null,
    data_pagamento: null,
    descricao: "Despesa teste",
    projeto_id: null,
    projeto_nome: null,
    fornecedor_id: null,
    fornecedor_nome: null,
    numero_documento: null,
    chave_nfe: null,
    parcelado: false,
    parcelas: null,
    referencia_tipo: null,
    deleted_at: null,
    ...o,
  };
  return (
    await um(
      db,
      `insert into transacao_financeira(empresa_id,tipo,status,valor,data,data_vencimento,data_pagamento,descricao,
         projeto_id,projeto_nome,fornecedor_id,fornecedor_nome,numero_documento,chave_nfe,parcelado,parcelas,
         referencia_tipo,deleted_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,coalesce($16::jsonb,'[]'::jsonb),$17,$18) returning id`,
      [
        e,
        c.tipo,
        c.status,
        c.valor,
        c.data,
        c.data_vencimento,
        c.data_pagamento,
        c.descricao,
        c.projeto_id,
        c.projeto_nome,
        c.fornecedor_id,
        c.fornecedor_nome,
        c.numero_documento,
        c.chave_nfe,
        c.parcelado,
        c.parcelas,
        c.referencia_tipo,
        c.deleted_at,
      ]
    )
  ).id;
}
async function documento(e, l, indice, o = {}) {
  return (
    await um(
      db,
      `insert into agente_despesas_documento(empresa_id, lote_id, indice, tipo, arquivo_ref, arquivo_sha256,
         emitente_nome, valor, data_emissao, created_at)
       values ($1,$2,$3,$4,$5,$6,'Emitente Teste',$7,$8, coalesce($9::timestamptz, now())) returning id`,
      [
        e,
        l,
        indice,
        o.tipo ?? "nota_fiscal",
        o.ref ?? refReal(e),
        hex(),
        o.valor ?? 300,
        o.data_emissao ?? null,
        o.created_at ?? null,
      ]
    )
  ).id;
}

// ---------- agente_despesas_lancar ----------
const conta = (
  await um(
    db,
    "insert into conta_financeira(empresa_id,nome,tipo,saldo_inicial) values ($1,'Banco','Banco',1000) returning id",
    [E1]
  )
).id;
await db.query("select recalcular_saldo_conta($1)", [conta]);
const saldo = async () =>
  Number(
    (await um(db, "select saldo_atual from conta_financeira where id=$1", [conta])).saldo_atual
  );
const saldoAntes = await saldo();

const cfgReal = await canal(E1, "real");
const l1 = await lote(E1, cfgReal, "real");
const ref1 = refReal(E1);
const r1 = await lancar(E1, l1, 0, despesa(), [
  { ref: ref1, nome: "boleto.pdf", tipo: "documento" },
]);
assert.equal(r1.criada, true);
assert.equal(r1.chave_nfe_descartada, false);
const t1 = await tx(r1.transacao_id);
assert.equal(t1.status, "em_aberto");
assert.equal(t1.conta_id, null);
assert.equal(t1.data_pagamento, null);
assert.equal(Number(t1.valor), 150);
assert.equal(await contar("extrato_bancario where transacao_id=$1", [r1.transacao_id]), 0);
assert.equal(await contar("extrato_bancario where hash_linha like 'tx:%'"), 0);
assert.equal(await saldo(), saldoAntes);
assert.equal(
  await contar("transacao_anexo where transacao_id=$1 and url=$2 and tipo='documento'", [
    r1.transacao_id,
    ref1,
  ]),
  1
);
assert.equal(await contar("agente_despesas_lancamento where lote_id=$1 and indice=0", [l1]), 1);
const aud = await um(db, "select * from audit_log where entidade_id=$1", [r1.transacao_id]);
assert.equal(aud.usuario_email, "agente-despesas");
assert.equal(aud.tipo_acao, "criar");
assert.deepEqual(aud.dados_novos, { lote_id: l1, valor: 150, faltando: [] });
console.log("lancar: em aberto, sem conta, sem extrato, saldo igual: OK");

// repetir (lote, indice): a mesma despesa, sem segunda linha
const txAntes = await contar("transacao_financeira");
const r1b = await lancar(E1, l1, 0, despesa(), [
  { ref: ref1, nome: "boleto.pdf", tipo: "documento" },
]);
assert.deepEqual(r1b, {
  transacao_id: r1.transacao_id,
  criada: false,
  chave_nfe_descartada: false,
});
assert.equal(await contar("transacao_financeira"), txAntes);
assert.equal(await contar("transacao_anexo where transacao_id=$1", [r1.transacao_id]), 1);

// chave_nfe repetida: grava sem a chave e devolve o aviso; a retomada devolve o mesmo aviso
const CHAVE = "1".repeat(44);
const r2 = await lancar(E1, l1, 1, despesa({ chave_nfe: CHAVE, valor: 90 }));
assert.equal(r2.chave_nfe_descartada, false);
const r3 = await lancar(E1, l1, 2, despesa({ chave_nfe: CHAVE, valor: 91 }));
assert.equal(r3.criada, true);
assert.equal(r3.chave_nfe_descartada, true);
assert.equal((await tx(r3.transacao_id)).chave_nfe, null);
const r3b = await lancar(E1, l1, 2, despesa({ chave_nfe: CHAVE, valor: 91 }));
assert.deepEqual(r3b, { transacao_id: r3.transacao_id, criada: false, chave_nfe_descartada: true });
const r2b = await lancar(E1, l1, 1, despesa({ chave_nfe: CHAVE, valor: 90 }));
assert.equal(r2b.chave_nfe_descartada, false);
console.log("lancar: idempotente e chave_nfe repetida descartada: OK");

// recusas: nenhuma deixa despesa
const antes = await contar("transacao_financeira");
const cfgEnsaio = await canal(E1, "ensaio");
const lEnsaioCfg = await lote(E1, cfgEnsaio, "real");
await falha(lancar(E1, lEnsaioCfg, 0), /agente_despesas:modo/);
const lEnsaio = await lote(E1, cfgReal, "ensaio");
await falha(lancar(E1, lEnsaio, 0), /agente_despesas:modo/);
await falha(lancar(E2, l1, 3), /agente_despesas:modo/); // lote de outra empresa
const cfgRevogado = await canal(E1, "real");
const lRev = await lote(E1, cfgRevogado, "real");
await db.query("update agente_despesas_config set revogado_em=now() where id=$1", [cfgRevogado]);
await falha(lancar(E1, lRev, 0), /agente_despesas:modo/);
const lConcluido = await lote(E1, cfgReal, "real");
await db.query(
  "update agente_despesas_lote set situacao='concluido', resultado='lancada' where id=$1",
  [lConcluido]
);
await falha(lancar(E1, lConcluido, 0), /agente_despesas:modo/);

const l2 = await lote(E1, cfgReal, "real");
const projE2 = (
  await um(db, "insert into projeto(empresa_id,nome) values ($1,'Obra B') returning id", [E2])
).id;
const fornE2 = (
  await um(db, "insert into fornecedor(empresa_id,nome_razao) values ($1,'Forn B') returning id", [
    E2,
  ])
).id;
const projMorto = (
  await um(
    db,
    "insert into projeto(empresa_id,nome,deleted_at) values ($1,'Obra apagada',now()) returning id",
    [E1]
  )
).id;
await falha(
  lancar(E1, l2, 0, despesa({ projeto_id: projE2 })),
  /agente_despesas:referencia:projeto_id/
);
await falha(
  lancar(E1, l2, 0, despesa({ projeto_id: projMorto })),
  /agente_despesas:referencia:projeto_id/
);
await falha(
  lancar(E1, l2, 0, despesa({ fornecedor_id: fornE2 })),
  /agente_despesas:referencia:fornecedor_id/
);
await falha(lancar(E1, l2, 0, { ...despesa(), conta_id: null }), /agente_despesas:campo:conta_id/);
await falha(lancar(E1, l2, 0, { ...despesa(), status: "pago" }), /agente_despesas:campo:status/);
await falha(
  lancar(E1, l2, 0, despesa(), [{ ref: refReal(E1), nome: "a.pdf", tipo: "documento", item: 1 }]),
  /agente_despesas:campo:item/
);
await falha(
  lancar(E1, l2, 0, despesa(), [], { ...marcas(), extra: 1 }),
  /agente_despesas:campo:extra/
);
await falha(
  lancar(E1, l2, 0, despesa(), [{ ref: refReal(E1), nome: "nf.pdf", tipo: "nota_fiscal" }]),
  /agente_despesas:campo:tipo/
);
const seis = Array.from({ length: 6 }, () => ({
  ref: refReal(E1),
  nome: "a.pdf",
  tipo: "documento",
}));
await falha(lancar(E1, l2, 0, despesa(), seis), /agente_despesas:campo:p_anexos/);
await falha(
  lancar(E1, l2, 0, despesa(), [{ ref: refReal(E2), nome: "a.pdf", tipo: "documento" }]),
  /agente_despesas:referencia:ref/
);
await falha(
  lancar(E1, l2, 0, despesa(), [
    {
      ref: `comprovantes/${E1}/agente-despesas/ensaio/2026/11/${uuid()}.pdf`,
      nome: "a.pdf",
      tipo: "documento",
    },
  ]),
  /agente_despesas:referencia:ref/
);
await falha(
  lancar(
    E1,
    l2,
    0,
    despesa({ data_vencimento: "2026-12-04" }),
    [],
    marcas({ vencimento_padrao: "2026-12-05" })
  ),
  /agente_despesas:campo:vencimento_padrao/
);
await falha(lancar(E1, l2, 0, despesa({ valor: "150" })), /agente_despesas:campo:valor/);
await falha(lancar(E1, l2, 0, despesa({ data: "2026-02-30" })), /agente_despesas:campo:data/);
await falha(
  lancar(E1, l2, 0, despesa({ forma_pagamento: "cheque" })),
  /agente_despesas:campo:forma_pagamento/
);
await falha(lancar(E1, l2, 5), /agente_despesas:campo:p_indice/);
await comoUsuario(db, { sub: uuid(), app_metadata: { empresa_id: E1 } });
await falha(lancar(E1, l2, 0), /agente_despesas:acesso/);
await comoUsuario(db, null);
assert.equal(await contar("transacao_financeira"), antes);
console.log(
  "lancar: recusas (modo, referência, chaves, anexos, ref, vencimento padrão, acesso): OK"
);

// ---------- agente_despesas_anexar ----------
const receita = await novaTx(E1, { tipo: "Receita" });
const apagada = await novaTx(E1, { deleted_at: "2026-11-21T00:00:00Z" });
const deOutra = await novaTx(E2);
const alvo = await novaTx(E1);
const lDoc = await lote(E1, cfgReal, "real");
const d1 = await documento(E1, lDoc, 1);
const anexar = async (e, d, t, por = "agente") =>
  (await um(db, "select agente_despesas_anexar($1,$2,$3,$4) as r", [e, d, t, por])).r;
await falha(anexar(E1, d1, receita), /agente_despesas:despesa_invalida/);
await falha(anexar(E1, d1, apagada), /agente_despesas:despesa_invalida/);
await falha(anexar(E1, d1, deOutra), /agente_despesas:despesa_invalida/);
await falha(anexar(E2, d1, deOutra), /agente_despesas:documento_nao_encontrado/);
await falha(anexar(E1, d1, alvo, "pessoa"), /agente_despesas:campo:p_por/);
const a1 = await anexar(E1, d1, alvo, "ponte");
assert.equal(a1.ja_estava, false);
const a1b = await anexar(E1, d1, alvo, "ponte");
assert.deepEqual(a1b, { anexo_id: a1.anexo_id, ja_estava: true });
assert.equal(await contar("transacao_anexo where transacao_id=$1", [alvo]), 1);
assert.equal(
  (await um(db, "select tipo from transacao_anexo where id=$1", [a1.anexo_id])).tipo,
  "nota_fiscal"
);
const doc1 = await um(db, "select * from agente_despesas_documento where id=$1", [d1]);
assert.equal(doc1.situacao, "anexado");
assert.equal(doc1.resolvido_por, "ponte");
assert.equal(
  (await um(db, "select usuario_email from audit_log where entidade_id=$1", [a1.anexo_id]))
    .usuario_email,
  "agente-despesas (ponte)"
);
await falha(anexar(E1, d1, await novaTx(E1)), /agente_despesas:documento_ja_resolvido/);
const dRefEnsaio = await documento(E1, lDoc, 2, {
  ref: `comprovantes/${E1}/agente-despesas/ensaio/2026/11/${uuid()}.pdf`,
});
await falha(anexar(E1, dRefEnsaio, alvo), /agente_despesas:referencia:arquivo_ref/);
const lDocEnsaio = await lote(E1, cfgEnsaio, "real");
const dEnsaio = await documento(E1, lDocEnsaio, 1);
await falha(anexar(E1, dEnsaio, alvo), /agente_despesas:modo/);
console.log("anexar: recusas, idempotência e auditoria: OK");

// ---------- agente_despesas_descartar ----------
const descartar = async (e, d, m = "não é despesa da empresa") =>
  (await um(db, "select agente_despesas_descartar($1,$2,$3) as r", [e, d, m])).r;
const d3 = await documento(E1, lDoc, 3, { tipo: "recibo" });
const audAntes = await contar("audit_log");
assert.deepEqual(await descartar(E1, d3), { documento_id: d3, ja_estava: false });
const doc3 = await um(db, "select * from agente_despesas_documento where id=$1", [d3]);
assert.equal(doc3.situacao, "descartado");
assert.equal(doc3.resolvido_por, "ponte");
assert.equal(await contar("audit_log"), audAntes + 1);
const audD = await um(db, "select * from audit_log where entidade_id=$1", [d3]);
assert.deepEqual(audD.dados_novos, { documento_id: d3 });
assert.deepEqual(await descartar(E1, d3), { documento_id: d3, ja_estava: true });
await falha(descartar(E1, d1), /agente_despesas:documento_ja_resolvido/);
await falha(
  descartar(E2, await documento(E1, lDoc, 4)),
  /agente_despesas:documento_nao_encontrado/
);
await falha(descartar(E1, d3, "x"), /agente_despesas:campo:p_motivo/);
console.log("descartar: documento e auditoria juntos, ja_estava, recusas: OK");

// ---------- critérios da §5.5 ----------
const temComp = async (id) =>
  (
    await um(
      db,
      "select agente_despesas_tem_comprovante(t) as ok from transacao_financeira t where id=$1",
      [id]
    )
  ).ok;
const temNota = async (id) =>
  (
    await um(
      db,
      "select agente_despesas_tem_nota_ou_recibo(t) as ok from transacao_financeira t where id=$1",
      [id]
    )
  ).ok;
const anexo = (e, t, url, tipo, criado = null) =>
  db.query(
    "insert into transacao_anexo(empresa_id,transacao_id,nome,url,tipo,created_at) values ($1,$2,'arq',$3,$4,coalesce($5::timestamptz,now()))",
    [e, t, url, tipo, criado]
  );
await db.exec(
  "alter table public.transacao_anexo drop constraint if exists transacao_anexo_tipo_check"
);

const c0 = await novaTx(E1, { status: "pago", data_pagamento: "2026-11-10" });
assert.equal(await temComp(c0), false);
const c1 = await novaTx(E1, { status: "pago", data_pagamento: "2026-11-10" });
await anexo(E1, c1, "comprovantes/x/antigo.pdf", " Comprovante ", "2026-01-01T00:00:00Z");
assert.equal(await temComp(c1), true, "regra 1: tipo comprovante");
const c2 = await novaTx(E1, { status: "pago", data_pagamento: "2026-11-10" });
await anexo(E1, c2, "comprovantes/x/pagamento.jpg", "image/jpeg", "2026-11-10T12:00:00Z");
assert.equal(await temComp(c2), true, "regra 2: anexo no dia do pagamento");
const c3 = await novaTx(E1, { status: "pago", data_pagamento: "2026-11-10" });
await anexo(E1, c3, "comprovantes/x/antes.jpg", "image/jpeg", "2026-11-10T02:00:00Z"); // 23h do dia 9 em Brasília
await anexo(
  E1,
  c3,
  `comprovantes/${E1}/agente-despesas/real/2026/11/${uuid()}.pdf`,
  "documento",
  "2026-11-11T12:00:00Z"
);
assert.equal(await temComp(c3), false, "anexo antes do pagamento e anexo do agente não contam");
const parcText = (ps) => JSON.stringify(JSON.stringify(ps)); // parcelas gravado como texto (legado)
const c4 = await novaTx(E1, {
  parcelado: true,
  parcelas: parcText([
    { numero: 1, valor: "50", status: "Pago", comprovante_url: "comprovantes/x/p1.pdf" },
    { numero: 2, valor: "50", status: "em_aberto" },
  ]),
});
assert.equal(await temComp(c4), true, "regra 3: toda parcela paga com comprovante (texto)");
const c5 = await novaTx(E1, {
  parcelado: true,
  parcelas: parcText([
    { numero: 1, valor: "50", status: "pago", comprovante_url: "comprovantes/x/p1.pdf" },
    { numero: 2, valor: "50", status: "realizado", comprovante_url: " " },
  ]),
});
assert.equal(await temComp(c5), false, "regra 3: uma parcela paga sem comprovante");

const n0 = await novaTx(E1);
assert.equal(await temNota(n0), false);
assert.equal(await temNota(await novaTx(E1, { chave_nfe: "2".repeat(44) })), true, "chave_nfe");
assert.equal(
  await temNota(await novaTx(E1, { numero_documento: "NF 123" })),
  true,
  "numero_documento"
);
for (const [url, tipo] of [
  ["comprovantes/x/nf.pdf", "Nota_Fiscal"],
  ["comprovantes/x/r.pdf", "recibo"],
  ["comprovantes/x/n.bin", "text/xml"],
  ["nfe-xml/x/n.xml", null],
  ["nfe-pdf/x/n.pdf", null],
  ["comprovantes/x/NOTA.XML", "documento"],
]) {
  const t = await novaTx(E1);
  await anexo(E1, t, url, tipo);
  assert.equal(await temNota(t), true, `anexo ${url} ${tipo}`);
}
const nMorto = await novaTx(E1);
await db.query(
  "insert into transacao_anexo(empresa_id,transacao_id,nome,url,tipo,deleted_at) values ($1,$2,'n','comprovantes/x/nf.pdf','nota_fiscal',now())",
  [E1, nMorto]
);
assert.equal(await temNota(nMorto), false, "anexo apagado não conta");
const nNfe = await novaTx(E1);
await db.query("insert into nota_fiscal_eletronica(empresa_id,transacao_id) values ($1,$2)", [
  E1,
  nNfe,
]);
assert.equal(await temNota(nNfe), true, "NF-e importada");
const nNfeMorta = await novaTx(E1);
await db.query(
  "insert into nota_fiscal_eletronica(empresa_id,transacao_id,deleted_at) values ($1,$2,now())",
  [E1, nNfeMorta]
);
assert.equal(await temNota(nNfeMorta), false);
const recibo = (t, status) =>
  db.query(
    "insert into recibo_pagamento(empresa_id,transacao_id,codigo,hash_sha256,dados,status) values ($1,$2,$3,'h','{}',$4)",
    [E1, t, hex(), status]
  );
const nRec = await novaTx(E1);
await recibo(nRec, "confirmada");
assert.equal(await temNota(nRec), true, "recibo confirmado");
const nRecPend = await novaTx(E1);
await recibo(nRecPend, "pendente");
assert.equal(await temNota(nRecPend), false, "recibo pendente não conta");
assert.equal(await temNota(alvo), true, "documento do agente anexado");
console.log("tem_comprovante e tem_nota_ou_recibo, regra a regra: OK");

// ---------- agente_despesas_candidatas_nota ----------
const HOJE = "2026-12-07";
const DOC = "12345678000190";
const fornDoc = (
  await um(
    db,
    "insert into fornecedor(empresa_id,nome_razao,cnpj) values ($1,'Emitente Teste','12.345.678/0001-90') returning id",
    [E2]
  )
).id;
for (let i = 0; i < 21; i++) {
  await novaTx(E2, {
    valor: 300.05,
    data: `2026-12-0${(i % 6) + 1}`,
    descricao: `mesmo valor ${i}`,
  });
}
const exataVelha = await novaTx(E2, {
  valor: 300,
  data: "2026-10-01",
  fornecedor_id: fornDoc,
  descricao: "exata velha",
});
const exataNova = await novaTx(E2, {
  valor: 299.95,
  data: "2026-11-01",
  fornecedor_id: fornDoc,
  descricao: "exata nova",
});
await novaTx(E2, {
  valor: 300,
  data: "2026-11-02",
  fornecedor_id: fornDoc,
  numero_documento: "NF 9",
  descricao: "já tem nota",
});
await novaTx(E2, {
  valor: 300,
  data: "2026-08-01",
  fornecedor_id: fornDoc,
  descricao: "fora dos 90 dias",
});
await novaTx(E2, { valor: 300, data: "2026-11-01", descricao: "mesmo valor fora dos 30 dias" });
await novaTx(E2, { valor: 300, data: "2026-12-01", status: " Cancelado", descricao: "cancelada" });
const cand = async (d, v, excl = null, e = E2) =>
  (
    await um(db, "select agente_despesas_candidatas_nota($1,$2,$3,$4,$5) as r", [
      e,
      d,
      v,
      HOJE,
      excl,
    ])
  ).r;
const k1 = await cand(DOC, 300);
assert.equal(k1.exatas_total, 2);
assert.equal(k1.candidatas.length, 20);
assert.deepEqual(
  new Set(k1.candidatas.slice(0, 2).map((c) => c.transacao_id)),
  new Set([exataNova, exataVelha])
);
assert.equal(k1.candidatas[0].mesmo_documento, true);
assert.equal(k1.candidatas[2].mesmo_documento, true, "depois das exatas, o mesmo documento");
assert.equal(k1.candidatas[2].tem_nota, true);
assert.ok(!k1.candidatas.some((c) => /fora|cancelada/.test(c.descricao)));
// p_lote_excluido: a despesa lançada pelo próprio lote não entra nem conta
const cfgE2 = await canal(E2, "real");
const lE2 = await lote(E2, cfgE2, "real");
const rE2 = await lancar(
  E2,
  lE2,
  0,
  despesa({ valor: 777, data: "2026-12-05" }),
  [],
  marcas({ documento_favorecido: DOC })
);
const k2 = await cand(DOC, 777);
assert.ok(k2.candidatas.some((c) => c.transacao_id === rE2.transacao_id));
assert.equal(
  k2.exatas_total,
  1,
  "documento_favorecido do lançamento conta como mesmo documento (T22)"
);
const k3 = await cand(DOC, 777, lE2);
assert.ok(!k3.candidatas.some((c) => c.transacao_id === rE2.transacao_id));
assert.equal(k3.exatas_total, 0);
console.log("candidatas_nota: exatas primeiro, total sem corte, lote excluído: OK");

// ---------- agente_despesas_buscar ----------
for (const d of ["Cimento 50% off", "Cimento_X", "Cim\\ento", "CimentoAB", "Cimento 50 sacos"]) {
  await novaTx(E3, { descricao: d, data: "2026-12-01", valor: 10 });
}
const buscar = async (t, v = null) =>
  (await um(db, "select agente_despesas_buscar($1,$2,$3,$4) as r", [E3, t, v, HOJE])).r;
assert.deepEqual(
  (await buscar("%")).map((x) => x.descricao),
  ["Cimento 50% off"]
);
assert.deepEqual(
  (await buscar("_")).map((x) => x.descricao),
  ["Cimento_X"]
);
assert.deepEqual(
  (await buscar("\\")).map((x) => x.descricao),
  ["Cim\\ento"]
);
assert.equal((await buscar("cimento")).length, 4); // "Cim\ento" não casa
assert.equal((await buscar(null, 10)).length, 5);
assert.equal(
  (await buscar("cimento")).every((x) => x.mesmo_documento === null && x.mesmo_valor === null),
  true
);
await falha(buscar(null, null), /agente_despesas:campo:p_texto/);
await falha(buscar("  ", null), /agente_despesas:campo:p_texto/);
await db.query("update transacao_financeira set deleted_at=now() where empresa_id=$1", [E3]);
console.log("buscar: %, _ e \\ não alargam; dois nulos recusados: OK");

// ---------- agente_despesas_pendencias ----------
const CORTE = "2026-06-01";
const P = (
  await um(db, "insert into projeto(empresa_id,nome) values ($1,'Obra Exemplo') returning id", [E3])
).id;
const v1 = await novaTx(E3, {
  data: "2026-11-20",
  data_vencimento: "2026-12-01",
  valor: 150,
  projeto_id: P,
  projeto_nome: "nome velho",
});
const v2 = await novaTx(E3, {
  data: "2026-11-21",
  data_vencimento: "2026-11-30",
  status: " Atrasado",
  valor: 200,
  projeto_id: P,
  numero_documento: "NF-1",
});
await novaTx(E3, { data: "2026-01-10", data_vencimento: "2026-02-10", valor: 10 }); // antes do corte
const vDepois = await novaTx(E3, { data: "2026-01-10", data_vencimento: "2026-07-01", valor: 30 });
const parc = await novaTx(E3, {
  data: "2026-10-01",
  data_vencimento: "2026-10-01",
  valor: 301.5,
  projeto_id: P,
  parcelado: true,
  parcelas: parcText([
    {
      numero: 1,
      valor: "100,50",
      data_vencimento: "2026-11-01",
      status: "pago",
      comprovante_url: "",
    },
    { numero: 2, valor: "100,50", data_vencimento: "2026-12-01", status: "em_aberto" },
    { numero: 3, valor: "100,50", data_vencimento: "2027-01-01", status: "em_aberto" },
  ]),
});
const paga = await novaTx(E3, {
  data: "2026-11-10",
  data_vencimento: "2026-11-15",
  status: "Realizado",
  data_pagamento: "2026-11-15",
  valor: 80,
  numero_documento: "REC-9",
});
const pagaOk = await novaTx(E3, {
  data: "2026-11-10",
  status: "pago",
  data_pagamento: "2026-11-15",
  valor: 70,
  numero_documento: "REC-10",
});
await anexo(E3, pagaOk, "comprovantes/x/c.pdf", "comprovante");
await novaTx(E3, {
  data: "2026-11-01",
  data_vencimento: "2026-12-20",
  valor: 5,
  referencia_tipo: "medicao_obra_imposto",
});
await novaTx(E3, {
  data: "2026-11-01",
  data_vencimento: "2026-11-02",
  status: "Cancelado",
  valor: 999,
});
const cfgE3 = await canal(E3, "real");
const lE3 = await lote(E3, cfgE3, "real");
const rAg = await lancar(
  E3,
  lE3,
  0,
  despesa({
    valor: 0,
    data: "2026-11-25",
    data_vencimento: "2026-12-02",
    descricao: "A COMPLETAR · Areia",
  }),
  [],
  marcas({
    vencimento_padrao: "2026-12-02",
    faltando: ["valor", "vencimento", "projeto", "fornecedor"],
  })
);
await documento(E3, lE3, 1, { tipo: "recibo", data_emissao: "2026-12-02", valor: 300 });
await documento(E3, lE3, 2, { data_emissao: "2026-01-05", created_at: "2026-01-05T12:00:00Z" }); // antes do corte
const pend = async (limite = 50) =>
  (await um(db, "select agente_despesas_pendencias($1,$2,$3,$4) as r", [E3, HOJE, limite, CORTE]))
    .r;

const p1 = await pend();
const ids = (lista) => new Set(p1[lista].itens.map((i) => i.transacao_id));
assert.equal(p1.vencidas.total, 4);
assert.deepEqual(ids("vencidas"), new Set([v1, v2, vDepois, parc]));
assert.equal(p1.vencidas.itens[0].transacao_id, vDepois, "vencidas por vencimento");
assert.equal(p1.vencidas.itens[1].transacao_id, v2);
const itemParc = p1.vencidas.itens.find((i) => i.transacao_id === parc);
assert.deepEqual(itemParc.parcela, { numero: 2, valor: 100.5, data_vencimento: "2026-12-01" });
assert.equal(p1.valor_vencido, 480.5);
assert.deepEqual(ids("pagas_sem_comprovante"), new Set([parc, paga]));
assert.deepEqual(ids("sem_nota_ou_recibo"), new Set([v1, vDepois, parc, rAg.transacao_id]));
assert.equal(p1.agente_com_falta.total, 1);
assert.deepEqual(p1.agente_com_falta.itens[0].faltando, [
  "valor",
  "vencimento",
  "projeto",
  "fornecedor",
  "marca_a_completar",
]);
assert.equal(p1.documentos_sem_despesa.total, 1);
assert.equal(p1.documentos_sem_despesa.itens[0].tipo, "recibo");
assert.equal(p1.documentos_sem_despesa.itens[0].candidatas, 0);
assert.equal(p1.por_projeto[0].projeto_id, P);
assert.deepEqual(p1.por_projeto[0], {
  projeto_id: P,
  projeto_nome: "Obra Exemplo",
  vencidas: 3,
  valor_vencido: 450.5,
  pagas_sem_comprovante: 1,
  sem_nota_ou_recibo: 2,
  agente_com_falta: 0,
});
assert.deepEqual(p1.por_projeto[1], {
  projeto_id: null,
  projeto_nome: "Sem projeto",
  vencidas: 1,
  valor_vencido: 30,
  pagas_sem_comprovante: 1,
  sem_nota_ou_recibo: 2,
  agente_com_falta: 1,
});
// corte de itens não muda total, por_projeto nem valor_vencido
const p2 = await pend(1);
assert.equal(p2.vencidas.itens.length, 1);
assert.equal(p2.vencidas.total, 4);
assert.equal(p2.valor_vencido, 480.5);
assert.deepEqual(p2.por_projeto, p1.por_projeto);
// alguém muda o vencimento: volta a vencidas e sai o "vencimento" da falta
await db.query("update transacao_financeira set data_vencimento='2026-12-03' where id=$1", [
  rAg.transacao_id,
]);
const p3 = await pend();
assert.equal(p3.vencidas.total, 5);
assert.ok(p3.vencidas.itens.some((i) => i.transacao_id === rAg.transacao_id));
assert.deepEqual(p3.agente_com_falta.itens[0].faltando, [
  "valor",
  "projeto",
  "fornecedor",
  "marca_a_completar",
]);
await falha(
  um(db, "select agente_despesas_pendencias($1,$2,0,$3)", [E3, HOJE, CORTE]),
  /agente_despesas:campo:p_limite/
);
await falha(
  um(db, "select agente_despesas_pendencias($1,$2,10,null)", [E3, HOJE]),
  /agente_despesas:campo:p_corte/
);
console.log(
  "pendencias: cinco listas, corte, vencimento padrão, por_projeto e valor_vencido sobre o total: OK"
);

// ---------- agente_despesas_retencao ----------
const ensaioVelho = await lote(E1, cfgReal, "ensaio", { created_at: "2026-01-01T00:00:00Z" });
await db.query(
  "insert into agente_despesas_item(empresa_id,lote_id,indice,tipo,estado,leitura) values ($1,$2,0,'texto','lido','{\"x\":1}')",
  [E1, ensaioVelho]
);
const ensaioNovo = await lote(E1, cfgReal, "ensaio");
const realVelho = await lote(E1, cfgReal, "real", { created_at: "2026-01-01T00:00:00Z" });
await db.query('update agente_despesas_lote set resposta=\'{"texto":"ok"}\' where id=$1', [
  realVelho,
]);
await db.query(
  "insert into agente_despesas_item(empresa_id,lote_id,indice,tipo,estado,leitura) values ($1,$2,0,'texto','lido','{\"valor\":1}')",
  [E1, realVelho]
);
const rVelho = await lancar(
  E1,
  realVelho,
  0,
  despesa({ valor: 55 }),
  [],
  marcas({
    documento_favorecido: DOC,
    linha_digitavel: "1".repeat(47),
    copia_e_cola_sha256: hex(),
    faltando: ["projeto"],
    vencimento_padrao: "2026-11-27",
  })
);
await db.query(
  "update agente_despesas_lancamento set created_at='2026-01-01T00:00:00Z' where transacao_id=$1",
  [rVelho.transacao_id]
);
const txVelhaAntes = JSON.stringify(await tx(rVelho.transacao_id));
const n = (await um(db, "select agente_despesas_retencao() as n")).n;
assert.ok(n >= 3);
assert.equal(await contar("agente_despesas_lote where id=$1", [ensaioVelho]), 0);
assert.equal(await contar("agente_despesas_item where lote_id=$1", [ensaioVelho]), 0);
assert.equal(await contar("agente_despesas_lote where id=$1", [ensaioNovo]), 1);
const lv = await um(db, "select * from agente_despesas_lote where id=$1", [realVelho]);
assert.equal(lv.texto_original, null);
assert.equal(lv.remetente_nome, null);
assert.equal(lv.resposta, null);
assert.ok(lv.texto_expurgado_em);
assert.equal(
  (await um(db, "select leitura from agente_despesas_item where lote_id=$1", [realVelho])).leitura,
  null
);
const lan = await um(db, "select * from agente_despesas_lancamento where transacao_id=$1", [
  rVelho.transacao_id,
]);
assert.equal(lan.documento_favorecido, null);
assert.equal(lan.linha_digitavel, null);
assert.equal(lan.copia_e_cola_sha256, null);
assert.deepEqual(lan.chaves_pix, []);
assert.deepEqual(lan.arquivos_sha256, []);
assert.deepEqual(lan.faltando, ["projeto"]);
assert.ok(lan.vencimento_padrao);
assert.ok(lan.marcas_expurgadas_em);
assert.equal(JSON.stringify(await tx(rVelho.transacao_id)), txVelhaAntes, "a despesa não muda");
assert.equal(
  (await um(db, "select texto_original from agente_despesas_lote where id=$1", [l1]))
    .texto_original,
  "pix 150 areia"
);
assert.equal(
  (await um(db, "select agente_despesas_retencao() as n")).n,
  0,
  "segunda rodada não tem o que fazer"
);
console.log(
  "retencao: ensaio velho apagado, texto real limpo, faltando e vencimento_padrao mantidos: OK"
);

// ---------- volta atrás (§5.13) e reaplicação ----------
const ferramentas = fileURLToPathSeguro("../../../tools/");
const totalTx = await contar("transacao_financeira");
// a volta atrás só vale antes de lote real: aqui, para provar o SQL, apaga as linhas do teste antes
await db.exec(
  "delete from agente_despesas_documento; delete from agente_despesas_lancamento; delete from agente_despesas_item; delete from agente_despesas_lote; delete from agente_despesas_config;"
);
await aplicarOk(db, "desfazer-agente-despesas.sql", ferramentas);
assert.equal((await um(db, "select to_regclass('public.agente_despesas_lote') as t")).t, null);
assert.equal(await contar("cron.job where jobname='agente_despesas_retencao'"), 0);
assert.equal(await contar("pg_indexes where indexname='transacao_anexo_agente_despesas_uniq'"), 0);
assert.equal(await contar("transacao_financeira"), totalTx, "o desfazer não toca em despesa");
await aplicarOk(db, "desfazer-agente-despesas.sql", ferramentas); // reaplicável
await aplicarOk(db, "0185_agente_despesas.sql");
console.log("desfazer e reaplicar: OK");
console.log("0185 OK");

function fileURLToPathSeguro(rel) {
  return decodeURIComponent(new URL(rel, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
}
