// 0210, a manutenção na vistoria das ferramentas: "precisa de manutenção" abre a pendência, "ainda não voltou" a mantém
// sem apagar o que foi dito no primeiro dia, e BOM fecha. E só há quem esteja fora da lista quando há alguém nela.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import {
  agora,
  cenario,
  cpf,
  dia,
  ENVIO,
  enviar,
  ferramentas,
  fila,
  funcao,
  haDias,
  liberar,
  limparFila,
  MANUTENCAO,
  novoBanco,
  novoId,
  reaplicar,
  recusa,
  rpc,
  sha,
  srv,
  todos,
  um,
  vistoria,
} from "./banco.mjs";

const db = await novoBanco();
let c;
let f;
beforeEach(async () => {
  c = await cenario(db);
  f = await ferramentas(db, c);
  await limparFila(db);
});
after(() => db.close());

const PRECISA = { resposta: "manutencao", texto: "Cabo frouxo" };
const irregular = () => rpc(db, c.ver, "cam_irregular", [c.e1]);
const abertas = async () => (await irregular()).ferramentas;
const resolvidas = async () =>
  (await irregular()).ferramentas_resolvidas.map((x) => [x.ferramenta, x.tipo, x.como, x.por]);
const dita = (p) => [p.ferramenta, p.tipo, p.faltam, p.texto];
const noCelular = (r) => r.caminhoes[0].pendencias.map((x) => [x.id, x.tipo]);
const pessoas = (caminhao, lista) => rpc(db, c.sst, "cam_salvar_pessoas", [caminhao, lista]);
const arquivos = (...pontos) =>
  pontos.map((ponto) => ({ id: novoId(), ponto, n: 1, sha256: sha(novoId()) }));

/** Manda e confere que o banco entendeu tudo. */
async function mandar(registros) {
  const r = await enviar(db, c.cel, registros);
  for (const x of r.registros) assert.ok(x.ok && !x.separado, JSON.stringify(x));
  return r;
}
/** A vistoria do Caminhão 1, com uma ferramenta só. */
const uma = (ferramenta, resposta, inicio, extra = {}) =>
  vistoria(c.c1, { [ferramenta]: resposta }, { inicio, ...extra });
/** Agora mesmo: depois do que o escritório acabou de fazer. */
const jaJa = () => {
  const quando = new Date(Date.now() + 1000).toISOString();
  return [quando, { fim: quando }];
};

test("as duas respostas novas entram; a que ninguém conhece fica separada", async () => {
  const v = vistoria(c.c1, {
    [f["Cinto paraquedista"]]: "boa",
    [f.Cones]: PRECISA,
    [f["Escada de extensão"]]: "na_manutencao",
  });
  await mandar(v);
  const ver = await rpc(db, c.ver, "cam_vistoria_ver", [v.id]);
  assert.deepEqual(
    ver.itens.map((i) => [i.nome, i.resposta, i.texto]),
    [
      ["Cinto paraquedista", "boa", null],
      ["Cones", "manutencao", "Cabo frouxo"],
      ["Escada de extensão", "na_manutencao", null],
    ]
  );
  // "manutencao" soma as duas respostas, como sempre somou; "na_manutencao" diz quantas delas ainda não voltaram
  assert.deepEqual(
    [ver.total, ver.boas, ver.faltando, ver.quebradas, ver.manutencao, ver.sem_resposta],
    [3, 1, 0, 0, 2, 0]
  );
  assert.equal(ver.na_manutencao, 1);

  const torta = vistoria(c.c1, { [f.Cones]: "em_manutencao" });
  assert.equal((await enviar(db, c.cel, torta)).registros[0].separado, "nao_entendido");
  const { erro } = await um(db, "select erro from cam_envio where id = $1", [torta.id]);
  assert.equal(erro, "resposta desconhecida: em_manutencao");
  await recusa(
    db.query(
      `insert into cam_vistoria_item (vistoria_id, ferramenta_id, empresa_id, nome, quantidade, resposta)
       values ($1, $2, $3, 'Alicate', 1, 'em_manutencao')`,
      [v.id, f["Alicate universal"], c.e1]
    ),
    /cam_vistoria_item_resposta_check/
  );
});

