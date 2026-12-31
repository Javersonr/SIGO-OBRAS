// 0199, o escritório: lançar e anular laudos e datas, os dados do equipamento, quem inspeciona, ligar e desligar, as telas
// dos guias, os avisos da tarde, a rotina e as permissões. O que chega do celular: t0199-guias.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import {
  agora,
  cenario,
  dia,
  documento,
  enviar,
  equipar,
  fila,
  guia,
  limparFila,
  noPassado,
  novoBanco,
  novoId,
  problemaDoGuia,
  reaplicar,
  recusa,
  registro,
  rpc,
  situacao,
  srv,
  todos,
  um,
} from "./banco.mjs";

const db = await novoBanco();
await reaplicar(db); // aplicar de novo não pode quebrar
// o teste escolhe que dia é hoje
await db.exec(`create or replace function public._cam_hoje() returns date language sql stable set search_path = public as $$
  select coalesce(nullif(current_setting('teste.hoje', true), '')::date, public._cam_dia(now())) $$`);
const hojeEh = (d) => db.query("select set_config('teste.hoje', $1, false)", [d]);

let c;
beforeEach(async () => {
  c = await cenario(db);
  await limparFila(db);
});
afterEach(() => hojeEh(""));
after(() => db.close());

const NOVE = ["10.24", "10.27", "10.28", "10.56", "10.57", "10.58", "10.61", "10.64", "10.65"];
const LAUDOS = ["laudo_munck", "laudo_cesto", "laudo_escada"];
const SEMPRE = ["revisao_veiculo", "oleo_filtros", "licenciamento"];
const br = (d) => d.split("-").reverse().join("/");

const ligar = (sim = true) => rpc(db, c.sst, "cam_guias_ligar", [c.e1, sim]);
const guias = (mes = dia(), sessao = c.sst) => rpc(db, sessao, "cam_guias", [c.e1, mes]);
const lancar = (tipo, dados, sessao = c.sst, caminhao = c.c1) =>
  rpc(db, sessao, "cam_documento_lancar", [caminhao, tipo, dados]);
const marcar = (id, tipo, dados = {}, sessao = c.sst) =>
  rpc(db, sessao, "cam_documento_registrar", [id, tipo, dados]);
const documentos = (caminhao = c.c1) => rpc(db, c.ver, "cam_documentos", [caminhao]);
const salvar = (dados, sessao = c.sst, caminhao = c.c1) =>
  rpc(db, sessao, "cam_equipamento_salvar", [caminhao, dados]);
const equipe = (pessoas, sessao = c.sst) =>
  rpc(db, sessao, "cam_equipe_salvar", [
    c.e1,
    pessoas.map(([funcionario_id, papel]) => ({ funcionario_id, papel })),
  ]);
const doCaminhao = async (id = c.c1, mes) => (await guias(mes)).caminhoes.find((x) => x.id === id);
const controle = async (chave, id = c.c1) =>
  (await doCaminhao(id)).controles.find((x) => x.chave === chave);
const doSistema = async (caminhao = c.c1) => {
  const r = {};
  for (const p of await todos(
    db,
    "select id, item_chave from public.cam_problema where caminhao_id = $1 and origem = 'documento' order by ordem",
    [caminhao]
  ))
    r[p.item_chave.replace("doc:", "")] = { id: p.id, ...(await situacao(db, p.id)) };
  return r;
};
const abertos = async (caminhao) =>
  Object.entries(await doSistema(caminhao))
    .filter(([, s]) => s.situacao !== "fechado")
    .map(([chave]) => chave);
/** Tudo em dia: o equipamento, os laudos e as datas dos dois caminhões. Devolve os ids do Caminhão 1. */
async function emDia() {
  await equipar(db, c.sst, c.c1);
  await salvar({ ano_fabricacao: Number(dia().slice(0, 4)) - 5 }, c.sst, c.c2);
  const ids = {};
  for (const tipo of [...LAUDOS, "revisao_munck", ...SEMPRE])
    ids[tipo] = await documento(db, c.sst, c.c1, tipo);
  for (const tipo of SEMPRE) await documento(db, c.sst, c.c2, tipo);
  return ids;
}
const laudo = (extra) => ({
  dia: dia(-10),
  responsavel: "Engenheira de Teste",
  registro: "REG-1",
  aprovado: true,
  testes: NOVE,
  arquivo_ref: `laudos/${c.e1}/laudo.pdf`,
  ...extra,
});

// ─── Quem pode o quê ────────────────────────────────────────────────────────

test("permissões em conjunto: nenhuma função interna ou de servidor para a tela, nenhuma tabela aberta", async () => {
  const f = await todos(
    db,
    `select p.proname as nome, p.prosecdef as definer, p.proconfig::text as config,
            has_function_privilege('anon', p.oid, 'execute') as anon,
            has_function_privilege('authenticated', p.oid, 'execute') as tela,
            has_function_privilege('service_role', p.oid, 'execute') as servidor
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and (p.proname like 'cam\\_%' or p.proname like '\\_cam\\_%')`
  );
  for (const x of f) {
    assert.deepEqual([x.anon, x.servidor], [false, true], x.nome);
    if (x.nome.startsWith("_cam_")) assert.equal(x.tela, false, x.nome);
    assert.match(x.config ?? "", /search_path=public/, x.nome);
  }
  const daTela = f.filter((x) => x.tela).map((x) => x.nome);
  for (const nome of ["cam_controles_rodar", "cam_receber", "cam_baixar", "cam_avisos_tarde"])
    assert.ok(f.some((x) => x.nome === nome) && !daTela.includes(nome), nome);
  for (const nome of [
    "cam_guias",
    "cam_guia_ver",
    "cam_guias_ligar",
    "cam_documentos",
    "cam_documento_lancar",
    "cam_documento_registrar",
    "cam_equipamento_salvar",
    "cam_equipe_salvar",
    "cam_cadastro",
    "cam_relatorio_mes",
    "cam_laudos",
    "cam_laudo_ver",
    "cam_laudo_anotar",
    "cam_manutencoes",
    "cam_manutencao_enviar",
    "cam_manutencao_voltou",
    "cam_manutencao_cancelar",
    "cam_manutencao_anexar",
    "cam_manutencao_laudos",
  ])
    assert.ok(daTela.includes(nome), nome);
  // as 25 da 0196, as 8 da 0199, as 3 dos laudos (0207), as 5 do envio para manutenção (0211) e a do laudo novo (0215)
  assert.equal(daTela.length, 42);

  const abertas = await todos(
    db,
    `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join (values ('anon'),('authenticated')) p(papel)
      where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'cam\\_%'
        and (not c.relrowsecurity or has_table_privilege(p.papel, c.oid, 'select,insert,update,delete,truncate'))`
  );
  assert.deepEqual(abertas, []);
  await recusa(rpc(db, c.admin, "cam_controles_rodar"), /permission denied/);
});

test("quem só vê lê e não grava; sem permissão não lê; uma empresa não alcança a outra", async () => {
  const id = await documento(db, c.sst, c.c1, "laudo_munck");
  const g = await guia(db, c.c1);
  await enviar(db, c.cel, g);
  const leem = [
    ["cam_guias", [c.e1, dia()]],
    ["cam_guia_ver", [g.id]],
    ["cam_documentos", [c.c1]],
  ];
  const gravam = [
    ["cam_guias_ligar", [c.e1, true]],
    ["cam_documento_lancar", [c.c1, "laudo_munck", laudo()]],
    ["cam_documento_registrar", [id, "copia", { dia: dia() }]],
    ["cam_equipamento_salvar", [c.c1, { munck_ano: 2020 }]],
    ["cam_equipe_salvar", [c.e1, []]],
  ];
  const semPermissao = /não tem permissão para isso em Caminhões/;
  for (const [nome, args] of leem) {
    assert.ok(await rpc(db, c.ver, nome, args), nome);
    assert.ok(await rpc(db, c.gestor, nome, args), nome);
    await recusa(rpc(db, c.nada, nome, args), semPermissao);
    await recusa(rpc(db, c.admin2, nome, args), /de outra empresa/);
  }
  for (const [nome, args] of gravam) {
    await recusa(rpc(db, c.ver, nome, args), semPermissao);
    await recusa(rpc(db, c.nada, nome, args), semPermissao);
    await recusa(rpc(db, c.admin2, nome, args), /de outra empresa/);
  }
  for (const [nome, args] of [
    ["cam_guia_ver", [novoId()]],
    ["cam_documentos", [novoId()]],
    ["cam_documento_registrar", [novoId(), "copia", {}]],
    ["cam_documento_lancar", [novoId(), "laudo_munck", {}]],
  ])
    await recusa(rpc(db, c.sst, nome, args), /de outra empresa/);
  // quem só vê não recebe a lista de funcionários
  const visto = await guias(dia(), c.ver);
  assert.deepEqual([visto.posso_editar, visto.funcionarios], [false, []]);
  // o gestor cadastrado grava, mesmo sem a permissão marcada
  assert.deepEqual(await marcar(id, "copia", { dia: dia() }, c.gestor), { ok: true });
});

// ─── Lançar ─────────────────────────────────────────────────────────────────

