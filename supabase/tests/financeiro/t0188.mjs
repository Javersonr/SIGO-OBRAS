// t0188 — Agente de Despesas (WhatsApp): o grupo de fundo fixo lança a despesa PAGA, na conta do fundo, com a data do
// comprovante (migração 0188), no PGlite. Só dados inventados (CPF/CNPJ gerados aqui, com DV válido).
//   cd supabase/tests/financeiro && npm i --no-save @electric-sql/pglite && node t0188.mjs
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
await aplicarOk(db, "0188_agente_despesas_fundo_fixo.sql");
await aplicarOk(db, "0188_agente_despesas_fundo_fixo.sql"); // aplicada duas vezes
console.log("0188 aplica e reaplica: OK");

// ---------- permissões ----------
const pode = async (papel, fn) =>
  (await um(db, "select has_function_privilege($1, $2, 'execute') as ok", [papel, `public.${fn}`]))
    .ok;
const PAGA = "agente_despesas_lancar_paga(uuid,uuid,integer,jsonb,jsonb,jsonb,jsonb)";
assert.equal(await pode("service_role", PAGA), true);
for (const papel of ["anon", "authenticated"]) assert.equal(await pode(papel, PAGA), false);
for (const papel of ["anon", "authenticated"])
  assert.equal(
    (
      await um(
        db,
        "select has_table_privilege($1, 'public.agente_despesas_fundo_fixo', 'select') as ok",
        [papel]
      )
    ).ok,
    false,
    `${papel} não lê a tabela de grupos de fundo fixo`
  );
console.log("permissões: OK");

// ---------- ajudantes ----------
const GRUPO_FF = hex();
const GRUPO_PEDIDOS = hex();
async function canal(e, grupos, modo = "real") {
  return (
    await um(
      db,
      "insert into agente_despesas_config(empresa_id, chave_hash, modo, grupos_hash, nome) values ($1,$2,$3,$4, $5) returning id",
      [e, hex(), modo, grupos, `despesas-${crypto.randomBytes(3).toString("hex")}`]
    )
  ).id;
}
async function conta(e, nome, o = {}) {
  return (
    await um(
      db,
      "insert into conta_financeira(empresa_id, nome, tipo, ativo, deleted_at) values ($1,$2,'Fundo Fixo',$3,$4) returning id",
      [e, nome, o.ativo ?? true, o.deleted_at ?? null]
    )
  ).id;
}
// a mensagem do lote: 15/12/2026 10:00 em Brasília
const MSG = "2026-12-15T13:00:00Z";
async function lote(e, cfg, grupo, modo = "real") {
  return (
    await um(
      db,
      `insert into agente_despesas_lote(empresa_id, config_id, chave, modo, grupo_hash, remetente_hash, remetente_nome,
         primeira_mensagem_em, ultima_mensagem_em, texto_original)
       values ($1,$2,$3,$4,$5,$6,'Remetente Teste', $7, $7, 'almoço da equipe') returning id`,
      [e, cfg, hex(), modo, grupo, hex(), MSG]
    )
  ).id;
}
const despesa = (o = {}) => ({
  valor: 45.9,
  data: "2026-12-15",
  data_vencimento: "2026-12-15",
  descricao: "Almoço da equipe · Fundo Fixo Exemplo",
  projeto_id: null,
  projeto_nome: null,
  fornecedor_id: null,
  fornecedor_nome: "Restaurante Exemplo",
  forma_pagamento: null,
  numero_documento: null,
  chave_nfe: null,
  observacoes: "Lançada pelo agente de Despesas (WhatsApp).",
  ...o,
});
const marcas = (o = {}) => ({
  documento_favorecido: null,
  chaves_pix: [],
  linha_digitavel: null,
  copia_e_cola_sha256: null,
  arquivos_sha256: [hex()],
  valor_lido: 45.9,
  faltando: ["fornecedor", "projeto"],
  vencimento_padrao: null,
  ...o,
});
async function lancarPaga(e, l, i, pagamento, d = despesa(), m = marcas(), anexos = []) {
  return (
    await um(
      db,
      "select agente_despesas_lancar_paga($1,$2,$3,$4::jsonb,$7::jsonb,$5::jsonb,$6::jsonb) as r",
      [
        e,
        l,
        i,
        JSON.stringify(d),
        JSON.stringify(m),
        JSON.stringify(pagamento),
        JSON.stringify(anexos),
      ]
    )
  ).r;
}
const tx = (id) => um(db, "select * from transacao_financeira where id=$1", [id]);
const contar = async (sql, p = []) => (await um(db, `select count(*)::int as n from ${sql}`, p)).n;
const dataTexto = (d) =>
  d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);

