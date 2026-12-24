// 0201: o Ferramental grava tudo de uma vez, ou nada. Só dados inventados.
// Rodar: node --test supabase/tests/ferramental/   (PGlite: npm i --no-save @electric-sql/pglite)
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

const MIGRACAO = fs.readFileSync(
  new URL("../../migrations/0201_ferramental_gravar_junto.sql", import.meta.url),
  "utf8"
);
const E1 = "11111111-1111-4111-8111-111111111111";
const E2 = "22222222-2222-4222-8222-222222222222";
const LOTE = "aaaaaaaa-0000-4000-8000-000000000001";
const PARTE = "aaaaaaaa-0000-4000-8000-000000000002";
const DE_OUTRA = "aaaaaaaa-0000-4000-8000-000000000003";
const PEDIDO = "bbbbbbbb-0000-4000-8000-000000000001";

async function banco() {
  const db = new PGlite();
  await db.exec(`
    set timezone = 'UTC';
    create role anon; create role authenticated; create role service_role;
    create table public.ferramenta (id uuid primary key default gen_random_uuid(), empresa_id uuid not null, codigo text not null,
      status text check (status in ('Disponível', 'Em Uso')), funcionario_id uuid, quantidade_estoque numeric(14,3) default 1,
      data_vencimento_laudo date, ativo boolean default true, updated_at timestamptz not null default now(), deleted_at timestamptz);
    create table public.movimentacao_ferramenta (id uuid primary key default gen_random_uuid(), empresa_id uuid not null,
      ferramenta_id uuid references public.ferramenta, quantidade numeric(14,3), data_movimentacao timestamptz not null default now(),
      deleted_at timestamptz);
    create table public.entrega_ferramental (id uuid primary key default gen_random_uuid(), empresa_id uuid not null,
      status text not null default 'Pendente', itens jsonb default '[]', updated_at timestamptz not null default now(), deleted_at timestamptz);
    create table public.manutencao_ferramenta (id uuid primary key default gen_random_uuid(), empresa_id uuid not null, deleted_at timestamptz);
    create table public.usuario (id int primary key, nome text, deleted_at timestamptz);
    insert into ferramenta (id, empresa_id, codigo, status, quantidade_estoque) values
      ('${LOTE}', '${E1}', 'EPI-1-1', 'Disponível', 30), ('${DE_OUTRA}', '${E2}', 'FER-9-1', 'Disponível', 1);
    insert into entrega_ferramental (id, empresa_id) values ('${PEDIDO}', '${E1}');`);
  await db.exec(MIGRACAO);
  // quem usa a tela só enxerga a própria empresa, como em produção
  await db.exec(`
    grant usage on schema public to authenticated;
    grant select, insert, update on ferramenta, movimentacao_ferramenta, entrega_ferramental, manutencao_ferramenta to authenticated;
    alter table ferramenta enable row level security;
    create policy p on ferramenta to authenticated using (empresa_id = '${E1}') with check (empresa_id = '${E1}');
    set role authenticated;`);
  return db;
}
const gravar = (db, lista) =>
  db.query("select public.ferramental_gravar($1::jsonb)", [JSON.stringify(lista)]);
const pecas = async (db) =>
  (
    await db.query("select id, status, quantidade_estoque::int n from ferramenta order by codigo")
  ).rows.map((r) => [r.id, r.status, r.n]);
const quantos = async (db, tabela) =>
  (await db.query(`select count(*)::int n from ${tabela}`)).rows[0].n;

const lote = (antes, dados) => ({ tabela: "ferramenta", id: LOTE, antes, dados });
const parte = {
  tabela: "ferramenta",
  dados: { id: PARTE, empresa_id: E1, codigo: "EPI-1-2", status: "Em Uso", quantidade_estoque: 2 },
};
const registro = (mais) => ({
  tabela: "movimentacao_ferramenta",
  dados: { empresa_id: E1, ferramenta_id: PARTE, quantidade: 2, ...mais },
});
const LIVRE = { status: "Disponível", funcionario_id: null, quantidade_estoque: 30 };