test("precisa de manutenção: vai para o gestor e para o celular, com o que a pessoa disse, a foto e a voz", async () => {
  const pontos = [f.Cones, `audio:${f.Cones}`];
  const r = await mandar(uma(f.Cones, PRECISA, agora(20), { arquivos: arquivos(...pontos) }));
  const [p] = await abertas();
  assert.deepEqual(dita(p), ["Cones", "manutencao", null, "Cabo frouxo"]);
  assert.equal(p.por, "João Motorista");
  assert.equal(p.quantidade, 20); // quantas a lista pede: é quantas podem ir para o conserto
  assert.deepEqual(
    p.arquivos.map((a) => a.ponto),
    pontos
  );
  assert.deepEqual(noCelular(r), [[p.id, "manutencao"]]);
  assert.equal(r.caminhoes[0].hoje.ferramentas.manutencao, 1);
  const [painel] = (await rpc(db, c.ver, "cam_painel", [c.e1, null])).caminhoes;
  assert.equal(painel.ferramentas.abertas, 1);
  assert.deepEqual(
    painel.ferramentas.vistorias.map((x) => [x.manutencao, x.quebradas, x.boas]),
    [[1, 0, 0]]
  );
});

test("ainda não voltou: é a mesma, com o texto, a foto e a voz do primeiro dia, e vista de novo", async () => {
  await mandar(
    uma(f.Cones, PRECISA, haDias(2), { arquivos: arquivos(f.Cones, `audio:${f.Cones}`) })
  );
  const [{ visto_em: primeiro, ...antes }] = await abertas();
  assert.equal(antes.arquivos.length, 2);
  // nos outros dias quem confere é a Ana
  const feito_por = { id: c.ana, nome: "Ana", cpf: c.cpf.ana };
  const naoVoltou = (inicio) => uma(f.Cones, "na_manutencao", inicio, { feito_por });
  const hoje = naoVoltou(agora(20));
  const r = await mandar([naoVoltou(haDias(1)), hoje]);
  const lista = await abertas();
  assert.equal(lista.length, 1);
  const [{ visto_em: ultimo, ...depois }] = lista;
  assert.deepEqual(depois, antes); // só mudou quando foi vista
  assert.equal(new Date(ultimo).toISOString(), hoje.dados.fim);
  assert.notEqual(ultimo, primeiro);
  assert.deepEqual(noCelular(r), [[antes.id, "manutencao"]]);
  const { por, manutencao } = r.caminhoes[0].hoje.ferramentas;
  assert.deepEqual([por, manutencao], ["Ana da Turma", 1]);
});

test("voltou e está boa: fecha sozinha, e a lista das resolvidas diz que era manutenção", async () => {
  const r = await mandar([
    uma(f.Cones, PRECISA, haDias(2)),
    uma(f.Cones, "na_manutencao", haDias(1)),
    uma(f.Cones, "boa", agora(20)),
  ]);
  assert.deepEqual(noCelular(r), []);
  assert.deepEqual(await abertas(), []);
  assert.deepEqual(await resolvidas(), [["Cones", "manutencao", "conferida", "João Motorista"]]);
});

test("o escritório disse que consertou, e a equipe diz que não voltou: é outra, sem texto", async () => {
  await mandar(uma(f.Cones, PRECISA, haDias(1)));
  const [{ id }] = await abertas();
  await rpc(db, c.sst, "cam_ferramenta_resolver", [id, "consertou", null]);
  // esta foi feita antes de o escritório resolver, e só chegou depois: não abre outra
  await mandar(uma(f.Cones, "na_manutencao", agora(30)));
  assert.deepEqual(await abertas(), []);

  const r = await mandar(uma(f.Cones, "na_manutencao", ...jaJa()));
  const [nova] = await abertas();
  assert.notEqual(nova.id, id);
  assert.deepEqual(dita(nova), ["Cones", "manutencao", null, null]);
  assert.deepEqual(nova.arquivos, []);
  assert.deepEqual(noCelular(r), [[nova.id, "manutencao"]]);
  assert.deepEqual(await resolvidas(), [["Cones", "manutencao", "consertou", "Rita da Segurança"]]);
  // o que disserem agora entra nela
  await mandar(uma(f.Cones, PRECISA, ...jaJa()));
  assert.deepEqual(
    (await abertas()).map((p) => [p.id, ...dita(p)]),
    [[nova.id, "Cones", "manutencao", null, "Cabo frouxo"]]
  );
});