const cfg1 = await canal(E1, [GRUPO_FF, GRUPO_PEDIDOS]);
const cfg2 = await canal(E2, [GRUPO_FF]);
const contaFF = await conta(E1, "Fundo Fixo Exemplo");
const contaOutraEmpresa = await conta(E2, "Fundo Fixo da Outra");

// ---------- a tabela só aceita canal e conta da mesma empresa ----------
await falha(
  db.query(
    "insert into agente_despesas_fundo_fixo(config_id, empresa_id, grupo_hash, conta_id) values ($1,$2,$3,$4)",
    [cfg1, E1, GRUPO_FF, contaOutraEmpresa]
  ),
  /agente_despesas:fundo_fixo:conta/
);
await falha(
  db.query(
    "insert into agente_despesas_fundo_fixo(config_id, empresa_id, grupo_hash, conta_id) values ($1,$2,$3,$4)",
    [cfg2, E1, GRUPO_FF, contaFF]
  ),
  /agente_despesas:fundo_fixo:canal/
);
await db.query(
  "insert into agente_despesas_fundo_fixo(config_id, empresa_id, grupo_hash, conta_id) values ($1,$2,$3,$4)",
  [cfg1, E1, GRUPO_FF, contaFF]
);
console.log("grupo de fundo fixo só com canal e conta da mesma empresa: OK");

// ---------- lança paga, na conta do fundo, com a data do comprovante ----------
{
  const l = await lote(E1, cfg1, GRUPO_FF);
  const r = await lancarPaga(E1, l, 0, {
    data_pagamento: "2026-12-13",
    forma_pagamento: "PIX",
    com_prova: true,
  });
  assert.equal(r.criada, true);
  assert.deepEqual(r.paga, { conta_nome: "Fundo Fixo Exemplo", data_pagamento: "2026-12-13" });
  const t = await tx(r.transacao_id);
  assert.equal(t.status, "pago");
  assert.equal(t.conta_id, contaFF);
  assert.equal(t.conta_nome, "Fundo Fixo Exemplo");
  assert.equal(dataTexto(t.data_pagamento), "2026-12-13");
  assert.equal(dataTexto(t.data), "2026-12-13");
  assert.equal(dataTexto(t.data_vencimento), "2026-12-13");
  assert.equal(t.forma_pagamento, "pix");
  assert.equal(
    await contar("audit_log where entidade_id = $1 and tipo_acao = 'editar'", [r.transacao_id]),
    1,
    "auditoria do pago"
  );
  // retomada (T25): a mesma despesa, paga, sem nova auditoria
  const r2 = await lancarPaga(E1, l, 0, {
    data_pagamento: "2026-12-01",
    forma_pagamento: "dinheiro",
  });
  assert.equal(r2.criada, false);
  assert.equal(r2.transacao_id, r.transacao_id);
  assert.deepEqual(r2.paga, { conta_nome: "Fundo Fixo Exemplo", data_pagamento: "2026-12-13" });
  assert.equal(
    await contar("audit_log where entidade_id = $1 and tipo_acao = 'editar'", [r.transacao_id]),
    1
  );
  assert.equal(dataTexto((await tx(r.transacao_id)).data_pagamento), "2026-12-13");
  assert.equal(
    (
      await um(db, "select prova_no_fundo from agente_despesas_lancamento where transacao_id=$1", [
        r.transacao_id,
      ])
    ).prova_no_fundo,
    true
  );
  // a conta do fundo foi inativada depois do lançamento (fechamento): a retomada devolve o que já existe
  await db.query("update conta_financeira set ativo = false where id = $1", [contaFF]);
  const r3 = await lancarPaga(E1, l, 0, { data_pagamento: null });
  assert.equal(r3.criada, false);
  assert.equal(r3.transacao_id, r.transacao_id);
  assert.deepEqual(r3.paga, { conta_nome: "Fundo Fixo Exemplo", data_pagamento: "2026-12-13" });
  await db.query("update conta_financeira set ativo = true where id = $1", [contaFF]);
  console.log(
    "lança paga na conta do fundo, com a data do comprovante, e retoma igual (mesmo com a conta inativada): OK"
  );
}