test("lançar um laudo: cada coisa que falta tem a sua frase", async () => {
  const maximo = br(
    (await um(db, "select (($1::date + interval '1 year')::date)::text as d", [dia(-10)])).d
  );
  const casos = [
    [{ arquivo_ref: null }, /^Escolha o arquivo do laudo\.$/],
    [{ arquivo_ref: `laudos/${c.e2}/laudo.pdf` }, /não foi enviado para o lugar certo/],
    [{ arquivo_ref: `inspecoes/${c.e1}/laudo.pdf` }, /não foi enviado para o lugar certo/],
    [{ dia: null }, /^Escreva o dia do laudo, até hoje\.$/],
    [{ dia: dia(1) }, /^Escreva o dia do laudo, até hoje\.$/],
    [{ dia: "0026-12-01" }, /^Escreva o dia do laudo, até hoje\.$/],
    [{ dia: "-infinity" }, /^Escreva o dia do laudo, até hoje\.$/],
    [{ validade: dia(-11) }, `O laudo vale no máximo um ano: até ${maximo}.`],
    [{ validade: dia(500) }, `O laudo vale no máximo um ano: até ${maximo}.`],
    [{ validade: "infinity" }, `O laudo vale no máximo um ano: até ${maximo}.`],
    [{ responsavel: "  " }, /^Escreva o nome do engenheiro\.$/],
    [{ registro: "" }, /^Escreva o registro do engenheiro\.$/],
    [{ aprovado: null }, /^Diga se foi aprovado ou reprovado\.$/],
    [{ testes: ["10.24", "10.01"] }, /^Teste desconhecido/],
  ];
  for (const [extra, frase] of casos)
    await recusa(
      lancar("laudo_munck", laudo(extra)),
      frase instanceof RegExp ? frase : new RegExp(`^${frase.replace(/\./g, "\\.")}$`)
    );
  await recusa(lancar("laudo_do_guincho", laudo()), /^Documento desconhecido\.$/);
  await recusa(lancar(null, laudo()), /^Documento desconhecido\.$/);
  await recusa(lancar("laudo_munck", laudo(), c.sst, c.c2), /este caminhão não tem munck/);
  await recusa(lancar("laudo_cesto", laudo(), c.sst, c.c2), /este caminhão não tem cesto/);
  await recusa(lancar("laudo_escada", laudo(), c.sst, c.c2), /este caminhão não tem escada/);
  const { id } = await um(
    db,
    "insert into public.caminhao (empresa_id, placa) values ($1, 'DDD4D44') returning id",
    [c.e1]
  );
  await recusa(lancar("licenciamento", { validade: dia(9) }, c.sst, id), /Faça primeiro a ficha/);
  assert.deepEqual(await documentos(), []);
});

test("lançar revisão, óleo e licenciamento: cada coisa que falta tem a sua frase", async () => {
  const foto = `laudos/${c.e1}/etiqueta.jpg`;
  const casos = [
    ["revisao_munck", { validade: dia(90) }, /^Escreva o dia em que foi feito, até hoje\.$/],
    ["revisao_munck", { dia: dia() }, /^Escreva quando é a próxima: o dia, as horas ou os dois\.$/],
    ["revisao_munck", { dia: dia(), proximo_km: 900 }, /o dia, as horas ou os dois/],
    ["revisao_munck", { dia: dia(), proximo_horimetro: 0 }, /^Confira as horas da próxima\.$/],
    ["revisao_veiculo", { dia: dia() }, /^Escreva quando é a próxima: o dia, a KM ou os dois\.$/],
    ["revisao_veiculo", { dia: dia(), proximo_km: -5 }, /^Confira a KM da próxima\.$/],
    ["revisao_veiculo", { dia: dia(), proximo_km: "NaN" }, /^Confira a KM da próxima\.$/],
    [
      "revisao_veiculo",
      { dia: dia(), proximo_km: 900, km: -1 },
      /^Confira a KM do dia em que foi feito\.$/,
    ],
    ["revisao_veiculo", { dia: dia(), validade: dia() }, /^A próxima tem de ser depois do dia/],
    ["revisao_veiculo", { dia: dia(), validade: "2226-01-01" }, /^Confira o ano da data\.$/],
    ["oleo_filtros", { dia: dia(), proximo_km: 9000 }, /^Ponha a foto da etiqueta da troca\.$/],
    ["oleo_filtros", { dia: dia(), arquivo_ref: foto }, /a KM ou os dois/],
    ["licenciamento", {}, /^Escreva até quando ele vale\.$/],
    ["licenciamento", { validade: "0027-01-01" }, /^Confira o ano da data\.$/],
    ["licenciamento", { validade: "infinity" }, /^Confira o ano da data\.$/],
  ];
  for (const [tipo, dados, frase] of casos) await recusa(lancar(tipo, dados), frase);
  // só a KM ou só as horas, sem o sistema saber quanto é hoje: nunca ia vencer
  const horas = { dia: dia(), proximo_horimetro: 500 };
  const km = { dia: dia(), proximo_km: 9000, arquivo_ref: foto };
  await recusa(
    lancar("revisao_munck", horas),
    /ou ponha antes as horas do munck em Dados do equip/
  );
  for (const atual of [null, 0]) {
    await db.query("update public.caminhao set km_atual = $2 where id = $1", [c.c1, atual]);
    for (const tipo of ["revisao_veiculo", "oleo_filtros"])
      await recusa(lancar(tipo, km), /^Escreva também o dia da próxima: o sistema ainda não sabe/);
  }
  assert.deepEqual(await documentos(), []);
  await lancar("oleo_filtros", { ...km, km: 4000 });
  await lancar("revisao_veiculo", { ...km, validade: dia(90) });
  await salvar({ horimetro: 0 });
  await lancar("revisao_munck", horas);
  assert.equal((await documentos()).length, 3);
});

test("o que foi lançado, campo por campo: o laudo vale um ano, e o que não é do tipo não entra", async () => {
  const { id } = await lancar(
    "laudo_munck",
    laudo({ testes: ["10.65", "10.24", "10.24"], observacao: " Trocar  a   placa ", proximo_km: 5 })
  );
  const um_ano = (
    await um(db, "select (($1::date + interval '1 year')::date)::text as d", [dia(-10)])
  ).d;
  const [d, ...resto] = await documentos();
  assert.deepEqual(resto, []);
  assert.ok(Date.now() - new Date(d.em) < 60e3);
  assert.deepEqual(d, {
    id,
    tipo: "laudo_munck",
    nome: "Laudo do munck",
    dia: dia(-10),
    validade: um_ano,
    km: null,
    proximo_km: null,
    horimetro: null,
    proximo_horimetro: null,
    responsavel: "Engenheira de Teste",
    registro: "REG-1",
    aprovado: true,
    testes: ["10.24", "10.65"],
    arquivo_ref: `laudos/${c.e1}/laudo.pdf`,
    observacao: "Trocar a placa",
    por: "Rita da Segurança",
    em: d.em,
    entrega: null,
    copia: null,
    anulado: null,
  });
  await lancar("revisao_munck", {
    dia: dia(),
    horimetro: 100.5,
    proximo_horimetro: 350,
    aprovado: false,
  });
  await lancar("licenciamento", { validade: dia(200) }); // sem dia: hoje
  const de = Object.fromEntries((await documentos()).map((x) => [x.tipo, x]));
  assert.deepEqual(
    [de.revisao_munck.horimetro, de.revisao_munck.proximo_horimetro, de.revisao_munck.validade],
    [100.5, 350, null]
  );
  assert.deepEqual([de.revisao_munck.aprovado, de.revisao_munck.testes], [null, []]);
  assert.deepEqual([de.licenciamento.dia, de.licenciamento.validade], [dia(), dia(200)]);
  // o mais novo na frente
  assert.deepEqual(
    (await documentos()).map((x) => x.tipo),
    ["licenciamento", "revisao_munck", "laudo_munck"]
  );
  await recusa(db.query("update public.cam_documento set dia = dia"), /não pode ser alterado/);
  await recusa(db.query("delete from public.cam_documento"), /não pode ser apagado/);
});

test("lançar o laudo solta o munck na hora, com o nome de quem lançou; o mais antigo não muda nada", async () => {
  await ligar();
  assert.equal((await doSistema()).laudo_munck.parado, true);
  await limparFila(db);
  await lancar("laudo_munck", laudo());
  const s = (await doSistema()).laudo_munck;
  assert.deepEqual(
    [s.situacao, s.fechado_como, s.decidido_por],
    ["fechado", "conserto", "Rita da Segurança"]
  );
  const [aviso] = await fila(db);
  assert.match(
    aviso.texto,
    /^Caminhão 1: .*\nLaudo do munck: Laudo de .*, vale até .*, por Rita da Segurança\./
  );

  await lancar("laudo_munck", laudo({ dia: dia(-60), aprovado: false }));
  assert.equal((await controle("laudo_munck")).situacao, "em_dia");
  // um reprovado mais novo para de novo, em outro problema
  await lancar("laudo_munck", laudo({ dia: dia(-1), aprovado: false }));
  assert.equal((await controle("laudo_munck")).texto, `Laudo do munck reprovado em ${br(dia(-1))}`);
  assert.equal((await doSistema()).laudo_munck.parado, true);
  // sem um teste, diz qual falta
  await lancar("laudo_munck", laudo({ dia: dia(), testes: NOVE.slice(1) }));
  const k = await controle("laudo_munck");
  assert.deepEqual([k.situacao, k.para], ["incompleto", true]);
  assert.match(k.texto, /^O laudo do munck não traz: Limitador de momento/);
});

