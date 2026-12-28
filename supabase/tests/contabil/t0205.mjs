// t0205 — Nota fiscal nas despesas (migração 0205), no PGlite. Só dados inventados.
//   cd supabase/tests/contabil && node t0205.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { novoBanco, um, comoUsuario, falha, MIG } from "../financeiro/harness.mjs";

const ler = (f) => fs.readFileSync(path.join(MIG, f), "utf8");
const linhas = (f, de, ate) =>
  ler(f)
    .split(/\r?\n/)
    .slice(de - 1, ate)
    .join("\n");
const E1 = "00000000-0000-0000-0000-0000000000e1";
const E2 = "00000000-0000-0000-0000-0000000000e2";
const U1 = "00000000-0000-0000-0000-0000000000a1";
const jwt = (empresa, email = "admin@exemplo.com.br") => ({
  sub: U1,
  email,
  app_metadata: { empresa_id: empresa },
});
const CNPJ = "11222333000181";

let passou = 0;
async function teste(nome, fn) {
  try {
    await fn();
    passou++;
    console.log(`  ok  ${nome}`);
  } catch (e) {
    console.error(`FALHOU  ${nome}\n        ${e.message}`);
    process.exitCode = 1;
  }
}

const db = await novoBanco();
await db.exec(linhas("0031_contabilidade_nfe.sql", 41, 147));
await db.exec(`
  create or replace function public.current_user_email() returns text language sql stable as $$
    select lower(auth.jwt() ->> 'email') $$;
  create table public.usuario_empresa (usuario_email text, empresa_id uuid, nome_completo text,
    perfil text, is_owner boolean, permissoes jsonb, ativo boolean default true,
    created_at timestamptz default now(), deleted_at timestamptz);
  alter table public.fornecedor add column if not exists cnpj text, add column if not exists tipo_pessoa text,
    add column if not exists ativo boolean, add column if not exists deleted_at timestamptz,
    add column if not exists created_at timestamptz default now();
`);
const perm = ler("0147_permissoes_ead.sql");
await db.exec(
  perm.slice(
    perm.indexOf("create or replace function public.permissoes_como_objeto"),
    perm.indexOf("comment on function public.tem_permissao")
  )
);
const m0205 = ler("0205_notas_nas_despesas.sql").replace(/notify pgrst.*$/gm, "");
await comoUsuario(db, null);
await db.exec(m0205);
await db.exec(m0205); // idempotente
await db.exec(`insert into public.empresa (id, nome) values ('${E1}', 'Um'), ('${E2}', 'Dois');
  insert into public.usuario_empresa (usuario_email, empresa_id, nome_completo, perfil, permissoes) values
   ('admin@exemplo.com.br', '${E1}', 'Ana Teste', 'Admin', '{}'),
   ('admin@exemplo.com.br', '${E2}', 'Ana Teste', 'Admin', '{}'),
   ('so.ve@exemplo.com.br', '${E1}', 'Beto Teste', 'Padrao', '{"Financeiro":{"Despesas":{"visualizar":true}}}');`);
const id = async (sql, p) => (await um(db, `${sql} returning id`, p)).id;
const conta = (e) =>
  id(
    `insert into public.conta_financeira (empresa_id, nome, tipo) values ($1, 'Banco', 'Corrente')`,
    [e]
  );
const c1 = await conta(E1);
const c2 = await conta(E2);
let seq = 0;
const nota = (extra = {}, empresa = E1) => {
  seq++;
  const n = { tipo: "NFe_recebida", status: "Pendente Conferencia", xml_url: null, ...extra };
  return id(
    `insert into public.nota_fiscal_eletronica (empresa_id, tipo, status, numero, chave_nfe, emit_cnpj, emit_nome, valor_total, data_emissao, xml_url)
     values ($1,$2,$3,$4,$5,$6,'Loja Teste',100,'2026-03-01',$7)`,
    [empresa, n.tipo, n.status, String(seq), String(seq).padStart(44, "0"), CNPJ, n.xml_url]
  );
};
const despesa = (extra = {}, empresa = E1, c = c1) =>
  id(
    `insert into public.transacao_financeira (empresa_id, tipo, conta_id, valor, data, status, descricao, fornecedor_nome)
     values ($1,$2,$3,100,'2026-03-10','em_aberto','Compra',$4)`,
    [empresa, extra.tipo ?? "Despesa", c, extra.fornecedor_nome ?? null]
  );
