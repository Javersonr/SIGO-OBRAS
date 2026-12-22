// t0193 — Contabilidade base (migração 0193), no PGlite. Só dados inventados.
//   cd supabase/tests/financeiro && npm i --no-save @electric-sql/pglite
//   cd ../contabil && node t0193.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { novoBanco, um, todos, comoUsuario, MIG } from "../financeiro/harness.mjs";

const ler = (f) => fs.readFileSync(path.join(MIG, f), "utf8");
const linhas = (f, de, ate) =>
  ler(f)
    .split(/\r?\n/)
    .slice(de - 1, ate)
    .join("\n");

const E1 = "00000000-0000-0000-0000-0000000000e1";
const E2 = "00000000-0000-0000-0000-0000000000e2";
const U1 = "00000000-0000-0000-0000-0000000000a1";
const jwt = (empresa) => ({ sub: U1, app_metadata: { empresa_id: empresa } });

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
async function falha(db, sql, params, padrao) {
  try {
    await db.query(sql, params);
  } catch (e) {
    assert.match(e.message, padrao);
    return;
  }
  assert.fail(`deveria falhar com ${padrao}: ${sql.slice(0, 80)}`);
}

const db = await novoBanco();
// o que a 0193 usa e o recorte do financeiro não traz
await db.exec(linhas("0033_config_fiscal.sql", 21, 51));
await db.exec(linhas("0031_contabilidade_nfe.sql", 41, 147));
await db.exec(linhas("0118_referencias_da_mesma_empresa.sql", 24, 62));
await db.exec(ler("0193_contabilidade_base.sql").replace(/notify pgrst.*$/gm, ""));
// idempotente: aplicar de novo não pode quebrar
await db.exec(ler("0193_contabilidade_base.sql").replace(/notify pgrst.*$/gm, ""));

await comoUsuario(db, null);
await db.exec(`
  insert into public.empresa (id, nome) values ('${E1}', 'Empresa Um'), ('${E2}', 'Empresa Dois');
`);

const PLANO = [
  { codigo: "1", nome: "ATIVO", natureza: "ativo", tipo: "sintetica", codigo_pai: null },
  { codigo: "1.1", nome: "Banco", natureza: "ativo", tipo: "analitica", codigo_pai: "1" },
  {
    codigo: "1.2",
    nome: "Pendente doc",
    natureza: "ativo",
    tipo: "analitica",
    codigo_pai: "1",
    funcao: "pendente_documentacao",
  },
  {
    codigo: "3.1",
    nome: "Capital",
    natureza: "patrimonio_liquido",
    tipo: "analitica",
    codigo_pai: null,
  },
  { codigo: "5", nome: "DESPESAS", natureza: "despesa", tipo: "sintetica", codigo_pai: null },
  { codigo: "5.1", nome: "Materiais", natureza: "despesa", tipo: "analitica", codigo_pai: "5" },
];

const conta = async (empresa, codigo) =>
  (
    await um(
      db,
      `select id from public.contabil_plano_conta where empresa_id = $1 and codigo = $2`,
      [empresa, codigo]
    )
  ).id;

const gravar = (empresa, itens) =>
  um(db, `select public.contabil_gravar_lancamentos($1, $2::jsonb) as r`, [
    empresa,
    JSON.stringify(itens),
  ]);

const evento = (origem_id, extra = {}) => ({
  origem: "sigo_financeiro",
  origem_id,
  tipo: "despesa",
  valor: 100,
  data: "2026-03-10",
  situacao_documento: "com_nota",
  ...extra,
});
const EV1 = "00000000-0000-0000-0000-000000000101";
const EV2 = "00000000-0000-0000-0000-000000000102";
const EV3 = "00000000-0000-0000-0000-000000000103";

await comoUsuario(db, jwt(E1));

await teste("importa o plano e resolve a conta-pai pelo código", async () => {
  const r = await um(db, `select public.contabil_importar_plano($1, $2::jsonb) as r`, [
    E1,
    JSON.stringify(PLANO),
  ]);
  assert.equal(r.r.contas, 6);
  const filho = await um(
    db,
    `select pai.codigo from public.contabil_plano_conta c join public.contabil_plano_conta pai on pai.id = c.conta_pai_id
      where c.empresa_id = $1 and c.codigo = '1.1'`,
    [E1]
  );
  assert.equal(filho.codigo, "1");
  // importar de novo atualiza, não duplica
  await um(db, `select public.contabil_importar_plano($1, $2::jsonb)`, [E1, JSON.stringify(PLANO)]);
  assert.equal(
    (
      await um(
        db,
        `select count(*)::int n from public.contabil_plano_conta where empresa_id = $1`,
        [E1]
      )
    ).n,
    6
  );
});

await teste("usuário de uma empresa não importa plano em outra", async () => {
  await falha(
    db,
    `select public.contabil_importar_plano($1, $2::jsonb)`,
    [E2, JSON.stringify(PLANO)],
    /Acesso negado/
  );
});

