// t0194 — Contabilidade por competência (migração 0194), no PGlite. Só dados inventados.
//   cd supabase/tests/financeiro && npm i --no-save @electric-sql/pglite
//   cd ../contabil && node t0194.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { novoBanco, um, comoUsuario, MIG } from "../financeiro/harness.mjs";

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
await db.exec(linhas("0033_config_fiscal.sql", 21, 51));
await db.exec(linhas("0031_contabilidade_nfe.sql", 41, 147));
await db.exec(linhas("0118_referencias_da_mesma_empresa.sql", 24, 62));
const semNotify = (f) => ler(f).replace(/notify pgrst.*$/gm, "");
await db.exec(semNotify("0193_contabilidade_base.sql"));

await comoUsuario(db, null);
await db.exec(
  `insert into public.empresa (id, nome) values ('${E1}', 'Empresa Um'), ('${E2}', 'Empresa Dois');`
);
const nova = async (sql, p) => (await um(db, `${sql} returning id`, p)).id;
const catReceita = await nova(
  `insert into public.categoria_financeira (empresa_id, nome, tipo) values ($1, 'Medições', 'Receita')`,
  [E1]
);
const catDespesa = await nova(
  `insert into public.categoria_financeira (empresa_id, nome, tipo) values ($1, 'Tarifas', 'Despesa')`,
  [E1]
);
const regra = async (cat) =>
  (
    await um(
      db,
      `select regra_documento r from public.contabil_mapa_categoria where categoria_id = $1`,
      [cat]
    )
  ).r;
await comoUsuario(db, jwt(E1));
for (const c of [catReceita, catDespesa])
  await db.query(
    `insert into public.contabil_mapa_categoria (empresa_id, categoria_id, regra_documento) values ($1, $2, 'nao_exige')`,
    [E1, c]
  );
const nota = (empresa, numero) =>
  nova(
    `insert into public.nota_fiscal_eletronica (empresa_id, tipo, numero, valor_total, data_emissao) values ($1, 'NFe_recebida', $2, 100, '2026-03-01')`,
    [empresa, numero]
  );

await db.exec(semNotify("0194_contabilidade_competencia.sql"));

await teste(
  "primeira aplicação troca a regra só das receitas; a segunda respeita a escolha",
  async () => {
    assert.equal(await regra(catReceita), "exige_nota");
    assert.equal(await regra(catDespesa), "nao_exige");
    await db.query(
      `update public.contabil_mapa_categoria set regra_documento = 'nao_exige' where categoria_id = $1`,
      [catReceita]
    );
    await db.exec(semNotify("0194_contabilidade_competencia.sql"));
    assert.equal(await regra(catReceita), "nao_exige");
  }
);

const PLANO = [
  { codigo: "1.1", nome: "Banco", natureza: "ativo", tipo: "analitica" },
  { codigo: "1.2", nome: "Clientes", natureza: "ativo", tipo: "analitica", funcao: "clientes" },
  {
    codigo: "2.1",
    nome: "Fornecedores",
    natureza: "passivo",
    tipo: "analitica",
    funcao: "fornecedores",
  },
  {
    codigo: "2.9",
    nome: "A identificar",
    natureza: "passivo",
    tipo: "analitica",
    funcao: "recebimento_a_identificar",
  },
  { codigo: "3.1", nome: "Capital", natureza: "patrimonio_liquido", tipo: "analitica" },
  { codigo: "5.1", nome: "Materiais", natureza: "despesa", tipo: "analitica" },
];
await um(db, `select public.contabil_importar_plano($1, $2::jsonb)`, [E1, JSON.stringify(PLANO)]);
const conta = async (codigo) =>
  (
    await um(
      db,
      `select id from public.contabil_plano_conta where empresa_id = $1 and codigo = $2`,
      [E1, codigo]
    )
  ).id;