// ─── Entregue, cópia e anulado ──────────────────────────────────────────────

test("entrega e cópia: o que falta tem a sua frase, vale a última, e aparecem no laudo e na lista", async () => {
  const id = await documento(db, c.sst, c.c1, "laudo_munck", { dia: dia(-10) });
  const outra = `Confira o dia: de ${br(dia(-10))} até hoje.`;
  await recusa(marcar(id, "carimbo"), /^Registro desconhecido\.$/);
  await recusa(marcar(id, null), /^Registro desconhecido\.$/);
  await recusa(marcar(id, "entrega", { dia: dia() }), /^Escreva quem recebeu\.$/);
  for (const d of [dia(-11), dia(1), "infinity"])
    await recusa(marcar(id, "entrega", { dia: d, quem: "Ana" }), new RegExp(`^${outra}$`));
  await recusa(marcar(id, "copia", { dia: dia(1) }), new RegExp(`^${outra}$`));
  const revisao = await documento(db, c.sst, c.c1, "revisao_munck");
  await recusa(marcar(revisao, "copia"), /^Só o laudo tem entrega e cópia no caminhão\.$/);

  assert.deepEqual(await marcar(id, "entrega", { dia: dia(-9), quem: "Ana" }), { ok: true });
  await marcar(id, "entrega", { dia: dia(-8), quem: " Bia da concessionária " });
  await marcar(id, "copia", { quem: "ignorado" }); // sem dia: hoje
  const entrega = { dia: dia(-8), quem: "Bia da concessionária" };
  const d = (await documentos()).find((x) => x.id === id);
  assert.deepEqual([d.entrega, d.copia, d.anulado], [entrega, { dia: dia() }, null]);
  const k = await controle("laudo_munck");
  assert.deepEqual([k.documento_id, k.entrega, k.copia], [id, entrega, { dia: dia() }]);
});

test("anular pede o motivo, tira o documento da conta, volta a parar e não se faz duas vezes", async () => {
  await documento(db, c.sst, c.c1, "laudo_munck", { dia: dia(-300) });
  const id = await documento(db, c.sst, c.c1, "laudo_munck");
  await ligar();
  assert.equal((await doSistema()).laudo_munck, undefined);
  await recusa(marcar(id, "anulado", { motivo: " " }), /^Escreva por que está anulando\.$/);
  await marcar(id, "anulado", { motivo: "Era de outro caminhão" });
  const d = (await documentos()).find((x) => x.id === id);
  assert.ok(Date.now() - new Date(d.anulado.em) < 60e3);
  assert.deepEqual(d.anulado, {
    motivo: "Era de outro caminhão",
    por: "Rita da Segurança",
    em: d.anulado.em,
  });
  // volta a valer o de antes, que ainda está no prazo
  const [, antigo] = await documentos();
  assert.equal((await controle("laudo_munck")).documento_id, antigo.id);
  await limparFila(db);
  await marcar(antigo.id, "anulado", { motivo: "Engano" });
  assert.equal((await controle("laudo_munck")).texto, "Falta o laudo do munck");
  assert.equal((await doSistema()).laudo_munck.parado, true);
  assert.match(
    (await fila(db))[0].texto,
    /^Caminhão 1: munck e cesto parados\.\nLaudo do munck: Falta o laudo\./
  );
  for (const [tipo, dados] of [
    ["anulado", { motivo: "de novo" }],
    ["entrega", { quem: "Ana" }],
    ["copia", {}],
  ])
    await recusa(marcar(id, tipo, dados), /^Este documento já foi anulado\. Atualize a tela\.$/);
});

// ─── O equipamento ──────────────────────────────────────────────────────────

test("equipamento: só muda o que veio, vazio apaga, e o horímetro guarda o dia", async () => {
  const ficha = async () => (await doCaminhao()).ficha;
  assert.deepEqual(
    await salvar({ munck_fabricante: " Fábrica  X ", munck_ano: 2015, horimetro: 1250.5 }),
    {
      ok: true,
    }
  );
  let f = await ficha();
  assert.deepEqual(
    [f.munck_fabricante, f.munck_ano, f.horimetro, f.horimetro_em, f.controle_remoto, f.leve],
    ["Fábrica X", 2015, 1250.5, dia(), null, false]
  );
  assert.deepEqual([f.apelido, f.tem_munck, f.alterado_por], ["Caminhão 1", true, "sst@um.test"]);
  await db.query("update public.cam_ficha set horimetro_em = $2 where caminhao_id = $1", [
    c.c1,
    dia(-5),
  ]);
  await salvar({
    controle_remoto: false,
    munck_ano: null,
    munck_fabricante: "",
    munck_capacidade: 12.5,
    leve: true,
  });
  f = await ficha();
  assert.deepEqual(
    [f.controle_remoto, f.munck_ano, f.munck_fabricante, f.munck_capacidade, f.leve],
    [false, null, null, 12.5, true]
  );
  assert.deepEqual([f.horimetro, f.horimetro_em], [1250.5, dia(-5)]); // as horas não vieram
  await salvar({ horimetro: null, leve: null });
  f = await ficha();
  assert.deepEqual([f.horimetro, f.horimetro_em, f.leve], [null, null, false]);
  // salvar a ficha não apaga o equipamento
  await rpc(db, c.sst, "cam_salvar_ficha", [c.c1, { apelido: "Caminhão 1", tem_munck: true }]);
  assert.equal((await ficha()).munck_capacidade, 12.5);
});

test("equipamento: número errado tem a sua frase, e nada fica pela metade", async () => {
  const ano = Number(dia().slice(0, 4));
  for (const [campo, de] of Object.entries({
    ano_fabricacao: "do caminhão",
    munck_ano: "do munck",
    cesto_ano: "do cesto",
    escada_ano: "da escada",
    cabine_ano: "da cabine da turma",
  }))
    for (const valor of [1949, ano + 1, 26, 2015.5, "dois mil"])
      await recusa(
        salvar({ munck_serie: "não pode ficar", [campo]: valor }),
        new RegExp(`^Confira o ano ${de}: de 1950 até ${ano}\\.$`)
      );
  for (const [campo, valores, frase] of [
    ["horimetro", [-1, 1e7, "muitas"], /^Confira as horas do relógio do munck\.$/],
    ["munck_capacidade", [0, 201, "NaN"], /^Confira a capacidade do munck, em toneladas\.$/],
    ["cabine_lugares", [0, 51, 2.5], /^Confira quantas pessoas cabem na cabine da turma\.$/],
  ])
    for (const valor of valores) await recusa(salvar({ [campo]: valor }), frase);
  await recusa(salvar({ munck_ano: 2015, apelido: "Outro" }), /^Campo desconhecido: apelido$/);
  await recusa(salvar({ empresa_id: c.e2 }), /^Campo desconhecido/);
  assert.deepEqual(
    [(await doCaminhao()).ficha.munck_serie, (await doCaminhao()).ficha.munck_ano],
    [null, null]
  );
  const { id } = await um(
    db,
    "insert into public.caminhao (empresa_id, placa) values ($1, 'DDD4D44') returning id",
    [c.e1]
  );
  await recusa(
    salvar({ ano_fabricacao: 2020 }, c.sst, id),
    /^Faça primeiro a ficha deste caminhão/
  );
});

test("equipamento: a resposta que faltava fecha o aviso do Sistema, e a cabine fora do documento para", async () => {
  await rpc(db, c.sst, "cam_salvar_ficha", [c.c2, { apelido: "Caminhão 2", tem_cabine: true }]);
  await emDia();
  await ligar();
  assert.deepEqual(await abertos(c.c2), ["cabine_documento"]);
  assert.equal((await doSistema(c.c2)).cabine_documento.parado, false);
  await limparFila(db);
  await salvar({ cabine_no_documento: false }, c.sst, c.c2);
  assert.equal((await doSistema(c.c2)).cabine_documento.parado, true);
  assert.match(
    (await fila(db))[0].texto,
    /^Caminhão 2: parado\.\nCabine da turma: Não está no documento/
  );
  await salvar({ cabine_no_documento: true, cabine_lugares: 6 }, c.sst, c.c2);
  assert.deepEqual(await abertos(c.c2), []);
  assert.equal(
    (await controle("cabine_documento", c.c2)).texto,
    "Está no documento do caminhão, com 6 lugares"
  );
});

// ─── Quem inspeciona ────────────────────────────────────────────────────────

