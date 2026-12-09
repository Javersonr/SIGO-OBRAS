// t0186 — Agente de Despesas (WhatsApp): o favorecido fora do cadastro vira fornecedor, na mesma transação da
// despesa (migração 0186), no PGlite. Só dados inventados (CPF/CNPJ gerados aqui, com DV válido).
//   cd supabase/tests/financeiro && npm i --no-save @electric-sql/pglite && node t0186.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { novoBanco, um, todos, falha, aplicar, MIG } from "./harness.mjs";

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

// CPF/CNPJ inventados com DV válido (o mesmo cálculo de teste-ajudantes.ts)
function dvCpf(base) {
  let soma = 0;
  for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (base.length + 1 - i);
  const r = (soma * 10) % 11;
  return r === 10 ? 0 : r;
}
const gerarCpf = (b9) => {
  const d1 = dvCpf(b9);
  return b9 + d1 + dvCpf(b9 + d1);
};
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
const comMascara = (c) =>
  `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;

const E1 = "00000000-0000-0000-0000-0000000000e1",
  E2 = "00000000-0000-0000-0000-0000000000e2";
const CNPJ_EMPRESA = gerarCnpj("999888770001");
const CNPJ_LOJA = gerarCnpj("445556660001");
const CNPJ_OUTRA = gerarCnpj("121212120001");
const CNPJ_DUAS = gerarCnpj("343434340001");
const CNPJ_APAGADA = gerarCnpj("565656560001");
const CPF_PESSOA = gerarCpf("246813579");
const hex = () => crypto.randomBytes(32).toString("hex");

// O que a 0185/0186 leem e o harness não tem: as colunas reais do fornecedor (0003, 0104) e o CNPJ da empresa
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
`;

async function aplicarOk(db, arquivo) {
  const r = await db.exec(fs.readFileSync(path.join(MIG, arquivo), "utf8"));
  assert.equal(r.at(-1).rows[0].res, "ok", `${arquivo} termina em ok`);
}

const db = await novoBanco();
await db.exec(EXTRAS);
await db.query("insert into empresa(id,nome,cnpj) values ($1,'A',$3),($2,'B',null)", [
  E1,
  E2,
  comMascara(CNPJ_EMPRESA),
]);
await aplicar(db, "0155_extrato_derivado_da_transacao.sql");
await aplicarOk(db, "0185_agente_despesas.sql");
await aplicarOk(db, "0186_agente_despesas_fornecedor.sql");
await aplicarOk(db, "0186_agente_despesas_fornecedor.sql"); // aplicada duas vezes
console.log("0186 aplica e reaplica: OK");

// ---------- permissões ----------
const pode = async (papel, fn) =>
  (await um(db, "select has_function_privilege($1, $2, 'execute') as ok", [papel, `public.${fn}`]))
    .ok;
const AJUDANTE = "agente_despesas_fornecedor_do_pedido(uuid,jsonb,uuid,integer)";
const LANCAR = "agente_despesas_lancar(uuid,uuid,integer,jsonb,jsonb,jsonb)";
for (const papel of ["anon", "authenticated", "service_role"])
  assert.equal(await pode(papel, AJUDANTE), false, `${papel} sem EXECUTE no ajudante`);
