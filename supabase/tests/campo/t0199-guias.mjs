// 0199: o modelo, os laudos e datas, o problema do Sistema, o guia que chega do celular e quem está na lista.
import assert from "node:assert/strict";
import fs from "node:fs";
import { after, beforeEach, test } from "node:test";
import {
  agora,
  cenario,
  checklist,
  dia,
  documento,
  enviar,
  equipar,
  ferramentas,
  fila,
  guia,
  limparFila,
  noPassado,
  novoBanco,
  novoId,
  problema,
  problemaDoGuia,
  reaplicar,
  recusa,
  registro,
  rpc,
  situacao,
  srv,
  telefone,
  todos,
  um,
  vistoria,
} from "./banco.mjs";

const db = await novoBanco();
let c;
beforeEach(async () => {
  c = await cenario(db);
  await limparFila(db);
});
after(() => db.close());

const ANO = Number(dia().slice(0, 4));
const FECHA_SOZINHO = /Este aviso fecha sozinho quando o documento ou a data nova entra em Guias\./;
const br = (iso) => iso.split("-").reverse().join("/");
const ligar = (ligado = true) => rpc(db, c.sst, "cam_guias_ligar", [c.e1, ligado]);
const lancar = (caminhao, tipo, dados) => documento(db, c.sst, caminhao, tipo, dados);
const decidir = (id, tipo, dados = {}) => rpc(db, c.gestor, "cam_decidir", [id, tipo, dados]);
const funcoes = (...pares) =>
  rpc(db, c.sst, "cam_equipe_salvar", [
    c.e1,
    pares.map(([funcionario_id, papel]) => ({ funcionario_id, papel })),
  ]);
const ficha = (caminhao, dados) =>
  rpc(db, c.sst, "cam_salvar_ficha", [caminhao, { apelido: "Caminhão 1", ...dados }]);
const TUDO = { tem_munck: true, tem_cesto: true, tem_escada: true };

/** Os controles do caminhão naquele dia: { chave: linha }. */
async function controles(caminhao, quando = null) {
  const l = await todos(
    db,
    "select k.*, k.vence::text as vence from public._cam_controles($1, $2) k order by k.n",
    [caminhao, quando]
  );
  return Object.fromEntries(l.map((x) => [x.chave, x]));
}
const doSistema = (caminhao) =>
  todos(
    db,
    `select p.*, public._cam_problema_texto(p) as agora, s.situacao, s.parado
       from cam_problema p cross join lateral public._cam_situacao(p.id) s
      where p.caminhao_id = $1 and p.origem = 'documento' order by p.ordem`,
    [caminhao]
  );
const abertos = async (caminhao) =>
  (await doSistema(caminhao)).filter((x) => x.situacao !== "fechado");
const doControle = async (caminhao, chave) =>
  (await doSistema(caminhao)).filter((x) => x.item_chave === `doc:${chave}`).at(-1);
const conferir = (caminhao) =>
  db.query("select public._cam_controles_conferir($1, 'Sistema', 'servidor')", [caminhao]);
const consertos = (problemaId) =>
  todos(db, "select * from cam_conserto where problema_id = $1 order by ordem", [problemaId]);

async function mandar(registros) {
  const r = await enviar(db, c.cel, registros);
  for (const x of r.registros) assert.ok(x.ok && !x.separado, JSON.stringify(x));
  return r;
}
const linhas = async (id) => {
  const l = await todos(db, "select * from cam_guia_item where guia_id = $1", [id]);
  return Object.fromEntries(l.map((x) => [x.chave, x]));
};
const guardado = (id) => um(db, "select *, mes::text as mes from cam_guia where id = $1", [id]);
const erroDe = async (id) => (await um(db, "select erro from cam_envio where id = $1", [id])).erro;
const separa = async (registros, padrao) => {
  const r = await enviar(db, c.cel, registros);
  assert.equal(r.registros.at(-1).separado, "nao_entendido");
  assert.match(await erroDe(r.registros.at(-1).id), padrao);
};

/** Tudo em dia nos dois caminhões. */
async function emDia() {
  await equipar(db, c.sst, c.c1);
  for (const t of ["laudo_munck", "laudo_cesto", "laudo_escada", "revisao_munck"])
    await lancar(c.c1, t);
  await equipar(db, c.sst, c.c2);
  for (const x of [c.c1, c.c2])
    for (const t of ["revisao_veiculo", "oleo_filtros", "licenciamento"]) await lancar(x, t);
}

const { itens: ITENS, lugares: LUGARES } = await um(
  db,
  "select itens, lugares from cam_guia_modelo where versao = 1"
);
const TESTES = ["10.24", "10.27", "10.28", "10.56", "10.57", "10.58", "10.61", "10.64", "10.65"];
const contar = (l, de) => {
  const n = {};
  for (const x of l) n[de(x)] = (n[de(x)] ?? 0) + 1;
  return n;
};

// ---------------------------------------------------------------------------------------------------------------
// O modelo
// ---------------------------------------------------------------------------------------------------------------
test("o modelo tem os 103 textos oficiais, na ordem das folhas", () => {
  const oficiais = JSON.parse(
    fs.readFileSync(new URL("./guias-oficiais.json", import.meta.url), "utf8")
  );
  assert.equal(oficiais.length, 103);
  assert.deepEqual(
    ITENS.map(({ anexo, n, texto }) => ({ anexo, n, texto })),
    oficiais.map(({ anexo, n, texto }) => ({ anexo, n, texto }))
  );
  assert.deepEqual(
    ITENS.map((i) => i.chave),
    oficiais.map((i) => `${i.anexo}.${String(i.n).padStart(2, "0")}`)
  );
});

test("a pessoa responde 83 e o sistema 20, por classe e por lugar", () => {
  assert.deepEqual(
    contar(ITENS, (i) => `${i.anexo} ${i.como}`),
    {
      "10 dia": 29,
      "10 mes": 27,
      "10 laudo": 9,
      "10 data": 4,
      "16 dia": 18,
      "16 mes": 9,
      "16 data": 7,
    }
  );
  assert.deepEqual(
    contar(ITENS, (i) => (i.lugar ? "pessoa" : "sistema")),
    { pessoa: 83, sistema: 20 }
  );
  const porLugar = contar(
    ITENS.filter((i) => i.lugar),
    (i) => i.lugar
  );
  assert.deepEqual(
    LUGARES.map((l) => porLugar[l.chave]),
    [16, 7, 15, 11, 7, 10, 9, 4, 4]
  );
  assert.deepEqual(
    ITENS.filter((i) => i.teste).map((i) => i.chave),
    TESTES
  );
});

test("todo destino existe: a chave do dia está no checklist; a do guia vira título com o nome do item", async () => {
  for (const i of ITENS.filter((x) => x.lugar))
    for (const chave of i.item ? [i.item] : i.qual.opcoes.map((o) => o.item)) {
      const { x } = await um(db, "select public._cam_item(1, $1) as x", [chave]);
      assert.ok(x?.aviso && x.area, `${i.chave}: ${chave}`);
      if (chave.startsWith("guia:"))
        assert.deepEqual([chave, x.aviso], [`guia:${i.chave}`, i.nome]);
      assert.equal(x.area, i.area, i.chave);
    }
  // o item que o sistema responde não vira defeito da pessoa
  assert.equal((await um(db, "select public._cam_item(1, 'guia:10.24') as x")).x, null);
});

test("aplicar de novo não perde nem repete nada", async () => {
  await ligar();
  await mandar(await guia(db, c.c1));
  const conta = () =>
    um(
      db,
      `select (select count(*)::int from cam_problema) as p, (select count(*)::int from cam_guia_item) as i,
              (select count(*)::int from cam_guia_modelo) as m, (select count(*)::int from cron.job) as j`
    );
  const antes = await conta();
  await reaplicar(db);
  await reaplicar(db);
  assert.deepEqual(await conta(), antes);
  assert.equal(antes.m, 1);
});