// ---------- o gasto pago pelo fundo, com o cupom ou comprovante anexado, não é "paga sem comprovante" ----------
{
  const l = await lote(E1, cfg1, GRUPO_FF);
  const ref = `comprovantes/${E1}/agente-despesas/real/2026/12/${crypto.randomUUID()}.jpg`;
  const r = await lancarPaga(
    E1,
    l,
    0,
    { data_pagamento: "2026-12-13", com_prova: true },
    despesa(),
    marcas(),
    [{ ref, nome: "cupom.jpg", tipo: "documento" }]
  );
  const tem = async (id) =>
    (
      await um(
        db,
        "select agente_despesas_tem_comprovante(t) as ok from transacao_financeira t where id=$1",
        [id]
      )
    ).ok;
  assert.equal(await tem(r.transacao_id), true, "cupom do fundo conta como prova");
  // sem anexo nenhum: segue sem comprovante
  const l2 = await lote(E1, cfg1, GRUPO_FF);
  const r2 = await lancarPaga(E1, l2, 0, { data_pagamento: "2026-12-13", com_prova: true });
  assert.equal(await tem(r2.transacao_id), false);
  // só de texto, com uma foto que não é prova anexada (com_prova ausente ou false): não conta
  for (const com_prova of [false, undefined, "sim", "true", 1]) {
    const l3 = await lote(E1, cfg1, GRUPO_FF);
    const r3 = await lancarPaga(
      E1,
      l3,
      0,
      { data_pagamento: "2026-12-13", com_prova },
      despesa(),
      marcas(),
      [
        {
          ref: `comprovantes/${E1}/agente-despesas/real/2026/12/${crypto.randomUUID()}.jpg`,
          nome: "foto.jpg",
          tipo: "documento",
        },
      ]
    );
    assert.equal(await tem(r3.transacao_id), false, `com_prova=${com_prova}`);
  }
  // despesa do agente em aberto (grupo de pedidos), paga depois à mão com o anexo do agente: regra da 0185 (não conta)
  const lp = await lote(E1, cfg1, GRUPO_PEDIDOS);
  const rp = (
    await um(db, "select agente_despesas_lancar($1,$2,0,$3::jsonb,$4::jsonb,$5::jsonb) as r", [
      E1,
      lp,
      JSON.stringify(despesa()),
      JSON.stringify([
        {
          ref: `comprovantes/${E1}/agente-despesas/real/2026/12/${crypto.randomUUID()}.pdf`,
          nome: "b.pdf",
          tipo: "documento",
        },
      ]),
      JSON.stringify(marcas()),
    ])
  ).r;
  await db.query(
    "update transacao_financeira set status='pago', data_pagamento='2026-12-14' where id=$1",
    [rp.transacao_id]
  );
  assert.equal(
    await tem(rp.transacao_id),
    false,
    "pedido comum pago à mão: anexo do agente não é comprovante"
  );
  // a varredura semanal não lista o gasto do fundo com cupom
  const pend = (
    await um(db, "select agente_despesas_pendencias($1,$2,50,$3) as r", [
      E1,
      "2026-12-20",
      "2026-01-01",
    ])
  ).r;
  const sem = new Set(pend.pagas_sem_comprovante.itens.map((i) => i.transacao_id));
  assert.equal(sem.has(r.transacao_id), false);
  assert.equal(sem.has(r2.transacao_id), true);
  assert.equal(sem.has(rp.transacao_id), true);
  console.log(
    "gasto do fundo com cupom anexado tem comprovante; os outros casos seguem a 0185: OK"
  );
}