const [banco, clientes, fornec, identificar, capital, materiais] = await Promise.all(
  ["1.1", "1.2", "2.1", "2.9", "3.1", "5.1"].map(conta)
);
const D = (conta_id, valor) => ({ conta_id, natureza: "D", valor });
const C = (conta_id, valor) => ({ conta_id, natureza: "C", valor });
const lanc = (data, partidas, extra = {}) => ({ data, historico: "Teste", partidas, ...extra });
const SQL_GRAVAR = `select public.contabil_gravar_lancamentos($1, $2::jsonb) as r`;
const gravar = (itens) => um(db, SQL_GRAVAR, [E1, JSON.stringify(itens)]);
const saldo = async (c) =>
  (
    await um(
      db,
      `select coalesce(sum(case natureza when 'D' then valor else -valor end), 0)::float s from public.contabil_partida where conta_id = $1`,
      [c]
    )
  ).s;
const idEvento = async (origem_id) =>
  (await um(db, `select id from public.contabil_evento where origem_id = $1`, [origem_id])).id;
const PG = "00000000-0000-0000-0000-000000000201";
const RC = "00000000-0000-0000-0000-000000000202";
const n1 = await nota(E1, "1");

await teste("nota lança o custo na emissão e o pagamento baixa o fornecedor", async () => {
  await gravar([
    {
      evento: {
        origem: "sigo_nota",
        origem_id: n1,
        tipo: "nota_recebida",
        valor: 100,
        data: "2026-03-01",
        situacao_documento: "com_nota",
      },
      lancamento: lanc("2026-03-01", [D(materiais, 100), C(fornec, 100)]),
    },
    {
      evento: {
        origem: "sigo_financeiro",
        origem_id: PG,
        tipo: "despesa",
        valor: 100,
        data: "2026-04-10",
        situacao_documento: "com_nota",
      },
      lancamento: lanc("2026-04-10", [D(fornec, 100), C(banco, 100)]),
    },
  ]);
  assert.equal(await saldo(materiais), 100);
  assert.equal(await saldo(fornec), 0);
});

await teste("vincular a mesma nota de novo atualiza (upsert da tela funciona)", async () => {
  const ev = await idEvento(PG);
  const sql = `insert into public.contabil_vinculo_documento (empresa_id, evento_id, tipo, nota_id, valor)
    values ($1, $2, 'nota', $3, $4) on conflict (evento_id, nota_id) do update set valor = excluded.valor`;
  await db.query(sql, [E1, ev, n1, 60]);
  await db.query(sql, [E1, ev, n1, 100]);
  // dois "outros documentos" no mesmo pagamento continuam permitidos
  for (const d of ["recibo", "contrato"])
    await db.query(
      `insert into public.contabil_vinculo_documento (empresa_id, evento_id, tipo, descricao, valor) values ($1, $2, 'outro', $3, 10)`,
      [E1, ev, d]
    );
  const r = await um(
    db,
    `select count(*)::int n, max(valor)::float v from public.contabil_vinculo_documento where evento_id = $1`,
    [ev]
  );
  assert.deepEqual(r, { n: 3, v: 100 });
});

await teste("recebimento sem nota trava o mês; a decisão da pessoa fica gravada", async () => {
  const ev = {
    origem: "sigo_financeiro",
    origem_id: RC,
    tipo: "receita",
    valor: 500,
    data: "2026-05-04",
  };
  await gravar([
    {
      evento: { ...ev, situacao_documento: "sem_documento" },
      lancamento: lanc("2026-05-04", [D(banco, 500), C(identificar, 500)]),
    },
  ]);
  await falha(db, `select public.contabil_fechar_periodo($1, '2026-05-01')`, [E1], /recebimento/);
  const id = await idEvento(RC);
  const definir = `select public.contabil_definir_recebimento($1, $2, $3)`;
  await falha(db, definir, [E1, id, "outro"], /inválido/);
  await falha(db, definir, [E1, await idEvento(PG), "receita"], /não encontrado/);
  await falha(db, definir, [E2, id, "receita"], /Acesso negado/);
  await um(db, definir, [E1, id, "saldo_anterior"]);
  await gravar([
    {
      evento: { ...ev, situacao_documento: "justificado" },
      estornar_anteriores: true,
      lancamento: lanc("2026-05-04", [D(banco, 500), C(clientes, 500)]),
    },
  ]);
  const g = await um(
    db,
    `select recebimento_destino d, recebimento_por p from public.contabil_evento where id = $1`,
    [id]
  );
  assert.deepEqual(g, { d: "saldo_anterior", p: U1 }); // regravar o evento não apaga a decisão
  assert.equal(await saldo(identificar), 0);
  await um(db, `select public.contabil_fechar_periodo($1, '2026-05-01')`, [E1]);
});