// ---------------------------------------------------------------------------------------------------------------
// Laudos e datas
// ---------------------------------------------------------------------------------------------------------------
test("sem nada lançado: cada controle diz o que falta; só o laudo impede", async () => {
  await ficha(c.c1, { ...TUDO, tem_cabine: true });
  const k = await controles(c.c1);
  assert.deepEqual(
    Object.values(k).map((x) => [x.chave, x.area, x.situacao, x.ruim, x.para, x.texto]),
    [
      ["laudo_munck", "munck", "falta", true, true, "Falta o laudo do munck"],
      ["laudo_cesto", "cesto", "falta", true, true, "Falta o laudo do cesto"],
      ["laudo_escada", "escada", "falta", true, true, "Falta o laudo da escada"],
      ["revisao_munck", "munck", "falta", true, false, "Falta a revisão do munck"],
      ["revisao_veiculo", "caminhao", "falta", true, false, "Falta a revisão do caminhão"],
      ["oleo_filtros", "caminhao", "falta", true, false, "Falta a troca de óleo e filtros"],
      ["licenciamento", "caminhao", "falta", true, false, "Falta a data do licenciamento"],
      [
        "cabine_documento",
        "caminhao",
        "falta",
        true,
        false,
        "Falta dizer se a cabine da turma está no documento do caminhão",
      ],
      ["idade_veiculo", "caminhao", "falta", true, false, "Falta o ano do caminhão"],
      ["idade_munck", "munck", "falta", true, false, "Falta o ano do munck"],
      ["idade_cesto", "cesto", "falta", true, false, "Falta o ano do cesto"],
      ["idade_escada", "escada", "falta", true, false, "Falta o ano da escada"],
    ]
  );
});

test("caminhão simples: só revisão, óleo, licenciamento e idade dele", async () => {
  assert.deepEqual(Object.keys(await controles(c.c2)), [
    "revisao_veiculo",
    "oleo_filtros",
    "licenciamento",
    "idade_veiculo",
  ]);
});

test("laudo: em dia, vencendo em 30 dias, vencido, reprovado, incompleto e anulado", async () => {
  const ver = async (chave) => {
    const k = (await controles(c.c1))[chave];
    return [k.situacao, k.ruim, k.para, k.texto];
  };
  const casos = [
    [dia(-30), dia(31), {}, "em_dia"],
    [dia(-30), dia(30), {}, "vence"],
    [dia(-30), dia(0), {}, "vence"], // no último dia ainda vale
  ];
  for (const [quando, validade, dados, esperado] of casos)
    for (const tipo of ["laudo_munck", "laudo_cesto", "laudo_escada"]) {
      await lancar(c.c1, tipo, { dia: quando, validade, ...dados });
      assert.deepEqual(await ver(tipo), [
        esperado,
        false,
        false,
        `Laudo de ${br(quando)}, vale até ${br(validade)}`,
      ]);
    }
  await lancar(c.c1, "laudo_munck", { dia: dia(-29), validade: dia(-1) });
  assert.deepEqual(await ver("laudo_munck"), [
    "vencido",
    true,
    true,
    `Laudo do munck vencido em ${br(dia(-1))}`,
  ]);
  await lancar(c.c1, "laudo_cesto", { dia: dia(-29), aprovado: false });
  assert.deepEqual(await ver("laudo_cesto"), [
    "reprovado",
    true,
    true,
    `Laudo do cesto reprovado em ${br(dia(-29))}`,
  ]);
  const novo = await lancar(c.c1, "laudo_munck", {
    dia: dia(-10),
    testes: TESTES.filter((t) => !["10.24", "10.27"].includes(t)),
  });
  const nomes = ITENS.filter((i) => ["10.24", "10.27"].includes(i.chave)).map((i) => i.nome);
  assert.deepEqual(await ver("laudo_munck"), [
    "incompleto",
    true,
    true,
    `O laudo do munck não traz: ${nomes.join(", ")}`,
  ]);
  // anulou: volta a valer o anterior
  await rpc(db, c.sst, "cam_documento_registrar", [novo, "anulado", { motivo: "Caminhão errado" }]);
  assert.equal((await ver("laudo_munck"))[0], "vencido");
});

test("vale o documento de data mais nova, e não o último a ser lançado", async () => {
  await lancar(c.c1, "laudo_munck", { dia: dia(-5) });
  await lancar(c.c1, "laudo_munck", { dia: dia(-300), validade: dia(-100) });
  const k = (await controles(c.c1)).laudo_munck;
  assert.deepEqual(
    [k.situacao, k.vence],
    ["em_dia", br(dia(-5)).slice(6) * 1 + 1 + dia(-5).slice(4)]
  );
});

test("revisão e óleo por KM: faltando até 1.000 já avisa; passou, vence, sem parar o caminhão", async () => {
  // o Caminhão 1 está com 1.000 km
  for (const tipo of ["revisao_veiculo", "oleo_filtros"])
    for (const [proximo_km, esperado, texto] of [
      [2500, "em_dia", /, vale até 2\.500 km$/],
      [2000, "vence", /, vale até 2\.000 km$/],
      [1000, "vence", /, vale até 1\.000 km$/],
      [999, "vencido", / vencida com 999 km$/],
    ]) {
      await lancar(c.c1, tipo, { validade: null, proximo_km });
      const k = (await controles(c.c1))[tipo];
      assert.deepEqual([k.situacao, k.ruim, k.para], [esperado, esperado === "vencido", false]);
      assert.match(k.texto, texto);
    }
  // com as duas, vale a que vier primeiro
  await lancar(c.c1, "revisao_veiculo", { validade: dia(-1), proximo_km: 9000 });
  const k = (await controles(c.c1)).revisao_veiculo;
  assert.deepEqual(
    [k.situacao, k.texto],
    ["vencido", `Revisão do caminhão vencida em ${br(dia(-1))}`]
  );
});

test("revisão do munck por horas: vale o relógio informado depois dela; faltando até 20 já avisa", async () => {
  await lancar(c.c1, "revisao_munck", { validade: null, horimetro: 50, proximo_horimetro: 100 });
  assert.equal((await controles(c.c1)).revisao_munck.situacao, "em_dia"); // ninguém informou: as da revisão
  for (const [horimetro, esperado] of [
    [79.5, "em_dia"],
    [80, "vence"],
    [100, "vence"],
    [100.5, "vencido"],
  ]) {
    await equipar(db, c.sst, c.c1, { horimetro });
    const k = (await controles(c.c1)).revisao_munck;
    assert.deepEqual([k.situacao, k.para], [esperado, false], String(horimetro));
  }
  assert.equal(
    (await controles(c.c1)).revisao_munck.texto,
    "Revisão do munck vencida com 100 horas"
  );
});

test("vale até tantas horas ou KM, e ninguém sabe as de hoje: não está em dia, e diz o que falta", async () => {
  const zerar = (km) =>
    db.query("update public.caminhao set km_atual = $2 where id = $1", [c.c1, km]);
  await equipar(db, c.sst, c.c1, { horimetro: 90 });
  await lancar(c.c1, "revisao_munck", { validade: null, proximo_horimetro: 500 });
  await lancar(c.c1, "oleo_filtros", { validade: null, proximo_km: 9000 });
  await equipar(db, c.sst, c.c1, { horimetro: null });
  for (const km of [null, 0]) {
    await zerar(km);
    const k = await controles(c.c1);
    assert.deepEqual(
      [k.revisao_munck, k.oleo_filtros].map((x) => [x.situacao, x.ruim, x.para, x.texto, x.motivo]),
      [
        [
          "falta",
          true,
          false,
          "Revisão do munck: faltam as horas de hoje do munck",
          "Faltam as horas de hoje do munck",
        ],
        [
          "falta",
          true,
          false,
          "Troca de óleo e filtros: falta a KM de hoje do caminhão",
          "Falta a KM de hoje do caminhão",
        ],
      ]
    );
  }
  const g = await guia(db, c.c1);
  await mandar(g);
  const l = await linhas(g.id);
  assert.deepEqual([l["10.47"].resposta, l["10.66"].resposta], ["nao_conforme", "nao_conforme"]);
  // informou: volta a contar. Num guia de ontem que só chegou agora, valem as horas que se sabe
  await equipar(db, c.sst, c.c1, { horimetro: 90 });
  assert.equal((await controles(c.c1)).revisao_munck.situacao, "em_dia");
  assert.equal((await controles(c.c1, dia(-1))).revisao_munck.situacao, "em_dia");
  // com o dia da próxima não precisa das horas
  await equipar(db, c.sst, c.c1, { horimetro: null });
  await lancar(c.c1, "revisao_munck", { validade: dia(90), proximo_horimetro: 500 });
  assert.equal((await controles(c.c1)).revisao_munck.situacao, "em_dia");
});