const tx = (i) => um(db, `select * from public.transacao_financeira where id = $1`, [i]);
const anexos = async (i) =>
  (
    await um(
      db,
      `select count(*)::int n from public.transacao_anexo where transacao_id = $1 and deleted_at is null`,
      [i]
    )
  ).n;
const ligar = (n, t, e = E1) =>
  db.query(`select public.financeiro_ligar_nota($1,$2,$3)`, [e, n, t]);
const criar = (n, c = c1, cat = null, venc = null, e = E1) =>
  um(db, `select public.financeiro_criar_despesa_da_nota($1,$2,$3,$4,$5) r`, [e, n, c, cat, venc]);

await comoUsuario(db, jwt(E1));
await teste("ligar completa só o vazio e anexa o XML uma vez", async () => {
  const t = await despesa({ fornecedor_nome: "Nome que a pessoa digitou" });
  const n = await nota({ xml_url: "nfe-xml/x/1.xml" });
  await ligar(n, t);
  await ligar(n, t);
  const d = await tx(t);
  assert.equal(d.fornecedor_nome, "Nome que a pessoa digitou");
  assert.ok(d.fornecedor_id && d.chave_nfe && d.numero_documento);
  assert.equal(d.descricao, "Compra");
  assert.equal(await anexos(t), 1);
});
await teste("XML que chega depois é anexado sozinho", async () => {
  const t = await despesa();
  const n = await nota();
  await ligar(n, t);
  assert.equal(await anexos(t), 0);
  await db.query(
    `update public.nota_fiscal_eletronica set xml_url = 'nfe-xml/x/2.xml' where id = $1`,
    [n]
  );
  assert.equal(await anexos(t), 1);
});
await teste("nota já usada, cancelada ou emitida não liga; receita também não", async () => {
  const [t1, t2] = [await despesa(), await despesa()];
  const n = await nota();
  await ligar(n, t1);
  await falha(ligar(n, t2), /outra despesa/);
  await falha(ligar(await nota({ status: "Cancelada" }), t2), /cancelada/);
  await falha(ligar(await nota({ tipo: "NFe_emitida" }), t2), /recebida/);
  await falha(ligar(await nota(), await despesa({ tipo: "receita" })), /não encontrada/);
});
await teste("desligar devolve a despesa para sem nota e permite ligar de novo", async () => {
  const t = await despesa();
  const n = await nota({ xml_url: "nfe-xml/x/3.xml" });
  await ligar(n, t);
  await db.query(`select public.financeiro_desligar_nota($1,$2)`, [E1, n]);
  const d = await tx(t);
  assert.equal(d.chave_nfe, null);
  assert.equal(d.numero_documento, null);
  assert.equal(await anexos(t), 0);
  await ligar(n, t);
  assert.equal(await anexos(t), 1);
});
await teste("criar gera uma despesa em aberto, uma vez só, sem repetir fornecedor", async () => {
  const n = await nota();
  const { r } = await criar(n, c1, null, "2026-04-01");
  const d = await tx(r.transacao_id);
  assert.equal(d.status, "em_aberto");
  assert.equal(Number(d.valor), 100);
  assert.equal(d.data_pagamento, null);
  await falha(criar(n), /já tem despesa/);
  await criar(await nota());
  const f = await um(
    db,
    `select count(*)::int n from public.fornecedor where cnpj = $1 and empresa_id = $2`,
    [CNPJ, E1]
  );
  assert.equal(f.n, 1);
  await falha(criar(await nota(), c2), /conta/);
});
await teste("autorizar exige motivo, guarda quem autorizou, e dá para revogar", async () => {
  const t = await despesa();
  const aut = (m) => db.query(`select public.financeiro_autorizar_sem_nota($1,$2,$3)`, [E1, t, m]);
  await falha(aut("curto"), /motivo/);
  await aut("Compra em feira, sem nota");
  await aut("Compra em feira, com recibo");
  const a = await um(
    db,
    `select count(*)::int n, max(autorizado_por_nome) q from public.despesa_sem_nota_autorizacao where transacao_id = $1 and revogado_em is null`,
    [t]
  );
  assert.deepEqual([a.n, a.q], [1, "Ana Teste"]);
  await db.query(`select public.financeiro_revogar_sem_nota($1,$2)`, [E1, t]);
  await falha(db.query(`select public.financeiro_revogar_sem_nota($1,$2)`, [E1, t]), /não tem/);
});
await teste("quem só visualiza não mexe", async () => {
  const [t, n] = [await despesa(), await nota()];
  await comoUsuario(db, jwt(E1, "so.ve@exemplo.com.br"));
  try {
    await falha(ligar(n, t), /permissão/);
    await falha(criar(n), /permissão/);
    await falha(
      db.query(`select public.financeiro_autorizar_sem_nota($1,$2,'motivo bem grande')`, [E1, t]),
      /permissão/
    );
  } finally {
    await comoUsuario(db, jwt(E1));
  }
});
await teste("nada passa de uma empresa para outra", async () => {
  const t2 = await despesa({}, E2, c2);
  const n2 = await nota({}, E2);
  await falha(ligar(await nota(), t2), /não encontrada/);
  await falha(ligar(n2, await despesa()), /não encontrada/);
  await falha(ligar(n2, t2, E2), /./);
  await comoUsuario(db, jwt(E2));
  await db.query(`select public.financeiro_autorizar_sem_nota($1,$2,'motivo bem grande')`, [
    E2,
    t2,
  ]);
  await db.exec(`grant usage on schema public, auth to authenticated; set role authenticated;`);
  try {
    await comoUsuario(db, jwt(E1));
    const r = await um(
      db,
      `select count(*)::int n from public.despesa_sem_nota_autorizacao where empresa_id = $1`,
      [E2]
    );
    assert.equal(r.n, 0);
    await falha(db.query(`delete from public.despesa_sem_nota_autorizacao`), /permission denied/);
    await falha(db.query(`select public._nota_livre($1,$2)`, [E1, n2]), /permission denied/);
  } finally {
    await db.exec(`reset role;`);
  }
});
console.log(`\n${passou} testes passaram${process.exitCode ? " (com falhas)" : ""}`);

// 0206 — alíquotas por atividade
const db6 = await novoBanco();
await db6.exec(linhas("0033_config_fiscal.sql", 60, 85));
const m0206 = ler("0206_aliquotas_por_atividade.sql").replace(/notify pgrst.*$/gm, "");
await db6.exec(m0206);
await db6.exec(m0206);
await teste("0206: aceita CBS, recusa imposto inventado e não preenche duas vezes", async () => {
  await db6.exec(`insert into public.empresa (id, nome) values ('${E1}', 'Um')`);
  const por = (imposto, chave) =>
    db6.query(
      `insert into public.aliquota_imposto (empresa_id, imposto, aliquota, chave_tabela) values ($1,$2,10.4,$3)`,
      [E1, imposto, chave]
    );
  await por("CBS", "servicos:CBS");
  await falha(por("CBS", "servicos:CBS"), /aliquota_imposto_tabela_uq/);
  await falha(por("XYZ", "x"), /check/);
  await por("PIS", null);
  await por("PIS", null);
});
console.log(`${passou} testes no total`);