assert.equal(await pode("service_role", LANCAR), true);
for (const papel of ["anon", "authenticated"]) assert.equal(await pode(papel, LANCAR), false);
assert.equal(
  (await um(db, "select count(*)::int as n from pg_proc where proname = 'agente_despesas_lancar'"))
    .n,
  1,
  "uma só agente_despesas_lancar (mesma assinatura)"
);
console.log("permissões: OK");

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
async function lote(e, cfg, modo = "real") {
  return (
    await um(
      db,
      `insert into agente_despesas_lote(empresa_id, config_id, chave, modo, grupo_hash, remetente_hash, remetente_nome,
         primeira_mensagem_em, ultima_mensagem_em, texto_original)
       values ($1,$2,$3,$4,$5,$6,'Remetente Teste', now(), now(), 'pedido de teste') returning id`,
      [e, cfg, hex(), modo, hex(), hex()]
    )
  ).id;
}
const novo = (o = {}) => ({
  documento: CNPJ_LOJA,
  nome: "MATERIAIS EXEMPLO LTDA",
  endereco: "Rua Exemplo, 100 - Cidade Exemplo",
  dados_bancarios: `PIX (CNPJ): ${CNPJ_LOJA}`,
  observacoes:
    "Cadastrado pelo agente de Despesas (WhatsApp) em 26/11/2026, a partir do orçamento nº 900 enviado no grupo.",
  ...o,
});
const despesa = (o = {}) => ({
  valor: 735,
  data: "2026-11-26",
  data_vencimento: "2026-11-26",
  descricao: "Carrinho de areia fina e entrega · Orçamento nº 900 · PIX",
  projeto_id: null,
  projeto_nome: null,
  fornecedor_id: null,
  fornecedor_nome: "Materiais Exemplo de Construção Ltda",
  forma_pagamento: "pix",
  numero_documento: null,
  chave_nfe: null,
  observacoes: "Lançada pelo agente de Despesas (WhatsApp).",
  ...o,
});
const marcas = (o = {}) => ({
  documento_favorecido: CNPJ_LOJA,
  chaves_pix: [CNPJ_LOJA],
  linha_digitavel: null,
  copia_e_cola_sha256: null,
  arquivos_sha256: [hex()],
  valor_lido: 735,
  faltando: ["fornecedor", "projeto"],
  vencimento_padrao: null,
  ...o,
});
async function lancar(e, l, i, d = despesa(), m = marcas()) {
  return (
    await um(db, "select agente_despesas_lancar($1,$2,$3,$4::jsonb,'[]'::jsonb,$5::jsonb) as r", [
      e,
      l,
      i,
      JSON.stringify(d),
      JSON.stringify(m),
    ])
  ).r;
}
const contar = async (sql, p = []) => (await um(db, `select count(*)::int as n from ${sql}`, p)).n;
const fornecedores = (e) =>
  todos(db, "select * from fornecedor where empresa_id=$1 order by created_at, id", [e]);

const cfg1 = await canal(E1, "real");
const cfg2 = await canal(E2, "real");

// ---------- sem fornecedor_novo: como a 0185 ----------
{
  const l = await lote(E1, cfg1);
  const r = await lancar(E1, l, 0, despesa(), marcas());
  assert.equal(r.criada, true);
  assert.equal(r.fornecedor_id, null);
  assert.equal(r.fornecedor_criado, false);
  const t = await um(db, "select * from transacao_financeira where id=$1", [r.transacao_id]);
  assert.equal(t.fornecedor_id, null);
  assert.equal(t.status, "em_aberto");
  const lanc = await um(db, "select faltando from agente_despesas_lancamento where lote_id=$1", [
    l,
  ]);
  assert.deepEqual(lanc.faltando, ["fornecedor", "projeto"]);
  assert.equal(await contar("fornecedor"), 0);
  console.log("sem fornecedor_novo, igual à 0185: OK");
}