test("licenciamento: sem data não para; vencido para o caminhão", async () => {
  await lancar(c.c1, "licenciamento", { validade: dia(5) });
  let k = (await controles(c.c1)).licenciamento;
  assert.deepEqual([k.situacao, k.texto], ["vence", `Licenciamento vale até ${br(dia(5))}`]);
  await lancar(c.c1, "licenciamento", { validade: dia(-1) });
  k = (await controles(c.c1)).licenciamento;
  assert.deepEqual(
    [k.situacao, k.para, k.texto],
    ["vencido", true, `Licenciamento vencido em ${br(dia(-1))}`]
  );
});

test("cabine da turma: ninguém disse não para; fora do documento para", async () => {
  await ficha(c.c1, { ...TUDO, tem_cabine: true });
  await equipar(db, c.sst, c.c1, { cabine_no_documento: false });
  let k = (await controles(c.c1)).cabine_documento;
  assert.deepEqual(
    [k.situacao, k.para, k.texto],
    ["fora", true, "A cabine da turma não está no documento do caminhão"]
  );
  await equipar(db, c.sst, c.c1, { cabine_no_documento: true, cabine_lugares: 6 });
  k = (await controles(c.c1)).cabine_documento;
  assert.deepEqual(
    [k.situacao, k.ruim, k.texto],
    ["em_dia", false, "Está no documento do caminhão, com 6 lugares"]
  );
});

test("idade: vale até 31/12 do ano de fabricação mais 15 (leve, 10); o último ano avisa; nunca para", async () => {
  for (const chave of ["veiculo", "munck", "cesto", "escada"]) {
    const campo = chave === "veiculo" ? "ano_fabricacao" : `${chave}_ano`;
    for (const [anos, esperado] of [
      [14, "em_dia"],
      [15, "vence"],
      [16, "vencido"],
    ]) {
      await equipar(db, c.sst, c.c1, { [campo]: ANO - anos });
      const k = (await controles(c.c1))[`idade_${chave}`];
      assert.deepEqual(
        [k.situacao, k.ruim, k.para, k.vence],
        [esperado, anos > 15, false, `${ANO - anos + 15}-12-31`],
        `${chave} de ${anos} anos`
      );
    }
  }
  assert.equal(
    (await controles(c.c1)).idade_escada.texto,
    `A escada passou de 15 anos: é de ${ANO - 16}`
  );
  await equipar(db, c.sst, c.c1, { ano_fabricacao: ANO - 11, leve: true });
  assert.equal(
    (await controles(c.c1)).idade_veiculo.texto,
    `O caminhão passou de 10 anos: é de ${ANO - 11}`
  );
  await equipar(db, c.sst, c.c1, { ano_fabricacao: ANO - 11, leve: false });
  assert.equal((await controles(c.c1)).idade_veiculo.situacao, "em_dia");
  // virou o ano, passou
  await equipar(db, c.sst, c.c1, { munck_ano: ANO - 15 });
  assert.equal((await controles(c.c1, `${ANO + 1}-01-01`)).idade_munck.situacao, "vencido");
});

// ---------------------------------------------------------------------------------------------------------------
// O problema visto pelo Sistema
// ---------------------------------------------------------------------------------------------------------------
test("com os guias desligados, laudo vencido não vira problema nem para nada", async () => {
  await lancar(c.c1, "laudo_munck", { aprovado: false });
  await equipar(db, c.sst, c.c1, { munck_ano: ANO - 20 });
  await srv(db, "cam_controles_rodar");
  assert.deepEqual(await doSistema(c.c1), []);
  assert.deepEqual(await fila(db), []);
});

test("ligar faz nascer um problema por controle ruim, avisa o que parou, e conferir de novo não repete", async () => {
  await ligar();
  const p = await doSistema(c.c1);
  assert.equal(p.length, 11);
  assert.deepEqual(
    p.filter((x) => x.parado).map((x) => [x.item_chave, x.titulo, x.texto, x.so_corretiva]),
    [
      ["doc:laudo_munck", "Laudo do munck", "Falta o laudo", true],
      ["doc:laudo_cesto", "Laudo do cesto", "Falta o laudo", true],
      ["doc:laudo_escada", "Laudo da escada", "Falta o laudo", true],
    ]
  );
  assert.ok(p.every((x) => x.visto_por_nome === "Sistema" && x.aparelho_id === null));
  assert.deepEqual(
    p.filter((x) => x.so_troca).map((x) => x.item_chave),
    ["doc:idade_veiculo", "doc:idade_munck", "doc:idade_cesto", "doc:idade_escada"]
  );
  assert.equal((await doSistema(c.c2)).length, 4);
  const avisos = await fila(db);
  assert.ok(avisos.length > 0);
  assert.match(
    avisos[0].texto,
    /^Caminhão 1: .*parados\.\nLaudo do munck: Falta o laudo\. Visto por Sistema/
  );

  const n = () =>
    um(
      db,
      "select (select count(*)::int from cam_problema) p, (select count(*)::int from cam_problema_registro) r"
    );
  const antes = await n();
  for (let i = 0; i < 10; i++) await conferir(c.c1);
  await srv(db, "cam_controles_rodar");
  await ligar();
  assert.deepEqual(await n(), antes);
});

test("o nome do pneu não sai duas vezes nas mensagens; o registro guarda o texto inteiro", async () => {
  const sem = async (titulo, texto) =>
    (await um(db, "select public._cam_sem_repetir($1, $2) as x", [titulo, texto])).x;
  assert.equal(await sem("Estepe", "Estepe: Careca"), "Careca");
  assert.equal(await sem("Estepe", "Careca"), "Careca");
  assert.equal(await sem("Braço do munck", "Soldas do munck: Trinca"), "Soldas do munck: Trinca");
  assert.equal(await sem("Freio", null), null);

  const texto = "De trás, lado do passageiro: Arame aparecendo";
  const pneu = problemaDoGuia(c.c2, "16.01", "pneus_tras_passageiro", { texto });
  await mandar(pneu);
  assert.match(
    (await fila(db))[0].texto,
    /\nPneus de trás, lado do passageiro: Arame aparecendo\. Visto por /
  );
  assert.equal(
    (await um(db, "select texto from cam_problema where id = $1", [pneu.id])).texto,
    texto
  );
  await limparFila(db);
  await srv(db, "cam_avisos_tarde");
  assert.match(
    (await fila(db)).map((f) => f.texto).join("\n"),
    /Falta decidir\. .*, pneus de trás, lado do passageiro: Arame aparecendo/
  );
});

test("fecha sozinho quando o documento entra, com quem lançou, e o aviso diz o que o papel traz", async () => {
  await ligar();
  await limparFila(db);
  const p = await doControle(c.c1, "laudo_munck");
  await lancar(c.c1, "laudo_munck");
  assert.equal((await situacao(db, p.id)).situacao, "fechado");
  const [k] = await consertos(p.id);
  assert.deepEqual(
    [k.por_papel, k.por_nome, k.quem_fez, k.pode_voltar, k.feito],
    [
      "escritorio",
      "Rita da Segurança",
      "Rita da Segurança",
      true,
      (await controles(c.c1)).laudo_munck.texto,
    ]
  );
  assert.match(
    (await fila(db))[0].texto,
    /Laudo do munck: Laudo de \d\d\/\d\d\/\d{4}, vale até \d\d\/\d\d\/\d{4}, por Rita da Segurança\./
  );
  assert.equal((await doSistema(c.c1)).filter((x) => x.item_chave === "doc:laudo_munck").length, 1);
});