// ---------- data fora da janela (futuro, mais de 60 dias antes, inválida ou ausente) = dia da mensagem ----------
for (const [i, data] of [
  ["2026-12-16"],
  ["2026-10-01"],
  ["2026-02-30"],
  [null],
  ["13/12/2026"],
].entries()) {
  const l = await lote(E1, cfg1, GRUPO_FF);
  const r = await lancarPaga(E1, l, 0, { data_pagamento: data[0], forma_pagamento: "cheque" });
  const t = await tx(r.transacao_id);
  assert.equal(dataTexto(t.data_pagamento), "2026-12-15", `caso ${i}: ${data[0]}`);
  assert.equal(t.forma_pagamento, null, "forma fora da lista não vale");
}
console.log("data fora da janela vira o dia da mensagem; forma fora da lista fica vazia: OK");

// ---------- grupo que não é fundo fixo, grupo fora do canal, conta inativa ou apagada: recusa e nada grava ----------
{
  const antes = await contar("transacao_financeira");
  const lPedidos = await lote(E1, cfg1, GRUPO_PEDIDOS);
  await falha(lancarPaga(E1, lPedidos, 0, { data_pagamento: null }), /agente_despesas:fundo_fixo/);
  // o grupo saiu do canal: o vínculo antigo não vale
  await db.query("update agente_despesas_config set grupos_hash = array[$2] where id = $1", [
    cfg1,
    GRUPO_PEDIDOS,
  ]);
  const lFora = await lote(E1, cfg1, GRUPO_FF);
  await falha(lancarPaga(E1, lFora, 0, { data_pagamento: null }), /agente_despesas:fundo_fixo/);
  await db.query("update agente_despesas_config set grupos_hash = array[$2, $3] where id = $1", [
    cfg1,
    GRUPO_FF,
    GRUPO_PEDIDOS,
  ]);
  await db.query("update conta_financeira set ativo = false where id = $1", [contaFF]);
  const lInativa = await lote(E1, cfg1, GRUPO_FF);
  await falha(lancarPaga(E1, lInativa, 0, { data_pagamento: null }), /agente_despesas:fundo_fixo/);
  await db.query("update conta_financeira set ativo = true, deleted_at = now() where id = $1", [
    contaFF,
  ]);
  const lApagada = await lote(E1, cfg1, GRUPO_FF);
  await falha(lancarPaga(E1, lApagada, 0, { data_pagamento: null }), /agente_despesas:fundo_fixo/);
  await db.query("update conta_financeira set deleted_at = null where id = $1", [contaFF]);
  // lote de outra empresa
  const lOutra = await lote(E2, cfg2, GRUPO_FF);
  await falha(lancarPaga(E1, lOutra, 0, { data_pagamento: null }), /agente_despesas:modo/);
  assert.equal(await contar("transacao_financeira"), antes, "nada gravado nas recusas");
  console.log("só o grupo de fundo fixo do canal, com conta ativa da empresa, lança pago: OK");
}