test("equipe: a lista inteira troca, tira e muda de função, e sai igual no cadastro e nos guias", async () => {
  assert.deepEqual([(await guias()).equipe, (await guias()).tecnicos], [[], []]);
  assert.deepEqual(
    await equipe([
      [c.pedro, "tecnico"],
      [c.ana, "almoxarife"],
      [c.novato, "engenheiro"],
    ]),
    {
      ok: true,
    }
  );
  const lista = [
    { id: c.ana, nome: "Ana da Turma", papel: "almoxarife" },
    { id: c.novato, nome: "Novato", papel: "engenheiro" },
    { id: c.pedro, nome: "Pedro Operador", papel: "tecnico" },
  ];
  assert.deepEqual((await guias()).equipe, lista);
  assert.deepEqual((await guias()).tecnicos, [{ id: c.pedro, nome: "Pedro Operador" }]);
  assert.deepEqual((await rpc(db, c.ver, "cam_cadastro", [c.e1])).equipe, lista);

  // gravar de novo o mesmo não cria linha
  const linhas = () =>
    um(
      db,
      `select count(*)::int as n, count(*) filter (where ativo)::int as ativas from public.cam_pessoa
        where empresa_id = $1 and papel in ('tecnico','supervisor','engenheiro','almoxarife')`,
      [c.e1]
    );
  await equipe(lista.map((x) => [x.id, x.papel]));
  assert.deepEqual(await linhas(), { n: 3, ativas: 3 });
  // o Pedro muda de função, a Ana sai, o Novato fica
  await equipe([
    [c.pedro, "supervisor"],
    [c.novato, "engenheiro"],
  ]);
  assert.deepEqual(await linhas(), { n: 4, ativas: 2 });
  assert.deepEqual(
    (await guias()).equipe.map((x) => [x.nome, x.papel]),
    [
      ["Novato", "engenheiro"],
      ["Pedro Operador", "supervisor"],
    ]
  );
  // a turma do caminhão e quem decide não mudam
  const cad = await rpc(db, c.sst, "cam_cadastro", [c.e1]);
  assert.deepEqual(cad.caminhoes[0].pessoas.find((p) => p.funcionario_id === c.pedro).papeis, [
    "opera",
    "turma",
  ]);
  assert.equal(cad.gestor.email, "gestor@um.test");
  // quem saiu da empresa some da lista sozinho
  await db.query("update public.funcionario set ativo = false where id = $1", [c.novato]);
  assert.deepEqual((await guias()).equipe.length, 1);
  await equipe([]);
  assert.deepEqual((await guias()).equipe, []);
});

test("equipe: função que não existe, pessoa de outra empresa e pessoa repetida são recusadas, sem mexer na lista", async () => {
  await equipe([[c.pedro, "tecnico"]]);
  for (const papel of ["dirige", "gestor", "chefe", null])
    await recusa(equipe([[c.ana, papel]]), /^Escolha a função da pessoa/);
  for (const id of [c.deFora, novoId(), "abc", null])
    await recusa(equipe([[id, "tecnico"]]), /não está mais no cadastro de funcionários/);
  await recusa(
    equipe([
      [c.ana, "tecnico"],
      [c.ana, "supervisor"],
    ]),
    /^Ana da Turma está duas vezes na lista\. Cada pessoa tem uma função só\.$/
  );
  await recusa(rpc(db, c.sst, "cam_equipe_salvar", [c.e1, {}]), /^Lista de pessoas inválida\.$/);
  await recusa(rpc(db, c.sst, "cam_equipe_salvar", [c.e1, null]), /^Lista de pessoas inválida\.$/);
  assert.deepEqual((await guias()).equipe, [
    { id: c.pedro, nome: "Pedro Operador", papel: "tecnico" },
  ]);
  // e o banco garante uma função só por pessoa, venha de onde vier
  await recusa(
    db.query(
      "insert into public.cam_pessoa (empresa_id, papel, funcionario_id, nome) values ($1, 'almoxarife', $2, 'Pedro')",
      [c.e1, c.pedro]
    ),
    /duplicate key/
  );
});

// ─── Ligar e desligar ───────────────────────────────────────────────────────

test("ligar: recusa sem o checklist, diz antes o que vai parar, e para na hora", async () => {
  await rpc(db, c.sst, "cam_ligar", [c.e1, false, false]);
  await recusa(ligar(), /^Ligue primeiro o checklist do caminhão, no Cadastro\.$/);
  let g = await guias();
  assert.deepEqual([g.ligado, g.ligado_em, g.checklist_ligado], [false, null, false]);
  assert.deepEqual(g.faltas[0], {
    grave: true,
    tipo: "sem_checklist",
    caminhao_id: null,
    texto: "Ligue primeiro o checklist do caminhão, no Cadastro.",
  });
  await rpc(db, c.sst, "cam_ligar", [c.e1, true, true]);
  await lancar("licenciamento", { dia: dia(-40), validade: dia(-3) }, c.sst, c.c2);
  g = await guias();
  assert.deepEqual(g.vai_parar, [
    {
      caminhao_id: c.c1,
      caminhao: "Caminhão 1",
      area_nome: "munck e cesto",
      texto: "Falta o laudo do munck",
    },
    {
      caminhao_id: c.c1,
      caminhao: "Caminhão 1",
      area_nome: "cesto",
      texto: "Falta o laudo do cesto",
    },
    {
      caminhao_id: c.c1,
      caminhao: "Caminhão 1",
      area_nome: "escada do caminhão",
      texto: "Falta o laudo da escada",
    },
    {
      caminhao_id: c.c2,
      caminhao: "Caminhão 2",
      area_nome: "caminhão",
      texto: `Licenciamento vencido em ${br(dia(-3))}`,
    },
  ]);
  assert.deepEqual(g.faltas, [
    {
      grave: false,
      tipo: "sem_tecnico",
      caminhao_id: null,
      texto: "Falta escolher o técnico de segurança.",
    },
    {
      grave: false,
      tipo: "sem_dados",
      caminhao_id: c.c1,
      texto: "Caminhão 1: faltam dados do caminhão, do munck, do cesto e da escada.",
    },
    {
      grave: false,
      tipo: "sem_dados",
      caminhao_id: c.c2,
      texto: "Caminhão 2: faltam dados do caminhão.",
    },
  ]);
  assert.deepEqual(await abertos(c.c1), []); // desligado não cria nada

  await limparFila(db);
  assert.deepEqual(await ligar(), { ligado: true });
  g = await guias();
  assert.deepEqual([g.ligado, g.ligado_em, g.vai_parar], [true, dia(), []]);
  const parados = async (id) =>
    Object.entries(await doSistema(id))
      .filter(([, s]) => s.parado)
      .map(([chave]) => chave);
  assert.deepEqual(await parados(c.c1), LAUDOS);
  assert.deepEqual(await parados(c.c2), ["licenciamento"]);
  assert.equal((await fila(db)).filter((x) => x.usuario_email === "gestor@um.test").length, 2);
  const antes = await abertos();
  await ligar(); // de novo não duplica
  assert.deepEqual(await abertos(), antes);
  // com tudo preenchido e o técnico escolhido, não falta nada
  await emDia();
  await equipe([[c.pedro, "tecnico"]]);
  assert.deepEqual((await guias()).faltas, []);
});

test("caminhão sem uso ou fora do checklist não ganha aviso nem entra no que vai parar", async () => {
  await rpc(db, c.sst, "cam_salvar_ficha", [
    c.c1,
    { apelido: "Caminhão 1", tem_munck: true, sem_uso: true, sem_uso_motivo: "Na oficina" },
  ]);
  await rpc(db, c.sst, "cam_salvar_ficha", [c.c2, { apelido: "Caminhão 2", no_checklist: false }]);
  const g = await guias();
  assert.deepEqual([g.vai_parar, g.faltas.map((f) => f.tipo)], [[], ["sem_tecnico"]]);
  assert.deepEqual(
    g.caminhoes.map((x) => [x.id, x.sem_uso]),
    [[c.c1, true]]
  );
  await ligar();
  assert.deepEqual([await abertos(c.c1), await abertos(c.c2)], [[], []]);
});

test("desligar fecha o que é do Sistema, solta o que ele parou e não mexe no resto; ligar guarda o primeiro dia", async () => {
  await ligar();
  const defeito = problemaDoGuia(c.c1, "10.05", "guia:10.05", { texto: "Faz barulho" });
  await enviar(db, c.cel, defeito);
  // a troca que já tinha data marcada também fecha
  await salvar({ munck_ano: Number(dia().slice(0, 4)) - 20 });
  await rpc(db, c.gestor, "cam_decidir", [
    (await doSistema()).idade_munck.id,
    "troca",
    { data_limite: dia(200) },
  ]);
  await limparFila(db);
  assert.deepEqual(await ligar(false), { ligado: false });
  assert.deepEqual([await abertos(c.c1), await abertos(c.c2)], [[], []]);
  assert.equal((await situacao(db, defeito.id)).parado, true);
  const k = await um(
    db,
    "select feito, por_papel, por_nome, por_email from public.cam_conserto where problema_id = $1",
    [(await doSistema()).laudo_munck.id]
  );
  assert.deepEqual(k, {
    feito: "Não se aplica mais: os guias foram desligados",
    por_papel: "escritorio",
    por_nome: "Rita da Segurança",
    por_email: "sst@um.test",
  });
  assert.equal((await guias()).ligado, false);
  assert.equal((await rpc(db, c.gestor, "cam_irregular", [c.e1])).problemas.length, 1);
  assert.ok((await fila(db)).length > 0);

  await db.query("update public.cam_config set guias_ligado_em = $2 where empresa_id = $1", [
    c.e1,
    dia(-40),
  ]);
  await ligar();
  assert.equal((await guias()).ligado_em, dia(-40));
  assert.equal((await doSistema()).laudo_munck.parado, true); // voltou, em outro problema
  await ligar(null); // nulo é não
  assert.equal((await guias()).ligado, false);
});