test("muda de motivo sem fechar: faltava o laudo, entrou um reprovado. É o mesmo problema", async () => {
  await ligar();
  const p = await doControle(c.c1, "laudo_cesto");
  await lancar(c.c1, "laudo_cesto", { aprovado: false });
  const d = await doControle(c.c1, "laudo_cesto");
  assert.deepEqual([d.id, d.parado], [p.id, true]);
  assert.match(d.agora, /^Reprovado em /);
  const j = (await rpc(db, c.ver, "cam_irregular", [c.e1])).problemas.find((x) => x.id === p.id);
  assert.deepEqual(
    [j.texto, j.origem, j.area_nome, j.so_troca],
    [d.agora, "documento", "cesto", false]
  );
});

test("piora: a data que faltava entrou vencida. O que estava programado volta e o caminhão para", async () => {
  await ligar();
  const p = await doControle(c.c2, "licenciamento");
  assert.equal(p.parado, false);
  await decidir(p.id, "programada", { data_limite: dia(10) });
  await limparFila(db);
  await lancar(c.c2, "licenciamento", { validade: dia(-1) });
  const s = await situacao(db, p.id);
  assert.deepEqual([s.situacao, s.parado, s.piorou], ["decidir", true, true]);
  const r = await todos(
    db,
    "select tipo, texto, da_para_usar from cam_problema_registro where problema_id = $1",
    [p.id]
  );
  assert.deepEqual(r, [
    { tipo: "piorou", texto: `Vencido em ${br(dia(-1))}`, da_para_usar: false },
  ]);
  assert.match((await fila(db))[0].texto, /^Caminhão 2: parado\.\nLicenciamento: Vencido em /);
  await recusa(decidir(p.id, "programada", { data_limite: dia(1), motivo: "x" }), FECHA_SOZINHO);
  await conferir(c.c2);
  assert.equal(
    (await todos(db, "select 1 from cam_problema_registro where problema_id = $1", [p.id])).length,
    1
  );
  await lancar(c.c2, "licenciamento");
  assert.equal((await situacao(db, p.id)).situacao, "fechado");
});

test("deixou de ter o munck, ou desligou os guias: os do Sistema fecham; não vira 'consertado'", async () => {
  await ligar();
  const p = await doControle(c.c1, "laudo_munck");
  await ficha(c.c1, { tem_cesto: true, tem_escada: true });
  assert.equal((await situacao(db, p.id)).situacao, "fechado");
  assert.match((await consertos(p.id))[0].feito, /^Não se aplica mais/);
  assert.ok((await abertos(c.c1)).every((x) => x.area !== "munck"));
  await ligar(false);
  assert.deepEqual([...(await abertos(c.c1)), ...(await abertos(c.c2))], []);
  // religou: nasce outro, porque o motivo continua lá
  await ligar();
  assert.equal((await doControle(c.c1, "laudo_cesto")).parado, true);
});

test("caminhão sem uso não ganha problema novo, mas o que ficou bom fecha", async () => {
  await ficha(c.c1, { ...TUDO, sem_uso: true, sem_uso_motivo: "Oficina" });
  await ligar();
  assert.deepEqual(await doSistema(c.c1), []);
  await ficha(c.c1, TUDO);
  assert.equal((await abertos(c.c1)).length, 11);
  await ficha(c.c1, { ...TUDO, sem_uso: true, sem_uso_motivo: "Oficina" });
  await lancar(c.c1, "laudo_munck");
  assert.equal((await abertos(c.c1)).length, 10);
});

test("vendido, apagado ou fora do checklist: os avisos do Sistema fecham; se voltar, nascem de novo", async () => {
  await ligar();
  const soltar = "update public.caminhao set ativo = true, deleted_at = null where id = $1";
  for (const sair of [
    () => db.query("update public.caminhao set ativo = false where id = $1", [c.c1]),
    () => db.query("update public.caminhao set deleted_at = now() where id = $1", [c.c1]),
    () => ficha(c.c1, { ...TUDO, no_checklist: false }),
  ]) {
    assert.equal((await abertos(c.c1)).length, 11);
    const p = await doControle(c.c1, "laudo_munck");
    await sair();
    await srv(db, "cam_controles_rodar");
    assert.deepEqual(await abertos(c.c1), []);
    assert.equal(
      (await consertos(p.id))[0].feito,
      "Não se aplica mais: o caminhão saiu do checklist"
    );
    assert.ok((await abertos(c.c2)).length > 0);
    await srv(db, "cam_controles_rodar"); // de novo não faz nada
    assert.equal((await consertos(p.id)).length, 1);
    await db.query(soltar, [c.c1]);
    await ficha(c.c1, TUDO);
  }
  assert.equal((await abertos(c.c1)).length, 11);
});

test("problema do Sistema: consertar, 'não é defeito' e 'é o mesmo' são recusados; laudo só com laudo", async () => {
  await ligar();
  const p = await doControle(c.c1, "laudo_munck");
  const rev = await doControle(c.c1, "revisao_munck");
  for (const id of [p.id, rev.id]) {
    await recusa(decidir(id, "nao_defeito", { motivo: "x" }), FECHA_SOZINHO);
    await recusa(decidir(id, "mesmo", { mesmo_que: rev.id }), FECHA_SOZINHO);
    await recusa(
      rpc(db, c.gestor, "cam_registrar_conserto", [
        id,
        { feito: "x", quem_fez: "y", dia: dia(), pode_voltar: true, capacitado: true },
      ]),
      FECHA_SOZINHO
    );
  }
  await recusa(decidir(p.id, "programada", { data_limite: dia(5), motivo: "x" }), FECHA_SOZINHO);
  // o que não impede aceita data, como outro defeito
  await decidir(rev.id, "programada", { data_limite: dia(10) });
  assert.equal((await situacao(db, rev.id)).situacao, "programada");
  // e o defeito de verdade não se junta a um do Sistema
  const d = problema(c.c1, "munck_oleo_mangueiras");
  await mandar(d);
  await recusa(decidir(d.id, "mesmo", { mesmo_que: rev.id }), /Escolha outro problema aberto/);
});

test("telefone não substitui documento: solta no dia, e no dia seguinte o Sistema vê de novo", async () => {
  await ligar();
  const p = await doControle(c.c1, "laudo_munck");
  await mandar(telefone(p.id));
  assert.deepEqual(
    [(await situacao(db, p.id)).situacao, (await situacao(db, p.id)).parado],
    ["confirmar_telefone", false]
  );
  await srv(db, "cam_controles_rodar");
  assert.equal((await situacao(db, p.id)).parado, false);
  await noPassado(
    db,
    "update cam_problema set visto_em = visto_em - interval '2 days' where id = $1",
    [p.id]
  );
  await noPassado(
    db,
    "update cam_decisao set quando = quando - interval '1 day' where problema_id = $1",
    [p.id]
  );
  await limparFila(db);
  await srv(db, "cam_controles_rodar");
  let s = await situacao(db, p.id);
  assert.deepEqual([s.situacao, s.parado, s.tel_id], ["decidir", true, null]);
  assert.match((await fila(db))[0].texto, /Laudo do munck: Falta o laudo/);
  await srv(db, "cam_controles_rodar");
  assert.equal(
    (await todos(db, "select 1 from cam_problema_registro where problema_id = $1", [p.id])).length,
    1
  );
  await lancar(c.c1, "laudo_munck");
  s = await situacao(db, p.id);
  assert.deepEqual([s.situacao, s.fechado_como], ["fechado", "conserto"]);
});