test("sem internet, fora de ordem: vale a hora em que foi feita", async () => {
  // o "não voltou" de hoje chega antes do "precisa" de anteontem: uma só, com o que foi dito primeiro
  await mandar(uma(f.Cones, "na_manutencao", agora(20)));
  const [primeira] = await abertas();
  assert.deepEqual(dita(primeira), ["Cones", "manutencao", null, null]);
  await mandar(uma(f.Cones, PRECISA, haDias(2)));
  const mesma = [primeira.id, "Cones", "manutencao", null, "Cabo frouxo", primeira.visto_em];
  const lista = async () => (await abertas()).map((p) => [p.id, ...dita(p), p.visto_em]);
  assert.deepEqual(await lista(), [mesma]);

  // o BOM de ontem chega depois do "não voltou" de hoje: não fecha
  const cinto = f["Cinto paraquedista"];
  await mandar(uma(cinto, PRECISA, haDias(2)));
  await mandar(uma(cinto, "na_manutencao", agora(20)));
  await mandar(uma(cinto, "boa", haDias(1)));
  assert.deepEqual((await abertas()).map((p) => p.ferramenta).sort(), [
    "Cinto paraquedista",
    "Cones",
  ]);
  assert.deepEqual(await resolvidas(), []);

  // o "não voltou" de ontem chega depois do BOM de hoje: nasce resolvida, e nem aqui aparece com outro nome
  const escada = f["Escada de extensão"];
  await mandar(uma(escada, "boa", agora(20)));
  await mandar(uma(escada, "na_manutencao", haDias(1)));
  assert.equal((await abertas()).length, 2);
  assert.deepEqual(await resolvidas(), [
    ["Escada de extensão", "manutencao", "conferida", "João Motorista"],
  ]);
});

test("uma só: era manutenção e agora falta, ou o contrário: é a mesma, e vale o que foi dito por último", async () => {
  const { itens } = await rpc(db, c.sst, "cam_ferramentas_salvar", [
    c.e1,
    [{ nome: "Trena", caminhao: true }],
  ]);
  const trena = itens.find((i) => i.nome === "Trena").id;
  const passos = [
    [5, PRECISA, ["manutencao", null, "Cabo frouxo"]],
    [4, { resposta: "falta", faltam: 1 }, ["falta", 1, null]],
    [3, "na_manutencao", ["falta", 1, null]], // de um celular sem internet, com a lista antiga
    [2, { resposta: "manutencao", texto: "Fita rasgada" }, ["manutencao", null, "Fita rasgada"]],
    [1, { resposta: "quebrada", texto: "Partiu" }, ["quebrada", null, "Partiu"]],
  ];
  const ids = new Set();
  for (const [dias, resposta, esperado] of passos) {
    await mandar(uma(trena, resposta, haDias(dias)));
    const lista = await abertas();
    assert.deepEqual(
      lista.map((p) => dita(p).slice(1)),
      [esperado]
    );
    ids.add(lista[0].id);
  }
  assert.equal(ids.size, 1);
  const mes = await rpc(db, c.ver, "cam_relatorio_mes", [c.e1, dia(-5)]);
  assert.equal(mes.caminhoes[0].ferramentas_ruins, 1); // no relatório do mês também é uma só
  // depois de resolvida, vale o mesmo: o último que disse alguma coisa foi "quebrada"
  await mandar([uma(trena, "na_manutencao", agora(40)), uma(trena, "boa", agora(20))]);
  assert.deepEqual(await abertas(), []);
  assert.deepEqual(await resolvidas(), [["Trena", "quebrada", "conferida", "João Motorista"]]);
});

test("várias iguais: uma precisa de manutenção e depois outra aparece ruim: a manutenção não some", async () => {
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), true, null]);
  // os Cones são 20: o RUIM de depois é das outras. Muda o que foi dito; a manutenção continua na lista
  const passos = [
    [4, PRECISA, ["manutencao", null, "Cabo frouxo"]],
    [3, { resposta: "manutencao", texto: "Fita rasgada" }, ["manutencao", null, "Fita rasgada"]],
    // a falta vem sem texto: fica o que foi dito por último da que precisa de manutenção, que é o que vai no papel
    [2, { resposta: "falta", faltam: 3 }, ["manutencao", 3, "Fita rasgada"]],
    [1, { resposta: "quebrada", texto: "Partiu" }, ["manutencao", null, "Partiu"]],
  ];
  const ids = new Set();
  let r;
  for (const [dias, resposta, esperado] of passos) {
    r = await mandar(uma(f.Cones, resposta, haDias(dias)));
    const lista = await abertas();
    assert.deepEqual(
      lista.map((p) => dita(p).slice(1)),
      [esperado]
    );
    ids.add(lista[0].id);
  }
  assert.equal(ids.size, 1);
  // o celular continua perguntando se ela já voltou, e o aviso da tarde conta como manutenção
  assert.deepEqual(noCelular(r), [[[...ids][0], "manutencao"]]);
  await limparFila(db);
  await srv(db, "cam_avisos_tarde");
  const { texto } = (await fila(db)).find((x) => x.telefone === "31900000001");
  assert.deepEqual(
    texto.split("\n").filter((l) => l.includes("Ferramentas")),
    ["• Ferramentas, Caminhão 1: 1 para manutenção."]
  );
  // BOM fecha, e a lista das resolvidas segue a mesma regra
  await mandar(uma(f.Cones, "boa", agora(20)));
  assert.deepEqual(await abertas(), []);
  assert.deepEqual(await resolvidas(), [["Cones", "manutencao", "conferida", "João Motorista"]]);
});