const banco = await conta(E1, "1.1");
const pend = await conta(E1, "1.2");
const capital = await conta(E1, "3.1");
const materiais = await conta(E1, "5.1");
const sintetica = await conta(E1, "5");

const lanc = (data, partidas, extra = {}) => ({ data, historico: "Teste", partidas, ...extra });
const D = (conta_id, valor) => ({ conta_id, natureza: "D", valor });
const C = (conta_id, valor) => ({ conta_id, natureza: "C", valor });

await teste("grava abertura e evento com lançamento", async () => {
  const r = await gravar(E1, [
    { lancamento: lanc("2026-01-01", [D(banco, 5000), C(capital, 5000)], { tipo: "abertura" }) },
    { evento: evento(EV1), lancamento: lanc("2026-03-10", [D(materiais, 100), C(banco, 100)]) },
  ]);
  assert.deepEqual(r.r, { eventos: 1, lancamentos: 2, estornos: 0 });
  assert.equal(
    (
      await um(db, `select count(*)::int n from public.contabil_partida where empresa_id = $1`, [
        E1,
      ])
    ).n,
    4
  );
});

await teste("lançamento que não fecha é recusado e nada fica gravado", async () => {
  const antes = (await um(db, `select count(*)::int n from public.contabil_lancamento`)).n;
  await falha(
    db,
    `select public.contabil_gravar_lancamentos($1, $2::jsonb)`,
    [
      E1,
      JSON.stringify([{ lancamento: lanc("2026-03-11", [D(materiais, 100), C(banco, 99.99)]) }]),
    ],
    /não fecha/
  );
  await falha(
    db,
    `select public.contabil_gravar_lancamentos($1, $2::jsonb)`,
    [E1, JSON.stringify([{ lancamento: lanc("2026-03-11", [D(materiais, 100)]) }])],
    /não fecha/
  );
  assert.equal((await um(db, `select count(*)::int n from public.contabil_lancamento`)).n, antes);
});

await teste("conta sintética e conta de outra empresa não recebem lançamento", async () => {
  await falha(
    db,
    `select public.contabil_gravar_lancamentos($1, $2::jsonb)`,
    [E1, JSON.stringify([{ lancamento: lanc("2026-03-11", [D(sintetica, 10), C(banco, 10)]) }])],
    /sintética/
  );
  await comoUsuario(db, jwt(E2));
  await um(db, `select public.contabil_importar_plano($1, $2::jsonb)`, [E2, JSON.stringify(PLANO)]);
  const bancoE2 = await conta(E2, "1.1");
  await falha(
    db,
    `select public.contabil_gravar_lancamentos($1, $2::jsonb)`,
    [E2, JSON.stringify([{ lancamento: lanc("2026-03-11", [D(materiais, 10), C(bancoE2, 10)]) }])],
    /não pertence à empresa/
  );
  await falha(
    db,
    `select public.contabil_gravar_lancamentos($1, '[]'::jsonb)`,
    [E1],
    /Acesso negado/
  );
  await comoUsuario(db, jwt(E1));
});

await teste("lançamento e partida não se alteram nem se apagam", async () => {
  await falha(
    db,
    `update public.contabil_partida set valor = 1 where empresa_id = $1`,
    [E1],
    /estorno/
  );
  await falha(db, `delete from public.contabil_lancamento where empresa_id = $1`, [E1], /estorno/);
});

await teste("regravar o evento estorna o anterior e lança o novo (saldo certo)", async () => {
  const r = await gravar(E1, [
    {
      evento: evento(EV1, { valor: 150 }),
      estornar_anteriores: true,
      lancamento: lanc("2026-03-10", [D(materiais, 150), C(banco, 150)]),
    },
  ]);
  assert.deepEqual(r.r, { eventos: 1, lancamentos: 1, estornos: 1 });
  const saldo = await um(
    db,
    `select sum(case natureza when 'D' then valor else -valor end)::float s from public.contabil_partida where conta_id = $1`,
    [materiais]
  );
  assert.equal(saldo.s, 150);
  assert.equal(
    (await um(db, `select count(*)::int n from public.contabil_evento where empresa_id = $1`, [E1]))
      .n,
    1
  );
  const v = await todos(
    db,
    `select estornado from public.contabil_partida_v where evento_id is not null and tipo = 'normal' order by valor`
  );
  assert.deepEqual(
    v.map((x) => x.estornado),
    [true, true, false, false]
  );
});