test("idade: só aceita a data da troca, sem limite de 30 dias, e pode remarcar", async () => {
  await ligar();
  await equipar(db, c.sst, c.c1, { munck_ano: ANO - 16 });
  const p = await doControle(c.c1, "idade_munck");
  assert.deepEqual(
    [p.so_troca, p.parado, p.agora],
    [true, false, `Passou de 15 anos: é de ${ANO - 16}`]
  );
  for (const [tipo, dados] of [
    ["corretiva", { quem_conserta: "oficina" }],
    ["programada", { data_limite: dia(5) }],
    ["adiamento", { data_limite: dia(5), motivo: "x" }],
  ])
    await recusa(decidir(p.id, tipo, dados), /A idade não se conserta: marque a data da troca\./);
  await recusa(decidir(p.id, "nao_defeito", { motivo: "x" }), FECHA_SOZINHO);
  for (const data_limite of [null, dia(0), dia(-1), "infinity"])
    await recusa(
      decidir(p.id, "troca", { data_limite }),
      /Escolha a data da troca, de amanhã em diante\./
    );
  for (const data_limite of [dia(200), dia(400), dia(100)]) {
    const j = await decidir(p.id, "troca", { data_limite });
    assert.deepEqual(
      [j.situacao, j.data_limite, j.adiado, j.so_troca],
      ["programada", data_limite, false, true]
    );
  }
  await recusa(
    decidir(p.id, "adiamento", { data_limite: dia(110), motivo: "x" }),
    /marque a data da troca/
  );
  const outro = await doControle(c.c1, "revisao_munck");
  await recusa(
    decidir(outro.id, "troca", { data_limite: dia(60) }),
    /A troca é só para o equipamento/
  );
  // trocou o munck: o ano novo entra e fecha
  await equipar(db, c.sst, c.c1, { munck_ano: ANO });
  assert.equal((await situacao(db, p.id)).situacao, "fechado");
});

// ---------------------------------------------------------------------------------------------------------------
// O guia que chega
// ---------------------------------------------------------------------------------------------------------------
test("guia inteiro, tudo em dia: 103 linhas, cabeçalho congelado, os 20 do sistema com a prova", async () => {
  await emDia();
  await ligar();
  const g = await guia(db, c.c1);
  const r = await mandar(g);
  assert.deepEqual(r.caminhoes[0].guia, {
    por: "João Motorista",
    em: r.caminhoes[0].guia.em,
  });
  const x = await guardado(g.id);
  assert.deepEqual(
    [x.mes, x.anexos, x.terminado, x.tecnico_nome, x.feito_por_nome, x.fora_da_lista],
    [`${dia().slice(0, 7)}-01`, [10, 16], true, null, "João Motorista", false]
  );
  assert.deepEqual(
    [
      x.cabecalho.empresa.razao_social,
      x.cabecalho.caminhao.placa,
      x.cabecalho.munck.serie,
      x.cabecalho.cabine,
    ],
    ["Empresa Um", "AAA1A11", "M-1", null]
  );
  const l = await linhas(g.id);
  assert.equal(Object.keys(l).length, 103);
  // sem cabine da turma e sem controle remoto, pela ficha
  assert.deepEqual(
    Object.values(l)
      .filter((i) => i.resposta !== "conforme")
      .map((i) => [i.chave, i.resposta, i.origem])
      .sort(),
    ["10.38", "16.13", "16.18", "16.19", "16.20", "16.21"].map((k) => [k, "nao_se_aplica", "ficha"])
  );
  assert.deepEqual(
    contar(Object.values(l), (i) => i.origem),
    { pessoa: 78, ficha: 6, laudo: 9, data: 10 }
  );
  assert.deepEqual(
    [l["10.24"].texto, l["10.24"].documento_id !== null, l["10.24"].problema_id],
    [
      `Laudo de ${br(dia(-30))}, vale até ${(await controles(c.c1)).laudo_munck.texto.slice(-10)}`,
      true,
      null,
    ]
  );
  assert.equal(l["16.22"].texto, `Licenciamento vale até ${br(dia(150))}`);
  // depois disso ele não muda, nem pela mão de quem tem a chave do servidor
  await equipar(db, c.sst, c.c1, { munck_serie: "M-2" });
  assert.equal((await guardado(g.id)).cabecalho.munck.serie, "M-1");
  await recusa(
    db.query("update cam_guia set terminado = false where id = $1", [g.id]),
    /Acesso negado/
  );
  await recusa(db.query("delete from cam_guia_item where guia_id = $1", [g.id]), /Acesso negado/);
});

test("caminhão sem munck: só as 34 linhas do Anexo 16; sem escada, os itens dela não se aplicam", async () => {
  const g = await guia(db, c.c2);
  await mandar(g);
  assert.deepEqual((await guardado(g.id)).anexos, [16]);
  const l = await linhas(g.id);
  assert.equal(Object.keys(l).length, 34);
  assert.deepEqual(
    Object.values(l)
      .filter((i) => i.origem === "ficha")
      .map((i) => i.chave)
      .sort(),
    ["16.11", "16.12", "16.13", "16.14", "16.15", "16.18", "16.19", "16.20", "16.21"]
  );
});

test("tiraram o munck da ficha no meio do mês: a resposta da pessoa vale, e o laudo dele não é cobrado", async () => {
  const g = await guia(db, c.c1);
  await ficha(c.c1, {});
  await mandar(g);
  const l = await linhas(g.id);
  assert.equal(Object.keys(l).length, 103);
  assert.deepEqual(
    [l["10.05"].resposta, l["10.05"].origem, l["10.30"].resposta, l["10.30"].origem],
    ["conforme", "pessoa", "nao_se_aplica", "ficha"]
  );
});

test("com cabine da turma e escada, os itens delas são cobrados", async () => {
  await ficha(c.c2, { apelido: "Caminhão 2", tem_cabine: true, tem_escada: true });
  const g = await guia(db, c.c2);
  await mandar(g);
  const l = await linhas(g.id);
  assert.ok(Object.values(l).every((i) => i.origem !== "ficha"));
  assert.deepEqual(
    [l["16.12"].resposta, l["16.12"].texto],
    ["nao_conforme", "Falta o laudo da escada"]
  );
  assert.equal(l["16.20"].resposta, "nao_conforme");
});

test("controle remoto: só é 'não tem' quando a ficha diz não; ninguém disse, fica sem resposta", async () => {
  const semResposta = async () => {
    const g = await guia(db, c.c1, {}, { 10.38: null });
    await mandar(g);
    const i = (await linhas(g.id))["10.38"];
    return [i.resposta, i.origem];
  };
  assert.deepEqual(await semResposta(), ["sem_resposta", "pessoa"]);
  await equipar(db, c.sst, c.c1, { controle_remoto: true });
  assert.deepEqual(await semResposta(), ["sem_resposta", "pessoa"]);
  await equipar(db, c.sst, c.c1, { controle_remoto: false });
  assert.deepEqual(await semResposta(), ["nao_se_aplica", "ficha"]);
  // a resposta da pessoa vale sempre, mesmo contra a ficha
  const g = await guia(db, c.c1);
  g.dados.itens.push({ chave: "10.38", resposta: "conforme", em: agora(1) });
  await mandar(g);
  assert.deepEqual((await linhas(g.id))["10.38"].resposta, "conforme");
});

test("os 9 testes: cai só o que o laudo não traz; a data do laudo (10.30) continua boa", async () => {
  await emDia();
  await ligar();
  await lancar(c.c1, "laudo_munck", { dia: dia(-5), testes: TESTES.filter((t) => t !== "10.57") });
  const g = await guia(db, c.c1);
  await mandar(g);
  const l = await linhas(g.id);
  assert.deepEqual(
    TESTES.filter((t) => l[t].resposta !== "conforme"),
    ["10.57"]
  );
  assert.equal(l["10.57"].texto, `Laudo de ${br(dia(-5))} não traz este teste`);
  assert.equal(l["10.57"].problema_id, (await doControle(c.c1, "laudo_munck")).id);
  assert.equal(l["10.30"].resposta, "conforme");
  // reprovado derruba os nove e a data
  await lancar(c.c1, "laudo_munck", { dia: dia(-1), aprovado: false });
  const g2 = await guia(db, c.c1);
  await mandar(g2);
  const l2 = await linhas(g2.id);
  assert.ok([...TESTES, "10.30"].every((t) => l2[t].resposta === "nao_conforme"));
});

