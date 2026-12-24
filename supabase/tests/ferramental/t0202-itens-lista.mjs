// 0202: o pedido guarda os itens como lista, e a aba antiga não grava mais. Só dados inventados.
// Rodar: node --test supabase/tests/ferramental/   (PGlite: npm i --no-save @electric-sql/pglite)
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

const migracao = (nome) =>
  fs.readFileSync(new URL(`../../migrations/${nome}`, import.meta.url), "utf8");
const MIGRACAO = migracao("0202_ferramental_itens_lista.sql");
const CODIGOS_ANTIGOS = migracao("0200_ferramental_codigos_antigos.sql");
const JSONB_TO_ARRAY = migracao("0030_fix_sincronizar_projeto_jsonb_safe.sql").match(
  /create or replace function public\.jsonb_to_array\(v jsonb\)[\s\S]*?\$\$;/
)[0];
const E1 = "11111111-1111-4111-8111-111111111111";
const ANTIGO = "69bd9f3548e80fe83c613010";
const NOVO = "00000000-69bd-9f35-48e8-0fe83c613010";
const ITENS = [{ descricao: "Alicate", ferramenta_id: ANTIGO, quantidade: 2 }];
const texto = (itens) => JSON.stringify(JSON.stringify(itens));

async function banco() {
  const db = new PGlite();
  await db.exec(JSONB_TO_ARRAY);
  await db.exec(`
    create table public.ferramenta (id uuid primary key, empresa_id uuid not null, descricao text);
    create table public.caminhao_campo_obrigatorio (id int primary key, empresa_id uuid not null, ferramenta_ids jsonb);
    create table public.entrega_ferramental (id int primary key, empresa_id uuid not null, itens jsonb default '[]');
    insert into ferramenta values ('${NOVO}', '${E1}', 'Alicate');`);
  await db.query("insert into entrega_ferramental values (1, $1, $2), (2, $1, $3), (3, $1, null)", [
    E1,
    texto(ITENS),
    JSON.stringify(ITENS),
  ]);
  return db;
}
const itens = async (db) =>
  (await db.query("select itens v from entrega_ferramental order by id")).rows.map((r) => r.v);

test("o que estava como texto vira lista, com o mesmo conteúdo", async () => {
  const db = await banco();
  await db.exec(MIGRACAO);
  assert.deepEqual(await itens(db), [ITENS, ITENS, null]);
  await db.exec(MIGRACAO);
  assert.deepEqual(await itens(db), [ITENS, ITENS, null]);
  await db.close();
});

test("a aba antiga grava texto: o banco recusa, no pedido novo e no que já existe", async () => {
  const db = await banco();
  await db.exec(MIGRACAO);
  const recusa = { code: "23514" };
  await assert.rejects(
    db.query("insert into entrega_ferramental values (4, $1, $2)", [E1, texto(ITENS)]),
    recusa
  );
  await assert.rejects(
    db.query("update entrega_ferramental set itens = $1 where id = 2", [texto([])]),
    recusa
  );
  // a tela nova grava a lista
  await db.query("update entrega_ferramental set itens = $1 where id = 2", ["[]"]);
  assert.deepEqual(await itens(db), [ITENS, [], null]);
  await db.close();
});

test("a 0200 roda depois dela e troca o código nos pedidos", async () => {
  const db = await banco();
  await db.exec(MIGRACAO);
  await db.exec(CODIGOS_ANTIGOS);
  const trocado = [{ ...ITENS[0], ferramenta_id: NOVO }];
  assert.deepEqual(await itens(db), [trocado, trocado, null]);
  await db.close();
});