await teste("mês não fecha com pagamento sem documento; justificativa libera", async () => {
  await gravar(E1, [
    {
      evento: evento(EV2, { situacao_documento: "sem_documento" }),
      lancamento: lanc("2026-03-20", [D(pend, 100), C(banco, 100)]),
    },
  ]);
  await falha(
    db,
    `select public.contabil_fechar_periodo($1, '2026-03-15')`,
    [E1],
    /há 1 pagamento/
  );

  const ev = await um(db, `select id from public.contabil_evento where origem_id = $1`, [EV2]);
  await falha(
    db,
    `select public.contabil_justificar_pendencia($1, $2, 'curto')`,
    [E1, ev.id],
    /justificativa/
  );
  await um(db, `select public.contabil_justificar_pendencia($1, $2, $3, $4)`, [
    E1,
    ev.id,
    "Recibo extraviado pelo fornecedor",
    "Fulana",
  ]);
  const j = await um(
    db,
    `select autor_id, autor_nome from public.contabil_pendencia_justificativa where evento_id = $1`,
    [ev.id]
  );
  assert.equal(j.autor_id, U1);
  assert.equal(j.autor_nome, "Fulana");

  const r = await um(db, `select public.contabil_fechar_periodo($1, '2026-03-15') as r`, [E1]);
  assert.equal(r.r.status, "fechado");
  assert.equal(String(r.r.ano_mes).slice(0, 10), "2026-03-01");
});

await teste("mês fechado não recebe lançamento; ajuste vai para o mês aberto", async () => {
  await falha(
    db,
    `select public.contabil_gravar_lancamentos($1, $2::jsonb)`,
    [E1, JSON.stringify([{ lancamento: lanc("2026-03-25", [D(materiais, 10), C(banco, 10)]) }])],
    /está fechado/
  );
  // documento do EV2 chegou em abril: estorna na data de ajuste e relança na despesa
  await falha(
    db,
    `select public.contabil_gravar_lancamentos($1, $2::jsonb)`,
    [E1, JSON.stringify([{ evento: evento(EV2), estornar_anteriores: true }])],
    /data do ajuste/
  );
  const r = await gravar(E1, [
    {
      evento: evento(EV2),
      estornar_anteriores: true,
      data_ajuste: "2026-04-05",
      lancamento: lanc("2026-04-05", [D(materiais, 100), C(banco, 100)], { tipo: "ajuste" }),
    },
  ]);
  assert.equal(r.r.estornos, 1);
  const marco = await um(
    db,
    `select count(*)::int n from public.contabil_lancamento where empresa_id = $1 and data between '2026-03-01' and '2026-03-31'`,
    [E1]
  );
  assert.equal(marco.n, 4); // março ficou como estava
  const pendente = await um(
    db,
    `select coalesce(sum(case natureza when 'D' then valor else -valor end), 0)::float s from public.contabil_partida where conta_id = $1`,
    [pend]
  );
  assert.equal(pendente.s, 0);
});

await teste("reabrir exige motivo e libera o mês", async () => {
  await falha(db, `select public.contabil_reabrir_periodo($1, '2026-03-01', 'x')`, [E1], /motivo/);
  await um(
    db,
    `select public.contabil_reabrir_periodo($1, '2026-03-01', 'Nota lançada no mês errado')`,
    [E1]
  );
  await gravar(E1, [
    { evento: evento(EV3), lancamento: lanc("2026-03-28", [D(materiais, 10), C(banco, 10)]) },
  ]);
});

await teste("débitos = créditos no total geral", async () => {
  const t = await um(
    db,
    `select sum(valor) filter (where natureza = 'D')::float d, sum(valor) filter (where natureza = 'C')::float c
       from public.contabil_partida where empresa_id = $1`,
    [E1]
  );
  assert.equal(t.d, t.c);
});

await teste("RLS: cada empresa só enxerga o que é dela, e não grava direto no razão", async () => {
  await db.exec(`grant usage on schema public, auth to authenticated; set role authenticated;`);
  try {
    await comoUsuario(db, jwt(E2));
    assert.equal((await um(db, `select count(*)::int n from public.contabil_lancamento`)).n, 0);
    assert.equal((await um(db, `select count(*)::int n from public.contabil_partida_v`)).n, 0);
    assert.equal((await um(db, `select count(*)::int n from public.contabil_plano_conta`)).n, 6);
    await comoUsuario(db, jwt(E1));
    assert.ok((await um(db, `select count(*)::int n from public.contabil_partida_v`)).n > 0);
    await falha(
      db,
      `insert into public.contabil_lancamento (empresa_id, data, historico) values ($1, '2026-05-01', 'direto')`,
      [E1],
      /permission denied|row-level security/
    );
    await falha(
      db,
      `insert into public.contabil_plano_conta (empresa_id, codigo, nome, natureza, tipo) values ($1, '9', 'Outra', 'ativo', 'analitica')`,
      [E2],
      /row-level security/
    );
    // mapa apontando para conta de outra empresa é barrado
    const cat = await um(
      db,
      `insert into public.contabil_plano_conta (empresa_id, codigo, nome, natureza, tipo) values ($1, '1.9', 'Caixa', 'ativo', 'analitica') returning id`,
      [E1]
    );
    assert.ok(cat.id);
  } finally {
    await db.exec(`reset role;`);
  }
});

console.log(`\n${passou} testes passaram${process.exitCode ? " (com falhas)" : ""}`);