test("10.68 fala do munck e do cesto: vale a idade do pior, e aponta para o problema dele", async () => {
  await emDia();
  await ligar();
  const ver = async (dados) => {
    await equipar(db, c.sst, c.c1, dados);
    const g = await guia(db, c.c1);
    await mandar(g);
    const i = (await linhas(g.id))["10.68"];
    const p =
      i.problema_id &&
      (await um(db, "select item_chave from cam_problema where id = $1", [i.problema_id]));
    return [i.resposta, i.texto, p?.item_chave ?? null];
  };
  assert.deepEqual(await ver({ munck_ano: ANO - 3, cesto_ano: ANO - 15 }), [
    "conforme",
    `Fabricação em ${ANO - 15}, vale até 31/12/${ANO}`,
    null,
  ]);
  assert.deepEqual(await ver({ munck_ano: ANO - 3, cesto_ano: ANO - 17 }), [
    "nao_conforme",
    `O cesto passou de 15 anos: é de ${ANO - 17}`,
    "doc:idade_cesto",
  ]);
  assert.deepEqual((await ver({ munck_ano: null, cesto_ano: ANO - 17 }))[2], "doc:idade_cesto");
  assert.deepEqual((await ver({ munck_ano: ANO - 18, cesto_ano: ANO }))[2], "doc:idade_munck");
  // caminhão sem cesto: só o munck
  await ficha(c.c1, { tem_munck: true, tem_escada: true });
  assert.equal((await ver({ munck_ano: ANO }))[0], "conforme");
});

test("RUIM no guia para o munck na hora, com o nome do item, e o guia aponta para ele", async () => {
  const p = problemaDoGuia(c.c1, "10.05", "guia:10.05", { texto: "Faz barulho" });
  const r = await mandar(p);
  assert.equal(r.caminhoes[0].parado.munck, true);
  assert.match((await fila(db))[0].texto, /Rolamento do giro: Faz barulho/);
  const g = await guia(
    db,
    c.c1,
    {},
    {
      10.05: {
        resposta: "nao_conforme",
        problema_id: p.id,
        item: "guia:10.05",
        texto: "Faz barulho",
      },
    }
  );
  await mandar(g);
  assert.deepEqual(
    [(await linhas(g.id))["10.05"].problema_id, (await linhas(g.id))["10.05"].texto],
    [p.id, "Faz barulho"]
  );
  const x = await um(
    db,
    "select origem, guia_item, item_chave, titulo from cam_problema where id = $1",
    [p.id]
  );
  assert.deepEqual(x, {
    origem: "guia",
    guia_item: "10.05",
    item_chave: "guia:10.05",
    titulo: "Rolamento do giro",
  });
});

test("a escada de mão ruim separa só ela", async () => {
  const p = problemaDoGuia(c.c2, "16.16", "guia:16.16", { texto: "Não trava" });
  const r = await mandar(p);
  assert.deepEqual(r.caminhoes[0].parado, {
    caminhao: false,
    munck: false,
    escada: false,
    cesto: false,
    escada_mao: true,
  });
  assert.match((await fila(db))[0].texto, /^Caminhão 2: escada de mão parada/);
});

test("o defeito que não chegou nasce do guia; quando o registro dele chega, não repete", async () => {
  const id = novoId();
  const g = await guia(
    db,
    c.c1,
    {},
    {
      10.05: { resposta: "nao_conforme", problema_id: id, texto: "Trava ou dá tranco" },
      16.01: { resposta: "nao_conforme", item: "estepe", texto: "Estepe: Careca" },
    }
  );
  await mandar(g);
  const l = await linhas(g.id);
  assert.equal(l["10.05"].problema_id, id);
  const e = await um(db, "select * from cam_problema where id = $1", [l["16.01"].problema_id]);
  assert.deepEqual(
    [e.origem, e.item_chave, e.guia_item, e.texto],
    ["guia", "estepe", "16.01", "Estepe: Careca"]
  );
  const chegou = problemaDoGuia(c.c1, "10.05", "guia:10.05");
  chegou.id = id;
  await mandar(chegou);
  assert.equal(
    (
      await todos(db, "select 1 from cam_problema where caminhao_id = $1 and origem = 'guia'", [
        c.c1,
      ])
    ).length,
    2
  );
});

test("a mesma falha no checklist e no guia é um problema só: mesmo defeito, mesmo destino", async () => {
  // de manhã, no checklist
  const p = problema(c.c1, "munck_braco_cesto", { texto: "Trinca na solda" });
  await mandar([
    p,
    await checklist(
      db,
      c.c1,
      {},
      { munck_braco_cesto: { resposta: "problema", problema_id: p.id } }
    ),
  ]);
  // à tarde, o item 10.02 do guia pergunta "É o mesmo?"
  const g = await guia(
    db,
    c.c1,
    {},
    {
      10.02: { resposta: "nao_conforme", problema_id: p.id, item: "munck_braco_cesto" },
    }
  );
  await mandar([registro(p.id, "de_novo"), g]);
  assert.equal((await linhas(g.id))["10.02"].problema_id, p.id);
  assert.equal((await situacao(db, p.id)).avisos, 2);
  const l = await todos(
    db,
    "select id from cam_problema where caminhao_id = $1 and item_chave = 'munck_braco_cesto'",
    [c.c1]
  );
  assert.equal(l.length, 1);
});

test("'é o mesmo' de um já consertado, sem o celular saber: o item aponta para o que voltou", async () => {
  const p = problema(c.c1, "munck_oleo_mangueiras", { feito_em: agora(300) });
  await mandar(p);
  await rpc(db, c.gestor, "cam_registrar_conserto", [
    p.id,
    { feito: "Troquei", quem_fez: "Oficina", dia: dia(), pode_voltar: true, capacitado: true },
  ]);
  await noPassado(
    db,
    "update cam_conserto set created_at = now() - interval '2 hours' where problema_id = $1",
    [p.id]
  );
  const de_novo = registro(p.id, "de_novo", { feito_em: agora(18) });
  const g = await guia(
    db,
    c.c1,
    {},
    {
      10.09: { resposta: "nao_conforme", problema_id: p.id, item: "munck_oleo_mangueiras" },
    }
  );
  await mandar([de_novo, g]);
  assert.equal((await linhas(g.id))["10.09"].problema_id, de_novo.id);
});

test("RUIM do guia que chega atrasado, depois de um guia com o item bom, não para o munck", async () => {
  await mandar(await guia(db, c.c1));
  const velho = problemaDoGuia(c.c1, "10.05", "guia:10.05", { feito_em: agora(3 * 24 * 60) });
  const r = await mandar(velho);
  assert.equal(r.caminhoes[0].parado.munck, false);
  assert.equal(r.caminhoes[0].problemas.find((x) => x.id === velho.id).atrasado, true);
});

test("guia repetido não entra duas vezes; dois no mês: vale o primeiro terminado que chegou", async () => {
  const meio = await guia(db, c.c1, { terminado: false, fim: null }, { 10.01: null });
  const a = await guia(db, c.c1);
  const b = await guia(db, c.c1, { inicio: agora(50) });
  await mandar(meio);
  assert.equal((await srv(db, "cam_situacao_caminhao", [c.cel, c.c1])).guia, null);
  await mandar(a);
  await mandar(b);
  const r = await mandar(a);
  assert.equal(r.registros[0].repetido, true);
  assert.equal(
    (await todos(db, "select 1 from cam_guia where caminhao_id = $1", [c.c1])).length,
    3
  );
  const { v } = await um(db, "select public._cam_guia_vale($1, $2) as v", [
    c.c1,
    `${dia().slice(0, 7)}-01`,
  ]);
  assert.equal(v, a.id);
});