test("grava a lista na ordem, e o que não foi mandado fica com o padrão da tabela", async () => {
  const db = await banco();
  const lido = (await db.query("select row_to_json(e) e from entrega_ferramental e")).rows[0].e;
  await gravar(db, [
    lote(LIVRE, { quantidade_estoque: 28 }),
    parte,
    registro({ data_movimentacao: "2026-12-24" }),
    {
      tabela: "entrega_ferramental",
      id: PEDIDO,
      antes: { updated_at: lido.updated_at },
      dados: { status: "Entregue", itens: [{ descricao: "Luva", quantidade: 2 }] },
    },
  ]);
  assert.deepEqual(await pecas(db), [
    [LOTE, "Disponível", 28],
    [PARTE, "Em Uso", 2],
  ]);
  const nova = (await db.query("select ativo, updated_at from ferramenta where id = $1", [PARTE]))
    .rows[0];
  assert.equal(nova.ativo, true);
  assert.ok(nova.updated_at);
  const pedido = (await db.query("select status, itens from entrega_ferramental")).rows[0];
  assert.deepEqual(pedido, { status: "Entregue", itens: [{ descricao: "Luva", quantidade: 2 }] });
  await db.close();
});

test("se a última gravação é recusada, nenhuma das outras fica", async () => {
  const db = await banco();
  const errada = registro({ ferramenta_id: "cccccccc-0000-4000-8000-000000000009" });
  await assert.rejects(gravar(db, [lote(LIVRE, { quantidade_estoque: 28 }), parte, errada]));
  assert.deepEqual(await pecas(db), [[LOTE, "Disponível", 30]]);
  assert.equal(await quantos(db, "movimentacao_ferramenta"), 0);
  await db.close();
});

test("a peça mudou depois que a tela leu: nada é gravado, e o erro diz que é por isso", async () => {
  const db = await banco();
  await gravar(db, [lote(LIVRE, { quantidade_estoque: 28 })]);
  // o segundo toque no botão manda a mesma lista
  await assert.rejects(gravar(db, [lote(LIVRE, { quantidade_estoque: 28 })]), { code: "PT409" });
  assert.deepEqual(await pecas(db), [[LOTE, "Disponível", 28]]);
  // o mesmo lote duas vezes na mesma lista: a segunda conta com a primeira
  await gravar(db, [
    lote({ quantidade_estoque: 28 }, { quantidade_estoque: 27 }),
    lote({ quantidade_estoque: 27 }, { quantidade_estoque: 25 }),
  ]);
  assert.deepEqual(await pecas(db), [[LOTE, "Disponível", 25]]);
  await db.close();
});

test("a peça apagada não muda", async () => {
  const db = await banco();
  await db.exec("reset role; update ferramenta set deleted_at = now(); set role authenticated;");
  await assert.rejects(gravar(db, [lote({}, { status: "Em Uso" })]), { code: "PT409" });
  await db.close();
});

test("não abre porta nova: vale a permissão de quem chamou, e só nas tabelas do Ferramental", async () => {
  const db = await banco();
  const deOutra = { tabela: "ferramenta", id: DE_OUTRA, dados: { status: "Em Uso" } };
  await assert.rejects(gravar(db, [deOutra]), { code: "PT409" });
  await assert.rejects(
    gravar(db, [{ tabela: "ferramenta", dados: { empresa_id: E2, codigo: "X" } }]),
    /row-level security/
  );
  await assert.rejects(
    gravar(db, [{ tabela: "usuario", id: E1, dados: { nome: "x" } }]),
    /fora do Ferramental/
  );
  await db.exec("reset role; set role anon;");
  await assert.rejects(gravar(db, []), /permission denied/);
  await db.exec("reset role;");
  const deE2 = await db.query("select status from ferramenta where id = $1", [DE_OUTRA]);
  assert.equal(deE2.rows[0].status, "Disponível");
  await db.close();
});

test("rodar a migração de novo não muda nada", async () => {
  const db = await banco();
  await db.exec("reset role;");
  await db.exec(MIGRACAO);
  await db.exec("set role authenticated;");
  await gravar(db, [lote(LIVRE, { quantidade_estoque: 1 })]);
  assert.deepEqual(await pecas(db), [[LOTE, "Disponível", 1]]);
  await db.close();
});