test("várias iguais: sem ninguém ter dito manutenção, vale o que foi dito por último", async () => {
  // "ainda não voltou" sozinho não segura o tipo: a que voltou do envio sem conserto tem de voltar a ser o que era
  for (const [dias, resposta, esperado] of [
    [3, { resposta: "quebrada", texto: "Venceu" }, ["quebrada", null, "Venceu"]],
    [2, "na_manutencao", ["quebrada", null, "Venceu"]],
    [1, { resposta: "falta", faltam: 2 }, ["falta", 2, null]],
  ]) {
    await mandar(uma(f.Cones, resposta, haDias(dias)));
    assert.deepEqual(
      (await abertas()).map((p) => dita(p).slice(1)),
      [esperado]
    );
  }
});

test("a do eletricista é dele: o que ele diz num caminhão vale nos outros, e não mexe na do colega", async () => {
  const alicate = f["Alicate universal"];
  await pessoas(c.c1, [
    { funcionario_id: c.pedro, papeis: ["eletricista"] },
    { funcionario_id: c.ana, papeis: ["eletricista"] },
  ]);
  const celPedro = await liberar(db, c.pedro);
  const de = (id, caminhao, resposta, inicio) =>
    vistoria(caminhao, { [alicate]: resposta }, { de: "eletricista", feito_por: { id }, inicio });
  await mandar([
    de(c.pedro, c.c1, PRECISA, haDias(1)),
    de(c.ana, c.c1, { resposta: "manutencao", texto: "Sem corte" }, haDias(1)),
    de(c.pedro, c.c2, "na_manutencao", agora(20)),
    de(c.ana, c.c1, "boa", agora(20)),
  ]);
  assert.deepEqual(
    (await abertas()).map((p) => [p.quem, ...dita(p)]),
    [["Pedro Operador", "Alicate universal", "manutencao", null, "Cabo frouxo"]]
  );
  const { caminhoes } = await srv(db, "cam_baixar", [celPedro]);
  assert.deepEqual(
    caminhoes[0].pendencias.map((x) => [x.de, x.funcionario_id, x.tipo]),
    [["eletricista", c.pedro, "manutencao"]]
  );
});

test("fim da tarde: a linha das ferramentas conta também as que vão para a manutenção", async () => {
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), true, null]);
  const { itens } = await rpc(db, c.sst, "cam_ferramentas_salvar", [
    c.e1,
    [
      { nome: "Cavalete", caminhao: true },
      { nome: "Trena", caminhao: true },
    ],
  ]);
  const id = (nome) => itens.find((i) => i.nome === nome).id;
  await mandar([
    uma(f.Cones, PRECISA, haDias(1)),
    uma(f.Cones, "na_manutencao", agora(20)),
    vistoria(c.c2, {
      [id("Cones")]: "falta",
      [id("Cinto paraquedista")]: "quebrada",
      [id("Cavalete")]: "quebrada",
      [id("Trena")]: PRECISA,
    }),
  ]);
  await limparFila(db);
  await srv(db, "cam_avisos_tarde");
  const { texto } = (await fila(db)).find((x) => x.telefone === "31900000001");
  assert.deepEqual(
    texto.split("\n").filter((l) => l.includes("Ferramentas")),
    [
      "• Ferramentas, Caminhão 1: 1 para manutenção.",
      "• Ferramentas, Caminhão 2: falta 1, 2 com defeito, 1 para manutenção.",
    ]
  );
});

// ---------------------------------------------------------------------------------------------------------------
// Quem está fora da lista
// ---------------------------------------------------------------------------------------------------------------
/** Quem saiu marcado como fora da lista. Carlos não é do cadastro: chega sem id. */
async function fora(de) {
  const quem = ["joao", "ana", "novato", "carlos"];
  const feitas = quem.map((k) =>
    vistoria(
      c.c1,
      { [f["Cinto paraquedista"]]: "boa" },
      { de, feito_por: { id: c[k] ?? null, nome: k, cpf: c.cpf[k] ?? cpf(99) } }
    )
  );
  await mandar(feitas);
  const marcadas = await todos(
    db,
    "select id from cam_vistoria where id = any ($1) and fora_da_lista",
    [feitas.map((v) => v.id)]
  );
  return quem.filter((_, i) => marcadas.some((x) => x.id === feitas[i].id));
}