test("não terminado, na virada do mês: guarda o que tem, e o resto fica sem resposta", async () => {
  const so = Object.fromEntries(
    ITENS.filter((i) => i.lugar && i.chave !== "16.01" && i.chave !== "16.02").map((i) => [
      i.chave,
      null,
    ])
  );
  const g = await guia(db, c.c2, { terminado: false, fim: null }, so);
  await mandar(g);
  const x = await guardado(g.id);
  assert.deepEqual([x.terminado, x.fim, x.segundos], [false, null, 10]);
  const n = contar(Object.values(await linhas(g.id)), (i) => i.resposta);
  assert.equal(n.conforme, 2);
  assert.equal(n.sem_resposta, ITENS.filter((i) => i.anexo === 16 && i.lugar).length - 2 - 6);
});

test("guia de um mês que chega no outro: conta no mês em que começou, com os laudos daquele dia", async () => {
  const [a, m] = dia().split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m - 1, 0)).toISOString().slice(0, 10); // o último dia do mês passado
  await emDia();
  // o laudo valia naquele dia e venceu depois; a revisão era até 1.500 km, e o caminhão já passou
  for (const { id } of await todos(
    db,
    "select id from cam_documento where caminhao_id = $1 and tipo in ('laudo_cesto','revisao_veiculo','licenciamento')",
    [c.c1]
  ))
    await rpc(db, c.sst, "cam_documento_registrar", [id, "anulado", { motivo: "teste" }]);
  await lancar(c.c1, "laudo_munck", { dia: ultimo, validade: ultimo });
  await lancar(c.c1, "revisao_veiculo", { dia: dia(-90), validade: null, proximo_km: 1500 });
  await mandar(await checklist(db, c.c1, { inicio: `${ultimo}T10:00:00Z`, km: 1200 }));
  await mandar(await checklist(db, c.c1, { km: 1600 }));
  assert.deepEqual(
    [
      (await controles(c.c1)).laudo_munck.situacao,
      (await controles(c.c1)).revisao_veiculo.situacao,
    ],
    ["vencido", "vencido"]
  );
  // 22h30 em Brasília já é o dia 1º em UTC: vale o de Brasília
  const g = await guia(db, c.c1, {
    inicio: new Date(Date.parse(`${ultimo}T22:30:00-03:00`)).toISOString(),
  });
  await mandar(g);
  const x = await guardado(g.id);
  assert.deepEqual([x.mes, x.sem_internet], [`${ultimo.slice(0, 7)}-01`, true]);
  const l = await linhas(g.id);
  assert.deepEqual(
    [l["10.30"].resposta, l["16.06"].resposta, l["16.22"].resposta],
    ["conforme", "conforme", "nao_conforme"]
  );
  assert.equal((await srv(db, "cam_situacao_caminhao", [c.cel, c.c1])).guia, null); // o deste mês ainda falta
});

test("com os guias desligados o guia é guardado do mesmo jeito, sem problema do Sistema", async () => {
  const g = await guia(db, c.c1);
  await mandar(g);
  const l = await linhas(g.id);
  assert.deepEqual([l["10.30"].resposta, l["10.30"].problema_id], ["nao_conforme", null]);
  assert.deepEqual(await doSistema(c.c1), []);
});

test("com os guias ligados, o guia faz nascer o problema do Sistema que faltava e aponta para ele", async () => {
  await ligar();
  await noPassado(db, "delete from cam_problema where caminhao_id = $1", [c.c2]);
  const g = await guia(db, c.c2);
  await mandar(g);
  const l = await linhas(g.id);
  const p = await doControle(c.c2, "licenciamento");
  assert.deepEqual(
    [l["16.22"].resposta, l["16.22"].texto, l["16.22"].problema_id],
    ["nao_conforme", "Falta a data do licenciamento", p.id]
  );
});

test("o técnico: o que a pessoa escolheu, NENHUM, ou ele mesmo quando é quem está com o celular", async () => {
  await funcoes([c.ana, "tecnico"]);
  const quem = async (extra) => {
    const g = await guia(db, c.c1, extra);
    await mandar(g);
    return (await guardado(g.id)).tecnico_nome;
  };
  assert.equal(await quem({ tecnico_id: c.ana }), "Ana da Turma");
  assert.equal(await quem({ tecnico_id: null }), null);
  assert.equal(
    await quem({ tecnico_id: null, feito_por: { id: c.ana, nome: "Ana", cpf: c.cpf.ana } }),
    "Ana da Turma"
  );
  assert.equal(await quem({ tecnico_id: c.deFora }), null); // de outra empresa não vale
});

test("tempo de resposta: soma entre as respostas, cada intervalo até 5 minutos", async () => {
  const inicio = agora(120);
  const em = (s) => new Date(Date.parse(inicio) + s * 1000).toISOString();
  const so = Object.fromEntries(ITENS.filter((i) => i.lugar).map((i) => [i.chave, null]));
  const g = await guia(db, c.c2, { inicio, terminado: false, fim: null }, so);
  g.dados.itens = [
    { chave: "16.02", resposta: "conforme", em: em(3700) }, // parou uma hora
    { chave: "16.01", resposta: "conforme", em: em(100) },
    { chave: "16.03", resposta: "conforme", em: em(3720) },
  ];
  await mandar(g);
  assert.equal((await guardado(g.id)).segundos, 320);
});

test("o que o servidor não entende fica separado, e o gestor vê o que estava ruim", async () => {
  const com = async (respostas) => await guia(db, c.c1, {}, respostas);
  await separa(
    await com({ 10.05: { resposta: "nao_se_aplica" } }),
    /o item 10\.05 não aceita NÃO TEM/
  );
  await separa(await com({ 10.05: { resposta: "talvez" } }), /resposta desconhecida: talvez/);
  await separa(await com({ 10.05: { chave: "10.24" } }), /item desconhecido: 10\.24/); // é do sistema
  await separa(await com({ 10.05: { chave: "99.99" } }), /item desconhecido: 99\.99/);
  await mandar(await com({ 10.11: { resposta: "nao_se_aplica" } })); // este tem o NÃO TEM

  const g = await com({ 10.05: { resposta: "nao_conforme" }, 10.06: { resposta: "talvez" } });
  await separa(g, /talvez/);
  const s = (await rpc(db, c.ver, "cam_irregular", [c.e1])).separados.find((x) => x.id === g.id);
  assert.deepEqual(s.itens_ruins, [{ chave: "guia:10.05", nome: "Rolamento do giro" }]);
});

test("o celular não cria problema do Sistema", async () => {
  await separa(problema(c.c1, "munck_braco_cesto", { origem: "documento" }), /origem desconhecida/);
  await separa(
    problemaDoGuia(c.c1, "10.30", "doc:laudo_munck"),
    /item desconhecido: doc:laudo_munck/
  );
});

// ---------------------------------------------------------------------------------------------------------------
// Quem está na lista
// ---------------------------------------------------------------------------------------------------------------
const PESSOAS = ["joao", "pedro", "ze", "ana", "novato"];
const feitoPor = (k) => ({ id: c[k], nome: k, cpf: c.cpf[k] });
/** Quem ficou fora da lista, entre os cinco: João dirige, Pedro opera, Zé é o encarregado, Ana é da turma. */
async function fora(tabela, fazer) {
  const l = [];
  for (const k of PESSOAS) {
    const r = await fazer(feitoPor(k));
    await mandar(r);
    if ((await um(db, `select fora_da_lista as f from ${tabela} where id = $1`, [r.id])).f)
      l.push(k);
  }
  return l;
}
const noChecklist = (parte) =>
  fora("cam_checklist", (feito_por) => checklist(db, c.c1, { parte, feito_por }));