test("desligou e religou o checklist: o que ficou bom fecha e o que venceu para, na hora", async () => {
  await emDia();
  const laudos = (await documentos()).filter((d) => d.tipo.startsWith("laudo"));
  const [munck, cesto] = ["laudo_munck", "laudo_cesto"].map(
    (tipo) => laudos.find((d) => d.tipo === tipo).id
  );
  await marcar(munck, "anulado", { motivo: "Era de outro" });
  await ligar();
  assert.deepEqual(await abertos(), ["laudo_munck"]);
  await rpc(db, c.sst, "cam_ligar", [c.e1, false, true]);
  await lancar("laudo_munck", laudo());
  await noPassado(db, "update public.cam_documento set validade = $2 where id = $1", [
    cesto,
    dia(-1),
  ]);
  await limparFila(db);
  await rpc(db, c.sst, "cam_ligar", [c.e1, true, true]);
  assert.deepEqual(await abertos(), ["laudo_cesto"]);
  assert.deepEqual((await srv(db, "cam_baixar", [c.cel])).caminhoes[0].parado, {
    caminhao: false,
    munck: false,
    cesto: true,
    escada: false,
    escada_mao: false,
  });
  const avisos = (await fila(db)).filter((x) => x.usuario_email === "gestor@um.test");
  assert.equal(avisos.length, 2); // o que parou e o que foi liberado
  await rpc(db, c.sst, "cam_ligar", [c.e1, true, true]); // de novo não repete
  assert.equal((await fila(db)).filter((x) => x.usuario_email === "gestor@um.test").length, 2);
});

test("os avisos do Sistema não mudam o relatório do mês; o defeito visto por alguém conta", async () => {
  const mes = async () => (await rpc(db, c.ver, "cam_relatorio_mes", [c.e1, dia()])).caminhoes[0];
  await salvar({ munck_ano: Number(dia().slice(0, 4)) - 20 });
  const antes = await mes();
  await ligar();
  const id = (await doSistema()).idade_munck.id;
  await rpc(db, c.gestor, "cam_decidir", [id, "troca", { data_limite: dia(5) }]);
  await noPassado(
    db,
    "update public.cam_decisao set data_limite = greatest($2::date, date_trunc('month', $3::date)::date) where problema_id = $1",
    [id, dia(-1), dia()]
  );
  await noPassado(
    db,
    "update public.cam_problema set visto_em = now() - interval '5 hours', chegou_em = now() - interval '5 hours' where empresa_id = $1",
    [c.e1]
  );
  assert.deepEqual(await mes(), antes);
  await enviar(db, c.cel, problemaDoGuia(c.c1, "10.05", "guia:10.05", { texto: "Faz barulho" }));
  assert.equal((await mes()).problemas, antes.problemas + 1);
  assert.deepEqual(Object.keys((await mes()).horas_parado), ["munck"]);
});

// ─── As telas ───────────────────────────────────────────────────────────────

test("cam_guias campo por campo, com os guias feitos do mês", async () => {
  const ids = await emDia();
  await ligar();
  await equipe([[c.ze, "tecnico"]]);
  await marcar(ids.laudo_munck, "entrega", { dia: dia(-2), quem: "Ana" });
  const mes = `${dia().slice(0, 7)}-01`;
  let g = await guias();
  assert.deepEqual(Object.keys(g).sort(), [
    "caminhoes",
    "checklist_ligado",
    "equipe",
    "faltas",
    "funcionarios",
    "hoje",
    "ligado",
    "ligado_em",
    "mes",
    "posso_editar",
    "tecnicos",
    "testes",
    "vai_parar",
  ]);
  assert.deepEqual([g.mes, g.hoje, g.posso_editar, g.checklist_ligado], [mes, dia(), true, true]);
  assert.deepEqual(g.funcionarios[0], { id: c.ana, nome: "Ana da Turma", funcao: null });
  assert.equal(g.funcionarios.length, 5);
  assert.deepEqual(
    g.testes.map((t) => t.chave),
    NOVE
  );
  assert.ok(g.testes.every((t) => t.nome));

  const [um1, um2] = g.caminhoes;
  assert.deepEqual(
    [
      um1.id,
      um1.apelido,
      um1.placa,
      um1.marca,
      um1.modelo,
      um1.ano,
      um1.km_atual,
      um1.sem_uso,
      um1.guia,
    ],
    [c.c1, "Caminhão 1", "AAA1A11", null, "Modelo A", null, 1000, false, null]
  );
  assert.equal(um1.ficha.munck_serie, "M-1");
  assert.ok(!("empresa_id" in um1.ficha) && "sem_uso_desde" in um1.ficha);
  assert.deepEqual(
    um1.controles.map((k) => k.chave),
    [
      ...LAUDOS,
      "revisao_munck",
      ...SEMPRE,
      "idade_veiculo",
      "idade_munck",
      "idade_cesto",
      "idade_escada",
    ]
  );
  assert.deepEqual(
    um2.controles.map((k) => k.chave),
    [...SEMPRE, "idade_veiculo"]
  );
  const [laudoMunck] = um1.controles;
  assert.deepEqual(laudoMunck, {
    chave: "laudo_munck",
    nome: "Laudo do munck",
    area: "munck",
    situacao: "em_dia",
    para: false,
    vence: laudoMunck.vence,
    texto: `Laudo de ${br(dia(-30))}, vale até ${br(laudoMunck.vence)}`,
    documento_id: ids.laudo_munck,
    entrega: { dia: dia(-2), quem: "Ana" },
    copia: null,
  });
  const idade = um1.controles.at(-1);
  assert.deepEqual([idade.documento_id, idade.entrega, idade.copia], [null, null, null]);

  // um que parou no meio, e depois o terminado, que é o que vale
  const meio = await guia(db, c.c1, { terminado: false, fim: null }, { 16.34: null, 16.33: null });
  await enviar(db, c.cel, meio);
  let feito = (await doCaminhao()).guia;
  assert.deepEqual(
    [feito.id, feito.terminado, feito.fim, feito.sem_resposta > 0],
    [meio.id, false, null, true]
  );
  const bom = await guia(
    db,
    c.c1,
    { tecnico_id: c.ze, feito_por: { nome: "Novato" } },
    {
      10.11: { resposta: "nao_se_aplica" },
      10.05: { resposta: "nao_conforme", texto: "Faz barulho" },
    }
  );
  await enviar(db, c.cel, bom);
  await enviar(db, c.cel, await guia(db, c.c1));
  feito = (await doCaminhao()).guia;
  assert.ok(feito.conformes > 80);
  assert.equal(new Date(feito.inicio).toISOString(), bom.dados.inicio);
  assert.equal(new Date(feito.fim).toISOString(), bom.dados.fim);
  const total = (
    await um(db, "select count(*)::int as n from public.cam_guia_item where guia_id = $1", [bom.id])
  ).n;
  assert.deepEqual(feito, {
    id: bom.id,
    terminado: true,
    por: "Novato",
    tecnico: "Zé Encarregado",
    inicio: feito.inicio,
    fim: feito.fim,
    segundos: (bom.dados.itens.length - 1) * 10,
    rapido: false,
    conformes: total - 1 - feito.nao_se_aplica,
    nao_conformes: 1,
    nao_se_aplica: feito.nao_se_aplica,
    sem_resposta: 0,
    sem_internet: false,
    cpf_confere: feito.cpf_confere,
    celular_de: "João Motorista",
    fora_da_lista: true,
    outros: 2,
    anexos: [10, 16],
  });
  g = await guias();
  assert.equal(g.caminhoes[1].guia, null);
});

test("respondeu rápido demais: menos de 3 segundos por item, contando só o que a pessoa respondeu", async () => {
  const comRitmo = async (ms) => {
    const g = await guia(db, c.c2);
    const de = new Date(g.dados.inicio).getTime();
    g.dados.itens.forEach((i, n) => (i.em = new Date(de + (n + 1) * ms).toISOString()));
    g.dados.fim = g.dados.itens.at(-1).em;
    await enviar(db, c.cel, g);
    const { guia: feito } = await doCaminhao(c.c2);
    assert.equal(feito.id, g.id);
    await noPassado(db, "delete from public.cam_guia_item where guia_id = $1", [g.id]);
    await noPassado(db, "delete from public.cam_guia where id = $1", [g.id]);
    return feito.rapido;
  };
  assert.equal(await comRitmo(2000), true);
  assert.equal(await comRitmo(4000), false);
  // uma resposta só não tem tempo para medir
  const g = await guia(db, c.c2, { terminado: false, fim: null });
  g.dados.itens.length = 1;
  await enviar(db, c.cel, g);
  assert.equal((await doCaminhao(c.c2)).guia.rapido, false);
});