// ---------- caso típico 2: cadastra (PJ) e liga, na mesma chamada ----------
let fornLoja;
{
  const l = await lote(E1, cfg1);
  const r = await lancar(E1, l, 0, despesa({ fornecedor_novo: novo() }));
  assert.equal(r.criada, true);
  assert.equal(r.fornecedor_criado, true);
  assert.ok(r.fornecedor_id);
  assert.equal(r.fornecedor_nome, "MATERIAIS EXEMPLO LTDA");
  const [f, ...resto] = await fornecedores(E1);
  assert.equal(resto.length, 0);
  fornLoja = f;
  assert.equal(f.id, r.fornecedor_id);
  assert.equal(f.nome_razao, "MATERIAIS EXEMPLO LTDA");
  assert.equal(f.tipo_pessoa, "PJ");
  assert.equal(f.cnpj, CNPJ_LOJA);
  assert.equal(f.endereco, "Rua Exemplo, 100 - Cidade Exemplo");
  assert.equal(f.dados_bancarios, `PIX (CNPJ): ${CNPJ_LOJA}`);
  assert.match(f.observacoes, /^Cadastrado pelo agente de Despesas \(WhatsApp\) em 26\/11\/2026/);
  assert.equal(f.ativo, true);
  assert.equal(f.deleted_at, null);
  const t = await um(db, "select * from transacao_financeira where id=$1", [r.transacao_id]);
  assert.equal(t.fornecedor_id, f.id);
  assert.equal(t.fornecedor_nome, "MATERIAIS EXEMPLO LTDA");
  const lanc = await um(db, "select faltando from agente_despesas_lancamento where lote_id=$1", [
    l,
  ]);
  assert.deepEqual(lanc.faltando, ["projeto"], "o fornecedor sai do faltando");
  const aud = await um(
    db,
    "select * from audit_log where entidade='fornecedor' and entidade_id=$1",
    [f.id]
  );
  assert.equal(aud.tipo_acao, "criar");
  assert.equal(aud.usuario_email, "agente-despesas");
  assert.equal(aud.dados_novos.lote_id, l);
  assert.equal(aud.dados_novos.indice, 0);
  // retomada: a mesma despesa, o mesmo fornecedor, "criado" continua verdadeiro, nada novo
  const r2 = await lancar(E1, l, 0, despesa({ fornecedor_novo: novo() }));
  assert.equal(r2.criada, false);
  assert.equal(r2.transacao_id, r.transacao_id);
  assert.equal(r2.fornecedor_id, f.id);
  assert.equal(r2.fornecedor_criado, true);
  assert.equal(await contar("fornecedor where empresa_id=$1", [E1]), 1);
  console.log("cadastra o fornecedor do pedido e liga à despesa (e retomada): OK");
}

// ---------- outro lote, mesmo documento: só liga, nunca altera ----------
{
  const antes = await um(db, "select to_jsonb(f) as j from fornecedor f where id=$1", [
    fornLoja.id,
  ]);
  const l = await lote(E1, cfg1);
  const r = await lancar(
    E1,
    l,
    0,
    despesa({ fornecedor_novo: novo({ nome: "Outro Nome Qualquer", endereco: "Outra rua" }) })
  );
  assert.equal(r.fornecedor_id, fornLoja.id);
  assert.equal(r.fornecedor_criado, false);
  assert.equal(r.fornecedor_nome, "MATERIAIS EXEMPLO LTDA");
  assert.equal(await contar("fornecedor where empresa_id=$1", [E1]), 1);
  const depois = await um(db, "select to_jsonb(f) as j from fornecedor f where id=$1", [
    fornLoja.id,
  ]);
  assert.deepEqual(depois.j, antes.j, "o fornecedor existente não muda");
  // a outra empresa com o mesmo CNPJ: cadastro dela, separado
  const l2 = await lote(E2, cfg2);
  const r2 = await lancar(E2, l2, 0, despesa({ fornecedor_novo: novo() }));
  assert.equal(r2.fornecedor_criado, true);
  assert.notEqual(r2.fornecedor_id, fornLoja.id);
  assert.equal(await contar("fornecedor where empresa_id=$1", [E2]), 1);
  console.log("mesmo documento: só liga, sem alterar; empresas separadas: OK");
}