const noGuia = () => fora("cam_guia", (feito_por) => guia(db, c.c1, { feito_por }));

test("na lista do caminhão e do munck: quem dirige e o encarregado; quem opera, menos na parte do motorista", async () => {
  assert.deepEqual(await noChecklist("motorista"), ["pedro", "ana", "novato"]);
  assert.deepEqual(await noChecklist("operador"), ["ana", "novato"]);
  assert.deepEqual(await noGuia(), ["ana", "novato"]);
});

test("técnico, engenheiro e supervisor estão na lista de qualquer caminhão; o almoxarife não", async () => {
  for (const papel of ["tecnico", "engenheiro", "supervisor", "almoxarife"]) {
    await funcoes([c.novato, papel]);
    const falta = papel === "almoxarife" ? ["ana", "novato"] : ["ana"];
    assert.deepEqual(await noChecklist("operador"), falta, papel);
    assert.deepEqual(await noChecklist("motorista"), ["pedro", ...falta], papel);
    assert.deepEqual(await noGuia(), falta, papel);
  }
  // saiu da função, saiu da lista
  await funcoes();
  assert.deepEqual(await noGuia(), ["ana", "novato"]);
});

test("ferramentas do caminhão: sem ninguém com função, a regra de antes; com alguém, só quem tem função", async () => {
  const f = await ferramentas(db, c);
  const respostas = Object.fromEntries(Object.values(f).map((id) => [id, "boa"]));
  const vistorias = (de) =>
    fora("cam_vistoria", async (feito_por) => vistoria(c.c1, respostas, { de, feito_por }));
  assert.deepEqual(await vistorias("caminhao"), ["novato"]);
  for (const papel of ["tecnico", "engenheiro", "supervisor", "almoxarife"]) {
    await funcoes([c.novato, papel]);
    assert.deepEqual(await vistorias("caminhao"), ["joao", "pedro", "ze", "ana"], papel);
  }
  // as do eletricista não mudam: a lista dele é outra, e sem ninguém marcado nela ninguém está fora (0210)
  assert.deepEqual(await vistorias("eletricista"), []);
  await db.query("update funcionario set ativo = false where id = $1", [c.novato]);
  assert.deepEqual(await vistorias("caminhao"), ["novato"]); // saiu da empresa: volta a de antes
});

test("uma função por pessoa ativa, também direto no banco", async () => {
  await funcoes([c.ana, "tecnico"], [c.ze, "tecnico"]);
  await recusa(
    db.query(
      "insert into cam_pessoa (empresa_id, papel, funcionario_id, nome) values ($1, 'supervisor', $2, 'Ana')",
      [c.e1, c.ana]
    ),
    /cam_pessoa_empresa_uidx/
  );
  await recusa(
    db.query(
      "insert into cam_pessoa (empresa_id, papel, caminhao_id, funcionario_id, nome) values ($1, 'tecnico', $2, $3, 'X')",
      [c.e1, c.c1, c.novato]
    ),
    /cam_pessoa_papel_chk/
  );
});

// ---------------------------------------------------------------------------------------------------------------
// O que o celular baixa
// ---------------------------------------------------------------------------------------------------------------
test("sem os guias e sem ninguém com função, o celular recebe o de hoje mais as chaves novas", async () => {
  const b = await srv(db, "cam_baixar", [c.cel]);
  assert.deepEqual(Object.keys(b).sort(), [
    "agora",
    "avisos",
    "caminhoes",
    "empresa",
    "ferramentas",
    "gestor",
    "guia",
    "hoje",
    "laudos", // 0207
    "modelo",
    "substituto",
    "trabalha_hoje",
  ]);
  assert.equal(b.guia, null);
  const x = b.caminhoes[0];
  assert.deepEqual(Object.keys(x).sort(), [
    "abastecimento",
    "apelido",
    "equipe",
    "ferramentas_dif",
    "guia",
    "hoje",
    "id",
    "km_atual",
    "km_dia",
    "modelo",
    "parado",
    "pendencias",
    "placa",
    "problemas",
    "sem_uso",
    "sem_uso_motivo",
    "tem_banheiro",
    "tem_cabine",
    "tem_cesto",
    "tem_controle_remoto",
    "tem_escada",
    "tem_munck",
    "tem_tacografo",
  ]);
  assert.deepEqual([x.guia, x.tem_cabine, x.tem_controle_remoto], [null, false, null]);
  assert.deepEqual(
    x.equipe.map((p) => [p.nome, p.papeis]),
    [
      ["Ana da Turma", ["turma"]],
      ["João Motorista", ["dirige"]],
      ["Pedro Operador", ["opera", "turma"]],
      ["Zé Encarregado", ["encarregado"]],
    ]
  );
});

test("com os guias ligados vêm só os 83 da pessoa, os lugares, o mês e os técnicos", async () => {
  await ligar();
  await funcoes([c.ana, "tecnico"], [c.novato, "supervisor"]);
  const b = await srv(db, "cam_baixar", [c.cel]);
  const [a, m] = dia().split("-").map(Number);
  assert.deepEqual(
    [b.guia.mes, b.guia.ultimo_dia, b.guia.versao, b.guia.lugares.length, b.guia.tecnicos],
    [
      dia().slice(0, 7),
      new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10),
      1,
      9,
      [{ id: c.ana, nome: "Ana da Turma" }],
    ]
  );
  assert.deepEqual(
    b.guia.itens,
    ITENS.filter((i) => i.lugar)
  );
  assert.equal(b.guia.itens.length, 83);
});

test("quem tem função na empresa está na equipe de todos os caminhões, uma vez só, com o resumo do CPF", async () => {
  await funcoes([c.ana, "tecnico"], [c.novato, "almoxarife"]);
  const [um1, dois] = (await srv(db, "cam_baixar", [c.cel])).caminhoes;
  const papeis = (x) => Object.fromEntries(x.equipe.map((p) => [p.nome, p.papeis]));
  assert.deepEqual(papeis(um1), {
    "Ana da Turma": ["tecnico", "turma"],
    "João Motorista": ["dirige"],
    Novato: ["almoxarife"],
    "Pedro Operador": ["opera", "turma"],
    "Zé Encarregado": ["encarregado"],
  });
  assert.deepEqual(papeis(dois), {
    "Ana da Turma": ["tecnico"],
    "João Motorista": ["dirige"],
    Novato: ["almoxarife"],
  });
  assert.ok(dois.equipe.every((p) => /^[0-9a-f]{3}$/.test(p.confere)));
});

// ---------------------------------------------------------------------------------------------------------------
// Uma empresa não alcança a outra
// ---------------------------------------------------------------------------------------------------------------
test("empresa não alcança a outra: nem pelo celular, nem pela tela, nem direto no banco", async () => {
  await rpc(db, c.admin2, "cam_salvar_ficha", [c.c9, { apelido: "Caminhão 1" }]);
  const g = await guia(db, c.c2, { caminhao_id: c.c9 });
  await separa(g, /caminhão não encontrado/);
  assert.equal(await guardado(g.id), undefined);

  await ligar();
  assert.deepEqual(await doSistema(c.c9), []); // a outra empresa não ligou
  const p = await doControle(c.c1, "idade_munck");
  await recusa(rpc(db, c.admin2, "cam_decidir", [p.id, "troca", { data_limite: dia(9) }]), /./);
  await recusa(ficha(c.c9, {}), /./);
  await recusa(lancar(c.c9, "licenciamento"), /./);
  await recusa(
    db.query(
      `insert into cam_documento (empresa_id, caminhao_id, tipo, dia, por_nome, por_email)
       values ($1, $2, 'licenciamento', current_date, 'x', 'x')`,
      [c.e1, c.c9]
    ),
    /empresa/
  );
  // a função marcada aqui não aparece na equipe de lá
  await funcoes([c.novato, "tecnico"]);
  assert.deepEqual(
    (await um(db, "select public._cam_caminhao_json($1) as x", [c.c9])).x.equipe,
    []
  );
});