await teste(
  "abertura: uma só; desfazer exige motivo e mês aberto; depois grava outra",
  async () => {
    const abertura = [
      { lancamento: lanc("2026-01-01", [D(clientes, 900), C(capital, 900)], { tipo: "abertura" }) },
    ];
    await gravar(abertura);
    await falha(db, SQL_GRAVAR, [E1, JSON.stringify(abertura)], /já foram gravados/);
    const desfazer = `select public.contabil_desfazer_abertura($1, $2) as r`;
    await falha(db, desfazer, [E1, "erro"], /motivo/);
    await falha(db, desfazer, [E1, "Valor de clientes digitado errado"], /mês fechado/);
    await um(
      db,
      `select public.contabil_reabrir_periodo($1, '2026-05-01', 'Corrigir a abertura')`,
      [E1]
    );
    await falha(db, desfazer, [E2, "Valor de clientes digitado errado"], /Acesso negado/);
    assert.equal(
      (await um(db, desfazer, [E1, "Valor de clientes digitado errado"])).r.estornados,
      1
    );
    assert.equal(await saldo(capital), 0);
    await falha(db, desfazer, [E1, "Valor de clientes digitado errado"], /Não há saldos/);
    await gravar(abertura);
    assert.equal(await saldo(capital), -900);
  }
);

await teste("parcelas da mesma despesa são eventos separados; regravar não duplica", async () => {
  const origem_id = "00000000-0000-0000-0000-000000000203";
  const parcela = (n, tipo) => ({
    evento: {
      origem: "sigo_financeiro",
      origem_id,
      origem_parcela: n,
      tipo,
      valor: 10,
      data: `2026-0${5 + n}-10`,
      situacao_documento: "nao_exige",
    },
  });
  const itens = [parcela(1, "despesa"), parcela(2, "despesa"), parcela(3, "imposto_retido")];
  await gravar(itens);
  await gravar(itens);
  const r = await um(
    db,
    `select count(*)::int n from public.contabil_evento where origem_id = $1`,
    [origem_id]
  );
  assert.equal(r.n, 3);
});

await teste("tratamento da nota: só da própria empresa", async () => {
  await comoUsuario(db, null);
  const n2 = await nota(E2, "2");
  await db.exec(`grant usage on schema public, auth to authenticated;
    grant select on public.nota_fiscal_eletronica, public.categoria_financeira to authenticated;
    set role authenticated;`);
  try {
    await comoUsuario(db, jwt(E1));
    const sql = `insert into public.contabil_nota_tratamento (empresa_id, nota_id, lancar) values ($1, $2, false)
      on conflict (empresa_id, nota_id) do update set lancar = excluded.lancar`;
    await db.query(sql, [E1, n1]);
    await db.query(sql, [E1, n1]);
    await falha(db, sql, [E2, n2], /row-level security/);
    await falha(db, sql, [E1, n2], /./);
    await comoUsuario(db, jwt(E2));
    assert.equal(
      (await um(db, `select count(*)::int n from public.contabil_nota_tratamento`)).n,
      0
    );
  } finally {
    await db.exec(`reset role;`);
  }
});

console.log(`\n${passou} testes passaram${process.exitCode ? " (com falhas)" : ""}`);