// ---------- cadastro com máscara, apagado e duplicado ----------
{
  await db.query(
    "insert into fornecedor(empresa_id,nome_razao,cnpj,dados_bancarios) values ($1,'Outra Loja Cadastrada',$2,null)",
    [E1, comMascara(CNPJ_OUTRA)]
  );
  const l = await lote(E1, cfg1);
  const r = await lancar(E1, l, 0, despesa({ fornecedor_novo: novo({ documento: CNPJ_OUTRA }) }));
  assert.equal(r.fornecedor_criado, false);
  assert.equal(r.fornecedor_nome, "Outra Loja Cadastrada");
  assert.equal(await contar("fornecedor where empresa_id=$1 and cnpj=$2", [E1, CNPJ_OUTRA]), 0);
  // apagado não conta: cadastra de novo
  await db.query(
    "insert into fornecedor(empresa_id,nome_razao,cnpj,deleted_at) values ($1,'Apagada',$2,now())",
    [E1, CNPJ_APAGADA]
  );
  const la = await lote(E1, cfg1);
  const ra = await lancar(
    E1,
    la,
    0,
    despesa({ fornecedor_novo: novo({ documento: CNPJ_APAGADA }) })
  );
  assert.equal(ra.fornecedor_criado, true);
  assert.equal(
    await contar("fornecedor where empresa_id=$1 and cnpj=$2 and deleted_at is null", [
      E1,
      CNPJ_APAGADA,
    ]),
    1
  );
  // dois vivos com o mesmo documento: ambíguo, não liga nem cria; o fornecedor continua faltando
  await db.query(
    "insert into fornecedor(empresa_id,nome_razao,cnpj) values ($1,'Dupla A',$2),($1,'Dupla B',$3)",
    [E1, CNPJ_DUAS, comMascara(CNPJ_DUAS)]
  );
  const ld = await lote(E1, cfg1);
  const rd = await lancar(E1, ld, 0, despesa({ fornecedor_novo: novo({ documento: CNPJ_DUAS }) }));
  assert.equal(rd.fornecedor_id, null);
  assert.equal(rd.fornecedor_criado, false);
  assert.equal(
    await contar("fornecedor where empresa_id=$1 and regexp_replace(cnpj,'[^0-9]','','g')=$2", [
      E1,
      CNPJ_DUAS,
    ]),
    2
  );
  const td = await um(
    db,
    "select fornecedor_id, fornecedor_nome from transacao_financeira where id=$1",
    [rd.transacao_id]
  );
  assert.equal(td.fornecedor_id, null);
  assert.equal(td.fornecedor_nome, "Materiais Exemplo de Construção Ltda");
  const lanc = await um(db, "select faltando from agente_despesas_lancamento where lote_id=$1", [
    ld,
  ]);
  assert.deepEqual(lanc.faltando, ["fornecedor", "projeto"]);
  console.log("cadastro com máscara, apagado e duplicado: OK");
}

// ---------- pessoa física ----------
{
  const l = await lote(E1, cfg1);
  const r = await lancar(
    E1,
    l,
    0,
    despesa({
      fornecedor_novo: novo({
        documento: CPF_PESSOA,
        nome: "Fulano de Tal Exemplo",
        endereco: null,
        dados_bancarios: `PIX (CPF): ${CPF_PESSOA}`,
      }),
    })
  );
  assert.equal(r.fornecedor_criado, true);
  const f = await um(db, "select * from fornecedor where id=$1", [r.fornecedor_id]);
  assert.equal(f.tipo_pessoa, "PF");
  assert.equal(f.cnpj, CPF_PESSOA);
  assert.equal(f.endereco, null);
  console.log("pessoa física (CPF): OK");
}