test("cada mês mostra o guia dele, também o do caminhão que já saiu do checklist", async () => {
  const mesPassado = (
    await um(db, "select (date_trunc('month', $1::date) - interval '10 days')::date::text as d", [
      dia(),
    ])
  ).d;
  const inicio = `${mesPassado}T12:00:00.000Z`;
  const g = await guia(db, c.c2, { inicio });
  await enviar(db, c.cel, g);
  assert.equal((await doCaminhao(c.c2)).guia, null);
  await rpc(db, c.sst, "cam_salvar_ficha", [c.c2, { apelido: "Caminhão 2", no_checklist: false }]);
  assert.equal(await doCaminhao(c.c2), undefined);
  const antes = await guias(mesPassado);
  assert.equal(antes.mes, `${mesPassado.slice(0, 7)}-01`);
  assert.equal(antes.caminhoes.find((x) => x.id === c.c2).guia.id, g.id);
  assert.equal(antes.caminhoes.find((x) => x.id === c.c1).guia, null);
  assert.equal((await guias(null)).mes, `${dia().slice(0, 7)}-01`);
});

test("cam_guia_ver campo por campo, na ordem da folha, com o problema de cada Não Conforme", async () => {
  await emDia();
  await ligar();
  await equipe([[c.ze, "tecnico"]]);
  await lancar("licenciamento", { dia: dia(), validade: dia(-3) });
  const sha = "a".repeat(64);
  const barulho = problemaDoGuia(c.c1, "10.05", "guia:10.05", {
    texto: "Faz barulho",
    feito_em: agora(19),
    arquivos: [{ id: novoId(), ponto: "dano", n: 1, sha256: sha, mime: "image/jpeg" }],
  });
  const g = await guia(
    db,
    c.c1,
    { tecnico_id: c.ze, sem_internet: true },
    {
      10.05: {
        resposta: "nao_conforme",
        texto: "Faz barulho",
        problema_id: barulho.id,
        item: "guia:10.05",
      },
      10.11: { resposta: "nao_se_aplica" },
      10.25: null,
    }
  );
  await enviar(db, c.cel, [barulho, g]);
  const v = await rpc(db, c.ver, "cam_guia_ver", [g.id]);
  const { itens, cabecalho, ...alto } = v;
  assert.deepEqual(alto, {
    id: g.id,
    caminhao_id: c.c1,
    caminhao: "Caminhão 1",
    mes: `${dia().slice(0, 7)}-01`,
    terminado: true,
    vale: true,
    versao: 1,
    norma: "ET-VCTE-0832, revisão L, de 30/09/2022; Anexo 10 e Anexo 16 de julho de 2021",
    anexos: [10, 16],
    por: "João Motorista",
    cpf_confere: alto.cpf_confere,
    celular_de: null,
    tecnico: "Zé Encarregado",
    inicio: alto.inicio,
    fim: alto.fim,
    segundos: alto.segundos,
    sem_internet: true,
    chegou_em: alto.chegou_em,
    fora_da_lista: false,
  });
  assert.equal(new Date(alto.fim).toISOString(), g.dados.fim);
  assert.deepEqual(Object.keys(cabecalho).sort(), [
    "cabine",
    "caminhao",
    "cesto",
    "empresa",
    "escada",
    "munck",
  ]);
  assert.equal(cabecalho.munck.serie, "M-1");

  const { itens: modelo } = await um(
    db,
    "select itens from public.cam_guia_modelo where versao = 1"
  );
  assert.deepEqual(
    itens.map((i) => [i.chave, i.anexo, i.n, i.texto]),
    modelo.map((i) => [i.chave, i.anexo, i.n, i.texto])
  );
  const de = Object.fromEntries(itens.map((i) => [i.chave, i]));
  const arquivo = de["10.05"].arquivos[0];
  assert.deepEqual([arquivo.ponto, de["10.05"].arquivos.length], ["dano", 1]);
  assert.deepEqual(de["10.05"], {
    chave: "10.05",
    anexo: 10,
    n: 5,
    texto: "Rolamento",
    resposta: "nao_conforme",
    origem: "pessoa",
    observacao: "Faz barulho",
    arquivos: [arquivo],
    problema: {
      id: barulho.id,
      situacao: "decidir",
      titulo: "Rolamento do giro",
      texto: "Faz barulho",
      visto_em: de["10.05"].problema.visto_em,
      data_limite: null,
      conserto: null,
    },
  });
  const resumo = (chave) => [
    de[chave].resposta,
    de[chave].origem,
    de[chave].observacao,
    de[chave].problema,
  ];
  assert.deepEqual(resumo("10.01"), ["conforme", "pessoa", null, null]);
  assert.deepEqual(resumo("10.11"), ["nao_se_aplica", "pessoa", null, null]);
  assert.deepEqual(resumo("10.25"), ["sem_resposta", "pessoa", null, null]);
  const [resposta, origem, observacao] = resumo("10.24");
  assert.deepEqual([resposta, origem], ["conforme", "laudo"]);
  assert.match(observacao, /^Laudo de .* vale até /);
  const licenca = de["16.22"];
  assert.deepEqual(
    [
      licenca.resposta,
      licenca.origem,
      licenca.observacao,
      licenca.problema.titulo,
      licenca.arquivos,
    ],
    ["nao_conforme", "data", `Licenciamento vencido em ${br(dia(-3))}`, "Licenciamento", []]
  );
  assert.equal(licenca.problema.texto, licenca.observacao); // a folha não repete a frase

  // o conserto aparece sem apagar o Não Conforme
  await rpc(db, c.gestor, "cam_registrar_conserto", [
    barulho.id,
    {
      feito: "Trocou o rolamento",
      pecas: "Rolamento",
      dia: dia(),
      quem_fez: "Oficina",
      capacitado: true,
      pode_voltar: true,
    },
  ]);
  await lancar("licenciamento", { validade: dia(300) });
  const depois = await rpc(db, c.ver, "cam_guia_ver", [g.id]);
  const item = (chave) => depois.itens.find((i) => i.chave === chave);
  assert.deepEqual(
    [item("10.05").resposta, item("10.05").problema.situacao, item("10.05").problema.conserto],
    ["nao_conforme", "fechado", { dia: dia(), feito: "Trocou o rolamento" }]
  );
  assert.equal(item("16.22").resposta, "nao_conforme");
  assert.match(item("16.22").problema.conserto.feito, /^Licenciamento vale até /);
  // outro guia do mês fica guardado, e a tela sabe que não é ele que vale
  const outro = await guia(db, c.c1);
  await enviar(db, c.cel, outro);
  assert.equal((await rpc(db, c.ver, "cam_guia_ver", [outro.id])).vale, false);
});

test("o defeito que já estava avisado só mostra as fotos tiradas no guia; juntado com outro, vale o conserto do outro", async () => {
  const foto = (n) => [
    { id: novoId(), ponto: "dano", n: 1, sha256: String(n).repeat(64), mime: "image/jpeg" },
  ];
  const velho = problemaDoGuia(c.c1, "10.05", "guia:10.05", {
    feito_em: agora(3000),
    arquivos: foto(1),
  });
  const outro = problemaDoGuia(c.c1, "10.05", "guia:10.05", { feito_em: agora(2900) });
  const deNovo = registro(velho.id, "de_novo", { feito_em: agora(19), arquivos: foto(2) });
  const g = await guia(
    db,
    c.c1,
    {},
    {
      10.05: {
        resposta: "nao_conforme",
        problema_id: velho.id,
        item: "guia:10.05",
        texto: "Faz barulho",
      },
    }
  );
  await enviar(db, c.cel, [velho, outro, deNovo, g]);
  const ver = async () =>
    (await rpc(db, c.ver, "cam_guia_ver", [g.id])).itens.find((i) => i.chave === "10.05");
  assert.deepEqual(
    (await ver()).arquivos.map((a) => a.id),
    [deNovo.dados.arquivos[0].id]
  );

  await rpc(db, c.gestor, "cam_decidir", [velho.id, "mesmo", { mesmo_que: outro.id }]);
  let p = (await ver()).problema;
  assert.deepEqual([p.id, p.situacao, p.conserto], [velho.id, "decidir", null]); // ainda falta consertar
  await rpc(db, c.gestor, "cam_registrar_conserto", [
    outro.id,
    {
      feito: "Trocou",
      pecas: "Nenhuma",
      dia: dia(),
      quem_fez: "Oficina",
      capacitado: true,
      pode_voltar: true,
    },
  ]);
  p = (await ver()).problema;
  assert.deepEqual([p.situacao, p.conserto], ["fechado", { dia: dia(), feito: "Trocou" }]);
});

test("o aviso que fechou porque os guias foram desligados não aparece na folha como conserto", async () => {
  await ligar();
  const g = await guia(db, c.c2);
  await enviar(db, c.cel, g);
  await ligar(false);
  const v = await rpc(db, c.ver, "cam_guia_ver", [g.id]);
  const i = v.itens.find((x) => x.chave === "16.22");
  assert.deepEqual(
    [i.resposta, i.problema.situacao, i.problema.conserto],
    ["nao_conforme", "fechado", null]
  );
});