// ---------- o ensaio não grava (a 0186 recusa) ----------
{
  const cfgE = await canal(E1, [GRUPO_FF], "ensaio");
  await db.query(
    "insert into agente_despesas_fundo_fixo(config_id, empresa_id, grupo_hash, conta_id) values ($1,$2,$3,$4)",
    [cfgE, E1, GRUPO_FF, contaFF]
  );
  const l = await lote(E1, cfgE, GRUPO_FF, "ensaio");
  await falha(lancarPaga(E1, l, 0, { data_pagamento: null }), /agente_despesas:modo/);
  console.log("ensaio não grava: OK");
}

// ---------- quem não é o servidor não chama ----------
{
  const l = await lote(E1, cfg1, GRUPO_FF);
  await comoUsuario(db, { sub: "00000000-0000-0000-0000-00000000000a" });
  await falha(lancarPaga(E1, l, 0, { data_pagamento: null }), /agente_despesas:acesso/);
  await comoUsuario(db, null);
  console.log("só o servidor: OK");
}

// ---------- o extrato da conta do fundo acompanha a despesa paga (0155) ----------
{
  const l = await lote(E1, cfg1, GRUPO_FF);
  const r = await lancarPaga(E1, l, 0, { data_pagamento: "2026-12-14", forma_pagamento: "cartao" });
  const ext = await todos(
    db,
    "select * from extrato_bancario where transacao_id = $1 and deleted_at is null",
    [r.transacao_id]
  );
  assert.equal(ext.length, 1, "uma linha no extrato da conta do fundo");
  assert.equal(ext[0].conta_id, contaFF);
  assert.equal(Number(ext[0].valor), -45.9);
  console.log("extrato da conta do fundo: OK");
}

// ---------- candidatas da nota sozinha: tem_documento (despesa com CPF/CNPJ conhecido) ----------
{
  const forn = (
    await um(
      db,
      "insert into fornecedor(empresa_id,nome_razao,cnpj) values ($1,'Pecas Exemplo','12.345.678/0001-90') returning id",
      [E1]
    )
  ).id;
  const fornSemCnpj = (
    await um(
      db,
      "insert into fornecedor(empresa_id,nome_razao) values ($1,'Pecas Exemplo') returning id",
      [E1]
    )
  ).id;
  const nova = async (fornecedor_id) =>
    (
      await um(
        db,
        `insert into transacao_financeira(empresa_id,tipo,status,valor,data,descricao,fornecedor_id,fornecedor_nome)
         values ($1,'despesa','em_aberto',777.70,'2026-12-10','peça',$2,'Pecas Exemplo') returning id`,
        [E1, fornecedor_id]
      )
    ).id;
  const comCnpj = await nova(forn);
  const semCnpj = await nova(fornSemCnpj);
  const semFornecedor = await nova(null);
  const r = (
    await um(db, "select agente_despesas_candidatas_nota($1,null,777.70,'2026-12-15',null) as r", [
      E1,
    ])
  ).r;
  const porId = new Map(r.candidatas.map((c) => [c.transacao_id, c]));
  assert.equal(porId.get(comCnpj).tem_documento, true);
  assert.equal(porId.get(semCnpj).tem_documento, false);
  assert.equal(porId.get(semFornecedor).tem_documento, false);
  // a do fundo fixo lançada pelo agente com o CNPJ do favorecido também tem documento
  const l = await lote(E1, cfg1, GRUPO_FF);
  const rp = await lancarPaga(
    E1,
    l,
    0,
    { data_pagamento: "2026-12-10" },
    despesa({ valor: 777.7 }),
    marcas({ documento_favorecido: "12345678000190", valor_lido: 777.7 })
  );
  const r2 = (
    await um(db, "select agente_despesas_candidatas_nota($1,null,777.70,'2026-12-15',null) as r", [
      E1,
    ])
  ).r;
  assert.equal(r2.candidatas.find((c) => c.transacao_id === rp.transacao_id).tem_documento, true);
  console.log("candidatas da nota: tem_documento pelo fornecedor ou pelo favorecido lançado: OK");
}

console.log("t0188: TUDO OK");
