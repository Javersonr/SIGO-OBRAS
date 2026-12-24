// 0200: os códigos do sistema antigo dentro das listas de ferramentas viram os de hoje. Só dados inventados.
// Rodar: node --test supabase/tests/ferramental/   (PGlite: npm i --no-save @electric-sql/pglite)
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

const migracao = (nome) =>
  fs.readFileSync(new URL(`../../migrations/${nome}`, import.meta.url), "utf8");
const MIGRACAO = migracao("0200_ferramental_codigos_antigos.sql");
const JSONB_TO_ARRAY = migracao("0030_fix_sincronizar_projeto_jsonb_safe.sql").match(
  /create or replace function public\.jsonb_to_array\(v jsonb\)[\s\S]*?\$\$;/
)[0];
const E1 = "11111111-1111-4111-8111-111111111111";
const E2 = "22222222-2222-4222-8222-222222222222";
const ANTIGO = (n) => `69bd9f3548e80fe83c6130${n}`;
const NOVO = (n) => `00000000-69bd-9f35-48e8-0fe83c6130${n}`;
const NASCEU_AQUI = "33333333-3333-4333-8333-333333333333";

async function banco() {
  const db = new PGlite();
  await db.exec(JSONB_TO_ARRAY);
  await db.exec(`
    create table public.ferramenta (id uuid primary key, empresa_id uuid not null, descricao text);
    create table public.caminhao_campo_obrigatorio (id int primary key, empresa_id uuid not null, ferramenta_ids jsonb);
    create table public.entrega_ferramental (id int primary key, empresa_id uuid not null, itens jsonb);
    insert into ferramenta values ('${NOVO(10)}', '${E1}', 'Alicate'), ('${NOVO(20)}', '${E1}', 'Chave'),
      ('${NASCEU_AQUI}', '${E1}', 'Trena'), ('${NOVO(30)}', '${E2}', 'De outra empresa');`);
  return db;
}
const listas = async (db) =>
  (await db.query("select ferramenta_ids v from caminhao_campo_obrigatorio order by id")).rows.map(
    (r) => r.v
  );
const itens = async (db) =>
  (await db.query("select itens v from entrega_ferramental order by id")).rows.map((r) => r.v);

test("a lista do caminhão troca o código na mesma ordem e só o que existe na empresa", async () => {
  const db = await banco();
  const lista = [ANTIGO(20), NASCEU_AQUI, ANTIGO(10), ANTIGO(99), ANTIGO(30)];
  await db.query(
    "insert into caminhao_campo_obrigatorio values (1, $1, $2), (2, $1, '[]'), (3, $1, null)",
    [E1, JSON.stringify(lista)]
  );
  await db.exec(MIGRACAO);
  assert.deepEqual(await listas(db), [
    [NOVO(20), NASCEU_AQUI, NOVO(10), ANTIGO(99), ANTIGO(30)],
    [],
    null,
  ]);
  await db.close();
});

test("a entrega troca só o código: o resto do item fica igual", async () => {
  const db = await banco();
  const alicate = {
    descricao: "Alicate",
    quantidade: 2,
    ferramenta_id: ANTIGO(10),
    numero_serie: "7",
  };
  const luva = { descricao: "Luva", tipo: "EPI", ferramenta_id: null };
  const bota = { descricao: "Bota", tipo: "EPI" };
  const deOutra = { descricao: "De outra empresa", ferramenta_id: ANTIGO(30) };
  await db.query(
    "insert into entrega_ferramental values (1, $1, $2), (2, $1, '[]'), (3, $1, null)",
    [E1, JSON.stringify([alicate, luva, bota, deOutra])]
  );
  await db.exec(MIGRACAO);
  assert.deepEqual(await itens(db), [
    [{ ...alicate, ferramenta_id: NOVO(10) }, luva, bota, deOutra],
    [],
    null,
  ]);
  await db.close();
});

test("a lista guardada como texto também troca, e a que não tem código antigo fica como está", async () => {
  const db = await banco();
  const texto = (lista) => JSON.stringify(JSON.stringify(lista));
  const luva = { descricao: "Luva", tipo: "EPI" };
  await db.query("insert into caminhao_campo_obrigatorio values (1, $1, $2), (2, $1, $3)", [
    E1,
    texto([ANTIGO(20), NASCEU_AQUI]),
    texto([NASCEU_AQUI]),
  ]);
  await db.query("insert into entrega_ferramental values (1, $1, $2), (2, $1, $3), (3, $1, $4)", [
    E1,
    texto([{ descricao: "Alicate", ferramenta_id: ANTIGO(10) }, luva]),
    texto([luva]),
    JSON.stringify("texto que não é lista"),
  ]);
  await db.exec(MIGRACAO);
  assert.deepEqual(await listas(db), [[NOVO(20), NASCEU_AQUI], JSON.stringify([NASCEU_AQUI])]);
  assert.deepEqual(await itens(db), [
    [{ descricao: "Alicate", ferramenta_id: NOVO(10) }, luva],
    JSON.stringify([luva]),
    "texto que não é lista",
  ]);
  await db.close();
});

test("rodar de novo não mexe em nada", async () => {
  const db = await banco();
  await db.query("insert into caminhao_campo_obrigatorio values (1, $1, $2)", [
    E1,
    JSON.stringify([ANTIGO(10), ANTIGO(99)]),
  ]);
  await db.exec(MIGRACAO);
  const antes = (await db.query("select xmin::text x, * from caminhao_campo_obrigatorio")).rows;
  await db.exec(MIGRACAO);
  assert.deepEqual(
    (await db.query("select xmin::text x, * from caminhao_campo_obrigatorio")).rows,
    antes
  );
  await db.close();
});