test("laudo lançado por engano e anulado não fica como conserto; o certo, lançado depois, fica", async () => {
  await ligar();
  const g = await guia(db, c.c1);
  await enviar(db, c.cel, g);
  const ver = async (chave = "10.30") => {
    const v = await rpc(db, c.ver, "cam_guia_ver", [g.id]);
    const { situacao: s, conserto } = v.itens.find((x) => x.chave === chave).problema;
    return [s, conserto];
  };
  const feito = (d) => /^Laudo de (\S+),/.exec(d.feito)[1];
  assert.deepEqual(await ver(), ["decidir", null]);
  const { id: errado } = await lancar("laudo_munck", laudo({ dia: dia(-30) }));
  assert.equal(feito((await ver())[1]), br(dia(-30)));
  await marcar(errado, "anulado", { motivo: "Era de outro caminhão" });
  for (const chave of ["10.30", ...NOVE]) assert.deepEqual(await ver(chave), ["decidir", null]);
  await lancar("laudo_munck", laudo());
  assert.equal(feito((await ver())[1]), br(dia(-10)));
  assert.equal((await ver())[0], "fechado");
  // anular um reprovado também conserta: volta a valer o de antes, que ninguém anulou
  const { id: ruim } = await lancar("laudo_munck", laudo({ dia: dia(-2), aprovado: false }));
  await marcar(ruim, "anulado", { motivo: "Lançado errado" });
  assert.equal(feito((await ver())[1]), br(dia(-10)));
  // o que não é documento também aparece
  await salvar({ munck_ano: Number(dia().slice(0, 4)) - 5, cesto_ano: Number(dia().slice(0, 4)) });
  assert.match((await ver("10.68"))[1].feito, /^Fabricação em /);
});

test("guia que parou no meio: só as fotos até a última resposta, e não as de dias depois", async () => {
  const foto = (n) => [
    { id: novoId(), ponto: "dano", n: 1, sha256: String(n).repeat(64), mime: "image/jpeg" },
  ];
  const inicio = new Date(Date.now() - 5 * 86400e3).toISOString();
  const em = new Date(Date.parse(inicio) + 60e3).toISOString();
  const p = problemaDoGuia(c.c1, "10.05", "guia:10.05", { feito_em: em, arquivos: foto(1) });
  const g = await guia(db, c.c1, { inicio, terminado: false, fim: null });
  g.dados.itens = [
    {
      chave: "10.05",
      resposta: "nao_conforme",
      em,
      problema_id: p.id,
      item: "guia:10.05",
      texto: "Faz barulho",
    },
  ];
  // "é o mesmo", no checklist, enquanto o guia ainda estava guardado no celular, e outra vez depois de ele chegar
  const antes = registro(p.id, "de_novo", { feito_em: agora(2000), arquivos: foto(2) });
  const depois = registro(p.id, "de_novo", { feito_em: agora(1), arquivos: foto(3) });
  await enviar(db, c.cel, [p, antes, g]);
  await enviar(db, c.cel, depois);
  const v = await rpc(db, c.ver, "cam_guia_ver", [g.id]);
  assert.deepEqual(
    v.itens.find((i) => i.chave === "10.05").arquivos.map((a) => a.id),
    [p.dados.arquivos[0].id]
  );
});

// ─── Os avisos da tarde ─────────────────────────────────────────────────────

const tarde = async () => {
  await limparFila(db);
  await srv(db, "cam_avisos_tarde");
  const f = await fila(db);
  const de = (email) => f.find((x) => x.usuario_email === email)?.texto ?? "";
  return { gestor: de("gestor@um.test"), substituto: de("substituto@um.test") };
};
const linhas = (texto, comeco) =>
  texto
    .split("\n")
    .filter((l) => l.startsWith(`• ${comeco}`))
    .map((l) => l.slice(2));

test("a tarde avisa o vencimento em 30, 15, 7, 3, 1 e 0 dias, e só nesses, e só ao gestor", async () => {
  await emDia();
  await ligar();
  for (const d of ["laudo_munck", "laudo_cesto", "laudo_escada"]) {
    const [x] = (await documentos()).filter((y) => y.tipo === d);
    await marcar(x.id, "entrega", { quem: "Ana" });
    await marcar(x.id, "copia");
  }
  // terça, longe do fim do mês; o dia do vencimento é que anda
  await hojeEh("2026-09-15");
  await db.query(
    "update public.cam_config set guias_ligado_em = '2026-09-01' where empresa_id = $1",
    [c.e1]
  );
  const id = novoId();
  await noPassado(db, "alter table public.cam_documento disable trigger referencias_da_empresa");
  await noPassado(
    db,
    `insert into public.cam_documento (id, empresa_id, caminhao_id, tipo, dia, validade, aprovado, testes, arquivo_ref, por_nome, por_email)
     select $1, d.empresa_id, d.caminhao_id, 'laudo_munck', '2026-09-14', '2026-09-15', true, d.testes, d.arquivo_ref, 'x', 'x'
       from public.cam_documento d where d.caminhao_id = $2 and d.tipo = 'laudo_munck'`,
    [id, c.c1]
  );
  await noPassado(db, "alter table public.cam_documento enable trigger referencias_da_empresa");
  // os outros documentos valem, no dia de mentira
  await noPassado(
    db,
    `update public.cam_documento set dia = '2026-09-01', validade = '2027-08-30' where empresa_id = $1 and id <> $2`,
    [c.e1, id]
  );
  await marcar(id, "entrega", { quem: "Ana" });
  await marcar(id, "copia");
  const vence = async (dias) => {
    await noPassado(
      db,
      "update public.cam_documento set validade = '2026-09-15'::date + $2::integer where id = $1",
      [id, dias]
    );
    return tarde();
  };
  for (const [dias, frase] of [
    [30, "Vence em 30 dias (15/10). Caminhão 1, laudo do munck."],
    [15, "Vence em 15 dias (30/09). Caminhão 1, laudo do munck."],
    [7, "Vence em 7 dias (22/09). Caminhão 1, laudo do munck."],
    [3, "Vence em 3 dias (18/09). Caminhão 1, laudo do munck."],
    [1, "Vence amanhã (16/09). Caminhão 1, laudo do munck."],
    [0, "Vence hoje (15/09). Caminhão 1, laudo do munck."],
  ]) {
    const t = await vence(dias);
    assert.deepEqual(linhas(t.gestor, "Vence"), [frase]);
    assert.doesNotMatch(t.substituto, /laudo/i);
  }
  for (const dias of [31, 29, 16, 14, 8, 6, 4, 2])
    assert.deepEqual(linhas((await vence(dias)).gestor, "Vence"), []);
  await vence(7);
  await rpc(db, c.sst, "cam_guias_ligar", [c.e1, false]);
  assert.doesNotMatch((await tarde()).gestor, /Vence|Laudos e datas|Falta/);
});

test("a tarde avisa revisão, óleo e licenciamento, e não avisa idade nem caminhão sem uso", async () => {
  await emDia();
  await ligar();
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), true, null]);
  await documento(db, c.sst, c.c1, "revisao_munck", { dia: dia(), validade: dia(7) });
  await documento(db, c.sst, c.c2, "revisao_veiculo", { dia: dia(), validade: dia(3) });
  await documento(db, c.sst, c.c2, "oleo_filtros", { dia: dia(), validade: dia(1) });
  await documento(db, c.sst, c.c2, "licenciamento", { dia: dia(), validade: dia() });
  const curto = (d) => br(d).slice(0, 5);
  assert.deepEqual(linhas((await tarde()).gestor, "Vence"), [
    `Vence amanhã (${curto(dia(1))}). Caminhão 2, troca de óleo e filtros.`,
    `Vence em 3 dias (${curto(dia(3))}). Caminhão 2, revisão do caminhão.`,
    `Vence em 7 dias (${curto(dia(7))}). Caminhão 1, revisão do munck.`,
    `Vence hoje (${curto(dia())}). Caminhão 2, licenciamento.`,
  ]);
  await rpc(db, c.sst, "cam_salvar_ficha", [
    c.c2,
    { apelido: "Caminhão 2", sem_uso: true, sem_uso_motivo: "Na oficina" },
  ]);
  assert.equal(linhas((await tarde()).gestor, "Vence").length, 1);
  // o último ano da idade vence sempre em 31/12: quem mostra é a tela, não o aviso
  const ano = Number(dia().slice(0, 4));
  await salvar({ munck_ano: ano - 15 });
  await hojeEh(`${ano}-12-24`);
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, `${ano}-12-24`, true, null]);
  assert.equal((await controle("idade_munck")).situacao, "vence");
  assert.doesNotMatch((await tarde()).gestor, /idade/);
});