// ---------- recusas: nada gravado ----------
{
  const total = async () => ({
    f: await contar("fornecedor"),
    t: await contar("transacao_financeira"),
    l: await contar("agente_despesas_lancamento"),
  });
  const antes = await total();
  const recusas = [
    [
      "DV inválido",
      novo({ documento: CNPJ_LOJA.slice(0, 13) + ((Number(CNPJ_LOJA[13]) + 1) % 10) }),
      /fornecedor_novo\.documento/,
    ],
    ["só dígitos", novo({ documento: comMascara(CNPJ_LOJA) }), /fornecedor_novo\.documento/],
    ["todos iguais", novo({ documento: "11111111111" }), /fornecedor_novo\.documento/],
    ["a própria empresa", novo({ documento: CNPJ_EMPRESA }), /fornecedor_novo\.documento/],
    ["sem nome", novo({ nome: " " }), /fornecedor_novo\.nome/],
    ["sem observações", novo({ observacoes: null }), /fornecedor_novo\.observacoes/],
    ["chave a mais", { ...novo(), cnpj: CNPJ_LOJA }, /fornecedor_novo\.cnpj/],
    ["tipo errado", novo({ endereco: 10 }), /fornecedor_novo\.endereco/],
  ];
  for (const [rotulo, fn, re] of recusas) {
    const l = await lote(E1, cfg1);
    await falha(lancar(E1, l, 0, despesa({ fornecedor_novo: fn })), re).catch((e) => {
      throw new Error(`${rotulo}: ${e.message}`);
    });
  }
  const l = await lote(E1, cfg1);
  await falha(lancar(E1, l, 0, despesa({ fornecedor_novo: "texto" })), /campo:fornecedor_novo/);
  await falha(
    lancar(E1, l, 0, despesa({ fornecedor_id: fornLoja.id, fornecedor_novo: novo() })),
    /campo:fornecedor_novo/
  );
  assert.deepEqual(await total(), antes, "nenhuma recusa gravou nada");
  console.log("recusas do fornecedor_novo, sem gravar nada: OK");
}

// ---------- ensaio: nunca cadastra ----------
{
  const cfgE = await canal(E1, "ensaio");
  const lE = await lote(E1, cfgE, "ensaio");
  const antes = await contar("fornecedor");
  await falha(
    lancar(E1, lE, 0, despesa({ fornecedor_novo: novo({ documento: gerarCnpj("787878780001") }) })),
    /agente_despesas:modo/
  );
  assert.equal(await contar("fornecedor"), antes);
  console.log("ensaio não cadastra: OK");
}

// ---------- a despesa que falha depois desfaz o fornecedor (mesma transação) ----------
{
  await db.exec(`
    create or replace function public.t0186_falhar() returns trigger language plpgsql as $$
    begin
      if new.descricao = 'FALHAR AQUI' then raise exception 't0186: falha de propósito'; end if;
      return new;
    end $$;
    create trigger t0186_falhar before insert on public.transacao_financeira
      for each row execute function public.t0186_falhar();
  `);
  const doc = gerarCnpj("909090900001");
  const l = await lote(E1, cfg1);
  await falha(
    lancar(
      E1,
      l,
      0,
      despesa({ descricao: "FALHAR AQUI", fornecedor_novo: novo({ documento: doc }) })
    ),
    /falha de propósito/
  );
  assert.equal(await contar("fornecedor where cnpj=$1", [doc]), 0, "o fornecedor saiu junto");
  assert.equal(
    await contar(
      "audit_log where entidade='fornecedor' and entidade_nome='MATERIAIS EXEMPLO LTDA' and dados_novos->>'lote_id'=$1",
      [l]
    ),
    0
  );
  await db.exec("drop trigger t0186_falhar on public.transacao_financeira;");
  console.log("falha depois do cadastro desfaz o fornecedor: OK");
}

// ---------- a trava por empresa + documento ----------
{
  // o ajudante pega a trava de (empresa, documento) antes de procurar: dentro da transação ela fica com ele
  const doc = gerarCnpj("232323230001");
  const l = await lote(E1, cfg1);
  await db.exec("begin");
  await lancar(E1, l, 0, despesa({ fornecedor_novo: novo({ documento: doc }) }));
  const travas = await um(
    db,
    "select count(*)::int as n from pg_locks where locktype = 'advisory' and granted and pid = pg_backend_pid()"
  );
  await db.exec("commit");
  assert.ok(travas.n >= 2, "a trava do lote e a do documento");
  console.log("trava por empresa + documento: OK");
}

console.log("t0186: TUDO OK");