test("as do caminhão: sem ninguém marcado, ninguém está fora; com alguém, só quem não está nela", async () => {
  assert.deepEqual(await fora("caminhao"), ["novato", "carlos"]); // João e Ana trabalham nele
  await pessoas(c.c1, []); // o João continua no Caminhão 2, que é outra lista
  assert.deepEqual(await fora("caminhao"), []);
  // com alguém com função na empresa, a lista é a de quem tem função
  await rpc(db, c.sst, "cam_equipe_salvar", [
    c.e1,
    [{ funcionario_id: c.ana, papel: "almoxarife" }],
  ]);
  assert.deepEqual(await fora("caminhao"), ["joao", "novato", "carlos"]);
  // quem saiu da empresa não conta: a lista ficou vazia
  await db.query("update funcionario set ativo = false where id = $1", [c.ana]);
  assert.deepEqual(await fora("caminhao"), []);
});

test("as do eletricista: a lista é a de todos os eletricistas da empresa", async () => {
  await rpc(db, c.admin2, "cam_salvar_pessoas", [
    c.c9,
    [{ funcionario_id: c.deFora, papeis: ["eletricista"] }], // o da outra empresa não conta
  ]);
  assert.deepEqual(await fora("eletricista"), []);
  await pessoas(c.c2, [{ funcionario_id: c.ana, papeis: ["eletricista"] }]);
  assert.deepEqual(await fora("eletricista"), ["joao", "novato", "carlos"]);
  await db.query("update funcionario set ativo = false where id = $1", [c.ana]);
  assert.deepEqual(await fora("eletricista"), []);
});

test("sem nenhum envio, a lista das pendências é a mesma aqui e na 0211, que a refaz", async () => {
  const daqui = "_cam_pendencias_da_0210";
  await db.exec(
    funcao(MANUTENCAO, "_cam_pendencias").replace("public._cam_pendencias(", `public.${daqui}(`)
  );
  // as histórias de todos os testes acima, cada um na sua empresa; e também as que já tinham fechado
  await db.exec(
    "begin; set local session_replication_role = replica; delete from public.cam_pendencia_baixa"
  );
  try {
    assert.equal((await um(db, "select count(*)::int as n from public.cam_manutencao")).n, 0);
    const lista = (nome) =>
      todos(
        db,
        `select x.* from public.empresa e cross join lateral public.${nome}(e.id) x order by x.id`
      );
    const antes = await lista(daqui);
    assert.ok(antes.length >= 15, String(antes.length));
    assert.deepEqual([...new Set(antes.map((x) => x.tipo))].sort(), [
      "falta",
      "manutencao",
      "quebrada",
    ]);
    assert.deepEqual(await lista("_cam_pendencias"), antes);
  } finally {
    await db.exec(`rollback; drop function public.${daqui}(uuid)`);
  }
});

test("rodar de novo não muda nada: nem a lista, nem a regra da coluna, nem quem chama cada função", async () => {
  await mandar([uma(f.Cones, PRECISA, haDias(1)), uma(f.Cones, "na_manutencao", agora(20))]);
  const tudo = async () => ({
    lista: await abertas(),
    regras: await todos(
      db,
      `select conname, pg_get_constraintdef(oid) as regra from pg_constraint
        where conrelid = 'public.cam_vistoria_item'::regclass and contype = 'c'`
    ),
    funcoes: await todos(
      db,
      `select p.oid::regprocedure::text as nome, md5(p.prosrc) as corpo, p.proacl::text as quem,
              has_function_privilege('authenticated', p.oid, 'execute') as tela
         from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like any ('{cam\\_%,\\_cam\\_%}')
        order by 1`
    ),
  });
  const antes = await tudo();
  assert.deepEqual(
    antes.regras.map((x) => x.conname),
    ["cam_vistoria_item_resposta_check"]
  );
  const daTela = (nome) => antes.funcoes.find((x) => x.nome.startsWith(`${nome}(`)).tela;
  for (const nome of ["_cam_receber_vistoria", "_cam_pendencias", "_cam_vistoria_json"])
    assert.equal(daTela(nome), false, nome);
  assert.equal(daTela("cam_irregular"), true);
  await reaplicar(db);
  await reaplicar(db);
  assert.deepEqual(await tudo(), antes);
});