test("a tarde cobra o que está vencido ou faltando, sem repetir em 'Falta decidir'", async () => {
  await emDia();
  await ligar();
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), true, null]);
  await lancar("laudo_escada", laudo({ dia: dia(-1), aprovado: false }));
  await lancar("laudo_munck", laudo({ dia: dia(-1), aprovado: false }));
  await lancar("revisao_veiculo", { dia: dia(-9), validade: dia(-2) }); // mais novo que o de 30 dias atrás
  const defeito = problemaDoGuia(c.c1, "10.05", "guia:10.05", { texto: "Faz barulho" });
  await enviar(db, c.cel, defeito);
  const t = await tarde();
  assert.deepEqual(linhas(t.gestor, "Laudos e datas."), [
    `Laudos e datas. Caminhão 1, laudo da escada: Reprovado em ${br(dia(-1))} (escada do caminhão parada)`,
    `Laudos e datas. Caminhão 1, laudo do munck: Reprovado em ${br(dia(-1))} (munck e cesto parados)`,
    `Laudos e datas. Caminhão 1, revisão do caminhão: Vencida em ${br(dia(-2))}`,
  ]);
  assert.deepEqual(linhas(t.gestor, "Falta decidir."), [
    "Falta decidir. Caminhão 1, rolamento do giro: Faz barulho (munck e cesto parado)",
  ]);
  assert.doesNotMatch(t.substituto, /Laudos e datas|decidir/);
});

test("a tarde: com muita coisa faltando, o que vence e o guia do mês não ficam de fora; sem uso não é cobrado", async () => {
  const { id } = await um(
    db,
    "insert into public.caminhao (empresa_id, placa, km_atual) values ($1, 'DDD4D44', 1) returning id",
    [c.e1]
  );
  const tudo = { apelido: "Caminhão 3", tem_munck: true, tem_cesto: true, tem_escada: true };
  await rpc(db, c.sst, "cam_salvar_ficha", [id, tudo]);
  await ligar();
  await hojeEh("2027-03-31");
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, "2027-03-31", true, null]);
  await lancar("licenciamento", { validade: "2027-03-31" }, c.sst, c.c2);
  const l = linhas((await tarde()).gestor, "");
  assert.deepEqual(l.slice(0, 4), [
    "Vence hoje (31/03). Caminhão 2, licenciamento.",
    "Falta o guia do mês, até 31/03. Caminhão 1.",
    "Falta o guia do mês, até 31/03. Caminhão 2.",
    "Falta o guia do mês, até 31/03. Caminhão 3.",
  ]);
  assert.ok(l.slice(4).every((x) => x.startsWith("Laudos e datas. ")) && l.length > 4);
  await rpc(db, c.sst, "cam_salvar_ficha", [
    c.c1,
    { ...tudo, apelido: "Caminhão 1", sem_uso: true, sem_uso_motivo: "Na oficina" },
  ]);
  const t = (await tarde()).gestor;
  assert.doesNotMatch(t, /Caminhão 1/);
  assert.match(t, /Laudos e datas\. Caminhão 3/);
});

test("a tarde cobra o guia que falta nos 7 últimos dias do mês, e não antes, nem o que já foi feito", async () => {
  await emDia();
  await ligar();
  const cobra = async () => linhas((await tarde()).gestor, "Falta o guia");
  const feriado = (d) => rpc(db, c.sst, "cam_marcar_dia", [c.e1, d, true, null]);
  for (const [d, frase] of [
    ["2027-03-24", []],
    ["2027-03-25", ["Caminhão 1", "Caminhão 2"]],
    ["2027-03-31", ["Caminhão 1", "Caminhão 2"]],
    ["2027-04-01", []],
  ]) {
    await hojeEh(d);
    await feriado(d);
    assert.deepEqual(
      await cobra(),
      frase.map((x) => `Falta o guia do mês, até 31/03. ${x}.`),
      d
    );
    assert.doesNotMatch((await tarde()).substituto, /guia/);
  }
  // o do Caminhão 2 chegou; o do 1 parou no meio
  await hojeEh("");
  const doMes = async (caminhao, extra) => {
    const g = await guia(db, caminhao, extra);
    await enviar(db, c.cel, g);
    await noPassado(db, "update public.cam_guia set mes = '2027-03-01' where id = $1", [g.id]);
  };
  await doMes(c.c2);
  await doMes(c.c1, { terminado: false });
  await hojeEh("2027-03-31");
  assert.deepEqual(await cobra(), ["Falta o guia do mês, até 31/03. Caminhão 1."]);
  await ligar(false);
  assert.deepEqual(await cobra(), []);
});

test("a tarde cobra a entrega e a cópia só do laudo que vale", async () => {
  const ids = await emDia();
  await ligar();
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), true, null]);
  const cobra = async () =>
    linhas((await tarde()).gestor, "Falta ").filter((l) => /entregar|cópia/.test(l));
  assert.deepEqual(await cobra(), [
    "Falta entregar à concessionária e pôr a cópia no caminhão. Caminhão 1, laudo da escada.",
    "Falta entregar à concessionária e pôr a cópia no caminhão. Caminhão 1, laudo do cesto.",
    "Falta entregar à concessionária e pôr a cópia no caminhão. Caminhão 1, laudo do munck.",
  ]);
  await marcar(ids.laudo_munck, "entrega", { quem: "Ana" });
  await marcar(ids.laudo_cesto, "copia");
  await marcar(ids.laudo_escada, "entrega", { quem: "Ana" });
  await marcar(ids.laudo_escada, "copia");
  assert.deepEqual(await cobra(), [
    "Falta entregar à concessionária. Caminhão 1, laudo do cesto.",
    "Falta pôr a cópia no caminhão. Caminhão 1, laudo do munck.",
  ]);
  assert.doesNotMatch((await tarde()).substituto, /cópia/);
  await lancar("laudo_munck", laudo({ dia: dia(-1), aprovado: false })); // reprovado não se entrega
  assert.deepEqual(await cobra(), ["Falta entregar à concessionária. Caminhão 1, laudo do cesto."]);
});

// ─── A rotina ───────────────────────────────────────────────────────────────

test("a rotina para sozinha o que venceu de ontem para hoje, avisa uma vez e assina Sistema", async () => {
  const ids = await emDia();
  await ligar();
  assert.deepEqual(await abertos(), []);
  await noPassado(db, "update public.cam_documento set validade = $2 where id = $1", [
    ids.laudo_munck,
    dia(-1),
  ]);
  await limparFila(db);
  assert.equal(await srv(db, "cam_controles_rodar"), 1);
  const s = (await doSistema()).laudo_munck;
  assert.deepEqual([s.situacao, s.parado], ["decidir", true]);
  const p = await um(
    db,
    "select visto_por_nome, titulo, texto from public.cam_problema where id = $1",
    [s.id]
  );
  assert.deepEqual(p, {
    visto_por_nome: "Sistema",
    titulo: "Laudo do munck",
    texto: `Vencido em ${br(dia(-1))}`,
  });
  const quantas = (await fila(db)).length;
  assert.ok(quantas > 0);
  await srv(db, "cam_controles_rodar");
  assert.deepEqual([(await fila(db)).length, await abertos()], [quantas, ["laudo_munck"]]);
  // o que ficou bom por fora também fecha, em nome do Sistema
  await noPassado(db, "update public.cam_documento set validade = $2 where id = $1", [
    ids.laudo_munck,
    dia(90),
  ]);
  await srv(db, "cam_controles_rodar");
  assert.equal((await doSistema()).laudo_munck.decidido_por, "Sistema");
});

test("a rotina só olha empresa com o checklist e os guias ligados", async () => {
  assert.equal(await srv(db, "cam_controles_rodar"), 0);
  assert.deepEqual(await abertos(), []);
  await ligar();
  await rpc(db, c.sst, "cam_ligar", [c.e1, false, false]);
  assert.equal(await srv(db, "cam_controles_rodar"), 0);
  assert.equal((await guias()).ligado, false);
});

test("a rotina: a empresa com erro não derruba a outra; se todas falham, a tarefa aparece como falha", async () => {
  await rpc(db, c.admin2, "cam_salvar_ficha", [c.c9, { apelido: "Outro" }]);
  await rpc(db, c.admin2, "cam_salvar_gestores", [
    c.e2,
    { email: "admin@dois.test", telefone: "31911112222" },
    null,
  ]);
  await rpc(db, c.admin2, "cam_ligar", [c.e2, true, true]);
  await rpc(db, c.admin2, "cam_guias_ligar", [c.e2, true]);
  await ligar();
  await db.exec(`
    alter function public._cam_controles_conferir(uuid, text, text) rename to _cam_original;
    create function public._cam_controles_conferir(p uuid, n text, e text) returns void language plpgsql as $$
    begin
      if p = '${c.c1}' then raise exception 'erro de teste'; end if;
      perform public._cam_original(p, n, e);
    end $$;`);
  try {
    // na outra empresa apareceu um munck sem laudo, e a rotina encontrou
    await db.query("update public.cam_ficha set tem_munck = true where caminhao_id = $1", [c.c9]);
    assert.equal(await srv(db, "cam_controles_rodar"), 1);
    assert.equal((await doSistema(c.c9)).laudo_munck.parado, true);
    await rpc(db, c.admin2, "cam_ligar", [c.e2, false, false]);
    await recusa(srv(db, "cam_controles_rodar"), /falhou em todas as 1 empresas.*erro de teste/);
  } finally {
    await db.exec(`drop function public._cam_controles_conferir(uuid, text, text);
      alter function public._cam_original(uuid, text, text) rename to _cam_controles_conferir;`);
  }
});
