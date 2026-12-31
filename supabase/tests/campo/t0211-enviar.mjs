// 0211, enviar para manutenção: a ferramenta com o laudo vencido vai para o laboratório, a quebrada vai para conserto e o
// defeito do caminhão vai para a oficina, cada envio com a sua lista. Enquanto está fora, o celular e o aviso da tarde
// sabem. O que voltou bom sai da lista sozinho; o que voltou sem conserto continua nela.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import {
  agora,
  aplicar,
  cenario,
  dia,
  documento,
  ENVIO,
  enviar,
  ferramentas,
  fila,
  funcao,
  haDias,
  LABORATORIO,
  liberar,
  limparFila,
  MANUTENCAO,
  noPassado,
  novoBanco,
  novoId,
  problema,
  reaplicar,
  recusa,
  rpc,
  situacao,
  srv,
  todos,
  um,
  vistoria,
} from "./banco.mjs";

const db = await novoBanco();
let c;
let f;
let lab; // um fornecedor do cadastro
beforeEach(async () => {
  c = await cenario(db);
  f = await ferramentas(db, c);
  lab = await fornecedor({
    nome_razao: "Ensaios Exemplo Ltda",
    nome_fantasia: "Laboratório Exemplo",
    telefone: "(31) 3000-0001",
    cnpj: "11.111.111/0001-11",
  });
  await limparFila(db);
});
after(() => db.close());

const CINTO = "Cinto paraquedista";
const ESCADA = "Escada de extensão";
const VENCEU = { resposta: "quebrada", texto: "Venceu" };
const PRECISA = { resposta: "manutencao", texto: "Costura solta" };
const FALTA = { resposta: "falta", faltam: 1 };
const SOLTA = { resposta: "quebrada", texto: "Fivela solta" };
const ESCRITA = [{ nome: "Vara de manobra" }]; // quando não importa o que vai

/** A frase inteira, como a tela mostra. */
const diz = (promessa, frase) =>
  recusa(promessa, new RegExp(`^${frase.replace(/[.?()]/g, "\\$&")}$`));

async function fornecedor(dados, empresa = c.e1) {
  const linha = { id: novoId(), empresa_id: empresa, nome_razao: "Oficina Exemplo", ...dados };
  await db.query(
    `insert into public.fornecedor (${Object.keys(linha)})
     values (${Object.keys(linha).map((_, i) => `$${i + 1}`)})`,
    Object.values(linha)
  );
  return linha.id;
}

// ─── O escritório ───────────────────────────────────────────────────────────
/** Um envio para o laboratório, ou o que `extra` disser. */
const envia = (itens, extra = {}, sessao = c.sst, empresa = c.e1) =>
  rpc(db, sessao, "cam_manutencao_enviar", [
    empresa,
    { id: novoId(), tipo: "laboratorio", fornecedor_id: lab, itens, ...extra },
  ]);
const paraOficina = (itens, extra) =>
  envia(itens, { tipo: "oficina", caminhao_id: c.c1, ...extra });
const volta = (id, itens, extra = {}, sessao = c.sst) =>
  rpc(db, sessao, "cam_manutencao_voltou", [id, { itens, ...extra }]);
const cancela = (id, motivo = "Foi engano", sessao = c.sst) =>
  rpc(db, sessao, "cam_manutencao_cancelar", [id, motivo]);
const anexa = (id, ref = `laudos/${c.e1}/novo.pdf`, nome = "Laudo novo.pdf", sessao = c.sst) =>
  rpc(db, sessao, "cam_manutencao_anexar", [id, ref, nome]);
const lista = (sessao = c.ver) => rpc(db, sessao, "cam_manutencoes", [c.e1]);
const situacoes = (envio) => envio.itens.map((i) => [i.situacao, i.boas, i.sem_conserto, i.fora]);

const irregular = () => rpc(db, c.ver, "cam_irregular", [c.e1]);
const abertas = async () => (await irregular()).ferramentas;
const oQueFicou = async () => (await abertas()).map((x) => [x.ferramenta, x.tipo, x.texto]);
const resolver = (id, como) => rpc(db, c.sst, "cam_ferramenta_resolver", [id, como, null]);

// ─── O campo ────────────────────────────────────────────────────────────────
const respostas = (doNome) =>
  Object.fromEntries(Object.entries(doNome).map(([nome, r]) => [f[nome], r]));
/** A vistoria do Caminhão 1. Devolve o número da pendência de cada ferramenta que ficou na lista. */
async function vistoriar(doNome, extra) {
  const r = await enviar(db, c.cel, vistoria(c.c1, respostas(doNome), extra));
  assert.ok(r.registros[0].ok && !r.registros[0].separado, JSON.stringify(r.registros[0]));
  return Object.fromEntries((await abertas()).map((p) => [p.ferramenta, p.id]));
}
/** O envio foi registrado naquele dia, às 15h: o teste anda no tempo. */
const registradoHa = (envio, dias) =>
  noPassado(db, "update public.cam_manutencao set em = $2 where id = $1", [
    envio.id,
    haDias(dias, 15),
  ]);
/** A hora de uma vistoria feita agora, mais nova que o envio já gravado: o banco não deixa passar da hora de chegada. */
const agoraMesmo = () => {
  const quando = new Date(Date.now() + 1000).toISOString();
  return { inicio: quando, fim: quando };
};
/** O que o celular recebe: { ferramenta: [tipo, fora] }. */
async function noCelular(cel = c.cel, caminhao = 0) {
  const nomes = Object.fromEntries(Object.entries(f).map(([nome, id]) => [id, nome]));
  const { caminhoes } = await srv(db, "cam_baixar", [cel]);
  return Object.fromEntries(
    caminhoes[caminhao].pendencias.map((p) => [nomes[p.ferramenta_id], [p.tipo, p.fora]])
  );
}
/** Um defeito do caminhão, visto no celular. Devolve o número dele. */
async function defeito(item, extra = {}, caminhao = c.c1) {
  const p = problema(caminhao, item, extra);
  assert.deepEqual((await enviar(db, c.cel, p)).registros, [{ id: p.id, ok: true }]);
  return p.id;
}
const consertar = (id) =>
  rpc(db, c.gestor, "cam_registrar_conserto", [
    id,
    { feito: "Trocou", quem_fez: "Oficina Exemplo", dia: dia(), pode_voltar: true },
  ]);

// ─── Mandar ─────────────────────────────────────────────────────────────────

test("laboratório: o envio sai com número, e o nome, o caminhão e o fornecedor vêm do cadastro", async () => {
  const p = await vistoriar({ Cones: VENCEU, [CINTO]: PRECISA }, { inicio: haDias(1) });
  const id = novoId();
  const envio = await envia(
    [
      {
        pendencia_id: p.Cones,
        nome: "outro nome",
        quantidade: 3,
        motivo: "Laudo vencido",
        serie: "S-0101, S-0102",
        vence: "02/01/2027",
      },
      { pendencia_id: p[CINTO], motivo: " " },
      { nome: "  Vara   de manobra ", quantidade: 2 },
    ],
    { id, saiu_em: dia(-1), volta_prevista: dia(9), observacao: "Com urgência" }
  );
  const { em, itens, ...resto } = envio;
  assert.ok(new Date(em) <= new Date());
  assert.deepEqual(resto, {
    id,
    numero: 1,
    tipo: "laboratorio",
    caminhao_id: null,
    caminhao: null,
    fornecedor_id: lab,
    fornecedor: "Laboratório Exemplo",
    fornecedor_telefone: "(31) 3000-0001",
    fornecedor_cnpj: "11.111.111/0001-11",
    saiu_em: dia(-1),
    volta_prevista: dia(9),
    observacao: "Com urgência",
    por: "Rita da Segurança",
    voltou_em: null,
    voltou_por: null,
    cancelado_em: null,
    cancelado_por: null,
    cancelado_motivo: null,
    aberto: true,
    arquivos: [],
  });
  const linha = (dados) => ({
    pendencia_id: null,
    problema_id: null,
    // da peça do cadastro e do laudo novo (0215)
    cadastro_id: null,
    com: null,
    laudo_numero: null,
    laudo_vence: null,
    caminhao: "Caminhão 1",
    quem: null,
    quantidade: 1,
    motivo: null,
    serie: null,
    vence: null,
    boas: 0,
    sem_conserto: 0,
    fora: dados.quantidade ?? 1,
    situacao: "fora",
    volta_texto: null,
    depois: null,
    boa_em: null,
    ...dados,
  });
  assert.deepEqual(
    itens.map(({ id: _, ...x }) => x),
    [
      linha({
        pendencia_id: p.Cones,
        nome: "Cones",
        quantidade: 3,
        motivo: "Laudo vencido",
        serie: "S-0101, S-0102",
        vence: "02/01/2027",
      }),
      linha({ pendencia_id: p[CINTO], nome: CINTO }),
      linha({ nome: "Vara de manobra", caminhao: null, quantidade: 2 }),
    ]
  );
  // a tela recebe o mesmo, e quem só vê também
  assert.deepEqual(await lista(), { hoje: dia(), posso_editar: false, envios: [envio] });
  assert.equal((await lista(c.sst)).posso_editar, true);
});

test("cada empresa tem a sua numeração, e uma não vê os envios da outra", async () => {
  const deLa = await fornecedor({}, c.e2);
  const la = await envia(ESCRITA, { fornecedor_id: deLa }, c.admin2, c.e2);
  const daqui = [await envia(ESCRITA), await envia(ESCRITA, { tipo: "conserto" })];
  assert.deepEqual([la.numero, ...daqui.map((e) => e.numero)], [1, 1, 2]);
  assert.deepEqual((await lista()).envios, daqui);
  assert.deepEqual((await rpc(db, c.admin2, "cam_manutencoes", [c.e2])).envios, [la]);
});

test("clique duplo: o mesmo envio de novo devolve o que já existe; o número de outra empresa não grava", async () => {
  const p = await vistoriar({ Cones: VENCEU });
  const id = novoId();
  const envio = await envia([{ pendencia_id: p.Cones, quantidade: 3 }], { id });
  assert.deepEqual(await envia([{ pendencia_id: p.Cones, quantidade: 3 }], { id }), envio);
  assert.deepEqual(await envia(ESCRITA, { id, tipo: "conserto" }), envio);
  assert.deepEqual((await lista()).envios, [envio]);

  const naoDeu = "Não deu para gravar. Atualize a tela e tente de novo.";
  const deLa = await fornecedor({}, c.e2);
  await diz(envia(ESCRITA, { id, fornecedor_id: deLa }, c.admin2, c.e2), naoDeu);
  assert.deepEqual((await rpc(db, c.admin2, "cam_manutencoes", [c.e2])).envios, []);
  for (const semNumero of [undefined, "", "x"])
    await diz(envia(ESCRITA, { id: semNumero }), naoDeu);
});

test("dois ao mesmo tempo: cada um espera a vez antes de conferir, e a mesma ferramenta só vai em um envio", async () => {
  const p = await vistoriar({ Cones: VENCEU, [CINTO]: SOLTA });
  // Aqui há uma conexão só: a trava de mentira faz o que o outro fez enquanto este esperava a vez.
  const { trava } = await um(
    db,
    "select pg_get_functiondef('public._cam_trava(uuid)'::regprocedure) as trava"
  );
  const enquantoEspera = (oOutro) =>
    db.exec(`
      create or replace function public._cam_trava(p_empresa_id uuid)
      returns void language plpgsql volatile set search_path = public as $f$
      begin
        if coalesce(current_setting('teste.outro', true), '') = '' then
          perform set_config('teste.outro', 'entrou', true);
          perform public.${oOutro};
        end if;
      end $f$`);
  const enviou = (itens) => {
    const dados = { id: novoId(), tipo: "conserto", fornecedor_id: lab, itens };
    return `cam_manutencao_enviar(p_empresa_id, '${JSON.stringify(dados)}')`;
  };
  const oficina = await paraOficina(ESCRITA);
  try {
    await enquantoEspera(enviou([{ pendencia_id: p.Cones }]));
    await diz(
      envia([{ pendencia_id: p.Cones }]),
      "Cones já está no envio 2. Atualize a tela e confira."
    );
    await enquantoEspera(enviou(ESCRITA));
    assert.equal((await envia([{ pendencia_id: p.Cones }])).numero, 3); // o outro ficou com o 2
    await enquantoEspera(`cam_manutencao_cancelar('${oficina.id}', 'Foi engano')`);
    await diz(
      volta(oficina.id, [{ id: oficina.itens[0].id, fora: 1, boas: 1 }]),
      "Este envio já foi encerrado. Atualize a lista."
    );
  } finally {
    await db.exec(trava);
  }
  assert.deepEqual(
    (await lista()).envios.map((e) => [e.tipo, e.itens[0].nome]),
    [
      ["oficina", "Vara de manobra"],
      ["conserto", "Vara de manobra"],
      ["laboratorio", "Cones"],
    ]
  );

  // quem grava segura a vez até o fim
  let e;
  for (const chamada of [
    async () => (e = await envia([...ESCRITA, ...ESCRITA])),
    () => anexa(e.id),
    () => volta(e.id, [{ id: e.itens[0].id, fora: 1, sem_conserto: 1 }]),
    async () => cancela((await lista()).envios[0].id),
    () => resolver(p[CINTO], "consertou"),
  ]) {
    await db.exec("begin");
    await chamada();
    const { n } = await um(
      db,
      "select count(*)::int as n from pg_locks where locktype = 'advisory' and granted"
    );
    await db.exec("commit");
    assert.equal(n, 1, String(chamada));
  }
});

test("só vai a ferramenta que está na lista: a que falta, a resolvida e a que já foi não vão", async () => {
  const p = await vistoriar({ Cones: VENCEU, [CINTO]: PRECISA, [ESCADA]: FALTA });
  await diz(
    envia([{ pendencia_id: p[ESCADA], nome: "Escada" }]),
    "Escada de extensão está faltando. Não dá para mandar."
  );
  await rpc(db, c.sst, "cam_ferramenta_resolver", [p[CINTO], "consertou", null]);
  // a da outra empresa recebe a mesma frase da que já foi resolvida
  const { itens } = await rpc(db, c.admin2, "cam_ferramentas_salvar", [
    c.e2,
    [{ nome: "Cinto", caminhao: true }],
  ]);
  const { id: deLa } = await um(
    db,
    `insert into cam_pendencia (empresa_id, ferramenta_id, de, caminhao_id, em, dia)
     values ($1, $2, 'caminhao', $3, now(), current_date) returning id`,
    [c.e2, itens[0].id, c.c9]
  );
  for (const pendencia_id of [p[CINTO], deLa, novoId(), "x", ""])
    await diz(
      envia([{ pendencia_id, nome: "Cinto" }]),
      "Cinto não está mais na lista. Atualize a tela."
    );
  await diz(
    envia([{ pendencia_id: novoId() }]),
    "Uma ferramenta não está mais na lista. Atualize a tela."
  );
  await diz(
    envia([{ pendencia_id: p.Cones }, { pendencia_id: p.Cones }]),
    "Cones está duas vezes na lista."
  );
  await diz(
    paraOficina([{ pendencia_id: p.Cones }]),
    "Ferramenta vai para o laboratório ou para conserto."
  );
  assert.deepEqual((await lista()).envios, []); // nada ficou pela metade

  await envia(ESCRITA);
  await envia([{ pendencia_id: p.Cones }]);
  await diz(
    envia([...ESCRITA, { pendencia_id: p.Cones }], { tipo: "conserto" }),
    "Cones já está no envio 2. Atualize a tela e confira."
  );
});

test("a que já está em outro envio não vai de novo, e a frase diz todas de uma vez", async () => {
  const p = await vistoriar({ Cones: VENCEU, [CINTO]: VENCEU, [ESCADA]: VENCEU });
  const todas = [CINTO, "Cones", ESCADA].map((nome) => ({ pendencia_id: p[nome] }));
  // a folha ficou aberta enquanto outra pessoa enviava as mesmas
  const primeiro = await envia(todas);
  await diz(
    envia([...ESCRITA, ...todas.toReversed()], { tipo: "conserto" }),
    "Cinto paraquedista, Cones e Escada de extensão já estão no envio 1. Atualize a tela e confira."
  );
  await cancela(primeiro.id);
  await envia([{ pendencia_id: p.Cones }]);
  await envia([{ pendencia_id: p[CINTO] }, { pendencia_id: p[ESCADA] }], { tipo: "conserto" });
  await diz(
    envia(todas),
    "Cones já está no envio 2. Cinto paraquedista e Escada de extensão já estão no envio 3. Atualize a tela e confira."
  );

  // o envio de outra empresa não entra na frase, nem com o número da pendência de lá na lista
  const { itens } = await rpc(db, c.admin2, "cam_ferramentas_salvar", [
    c.e2,
    [{ nome: "Trena", caminhao: true }],
  ]);
  const { id: deLa } = await um(
    db,
    `insert into cam_pendencia (empresa_id, ferramenta_id, de, caminhao_id, em, dia)
     values ($1, $2, 'caminhao', $3, now(), current_date) returning id`,
    [c.e2, itens[0].id, c.c9]
  );
  const envioDeLa = novoId();
  await db.query(
    `insert into cam_manutencao (id, empresa_id, numero, tipo, fornecedor, saiu_em, por_nome)
     values ($1, $2, 7, 'conserto', 'Oficina Exemplo', current_date, 'x')`,
    [envioDeLa, c.e2]
  );
  await db.query(
    `insert into cam_manutencao_item (manutencao_id, empresa_id, ordem, pendencia_id, nome)
     values ($1, $2, 1, $3, 'Trena')`,
    [envioDeLa, c.e2, deLa]
  );
  await diz(
    envia([{ pendencia_id: p.Cones }, { pendencia_id: deLa, nome: "Trena" }]),
    "Cones já está no envio 2. Atualize a tela e confira."
  );
});

test("várias iguais: a que precisa de manutenção vai, mesmo que falte outra, e a falta não some quando ela volta", async () => {
  await vistoriar({ Cones: PRECISA }, { inicio: haDias(2) });
  const p = await vistoriar({ Cones: { resposta: "falta", faltam: 3 } }, { inicio: haDias(1) });
  const naLista = async () => (await abertas()).map((x) => [x.tipo, x.faltam, x.texto]);
  // são 20: a pendência continua de manutenção (0210), e por isso pode ir
  assert.deepEqual(await naLista(), [["manutencao", 3, "Costura solta"]]);
  const envio = await envia([{ pendencia_id: p.Cones }], { tipo: "conserto" });
  assert.deepEqual(situacoes(envio), [["fora", 0, 0, 1]]);
  assert.deepEqual(await noCelular(), { Cones: ["manutencao", 1] });
  // a que foi voltou boa: sobra a falta das outras, sem o defeito que já foi arrumado
  await volta(envio.id, [{ id: envio.itens[0].id, fora: 1, boas: 1 }]);
  assert.deepEqual(await naLista(), [["falta", 3, null]]);
  assert.deepEqual(await noCelular(), { Cones: ["falta", null] });
  // e sai quando a equipe marca BOM
  assert.deepEqual(await vistoriar({ Cones: "boa" }, agoraMesmo()), {});
});

test("a falta dita antes do envio: quando foram todas, sai da lista; quando foi só uma parte, continua", async () => {
  // foram as 20: não faltava nenhuma
  await vistoriar({ Cones: PRECISA }, { inicio: haDias(3) });
  let p = await vistoriar({ Cones: { resposta: "falta", faltam: 3 } }, { inicio: haDias(2) });
  let envio = await envia([{ pendencia_id: p.Cones, quantidade: 20 }], { tipo: "conserto" });
  await volta(envio.id, [{ id: envio.itens[0].id, fora: 20, boas: 20 }]);
  assert.deepEqual(await abertas(), []);

  // a equipe diz uma coisa por vez: sumiu um cinto, o outro precisava de conserto, e foi só ele
  await vistoriar({ [CINTO]: FALTA }, { inicio: haDias(2) });
  p = await vistoriar({ [CINTO]: PRECISA }, { inicio: haDias(1) });
  envio = await envia([{ pendencia_id: p[CINTO] }], { tipo: "conserto" });
  await volta(envio.id, [{ id: envio.itens[0].id, fora: 1, boas: 1 }]);
  assert.deepEqual(await oQueFicou(), [[CINTO, "falta", null]]);
});

test("a equipe disse dois defeitos, e foi só uma: o outro continua na lista, e é ele que aparece", async () => {
  await vistoriar({ [CINTO]: VENCEU }, { inicio: haDias(4) });
  const p = await vistoriar({ [CINTO]: SOLTA }, { inicio: haDias(3) });
  const cinto = [{ pendencia_id: p[CINTO] }]; // vai um dos 2
  const um = await envia(cinto);
  await volta(um.id, [{ id: um.itens[0].id, fora: 1, boas: 1 }]);
  assert.deepEqual(await oQueFicou(), [[CINTO, "quebrada", "Venceu"]]);
  // foi mais uma: são duas boas para dois defeitos
  const dois = await envia(cinto);
  await volta(dois.id, [{ id: dois.itens[0].id, fora: 1, boas: 1 }]);
  assert.deepEqual(await oQueFicou(), []);
});

test("foram todas, e a equipe ainda viu o defeito antes de elas saírem: voltaram boas, saem da lista", async () => {
  const ruins = { Cones: VENCEU, [CINTO]: VENCEU, [ESCADA]: { ...PRECISA, quantidade: 1 } };
  const p = await vistoriar(ruins, { inicio: haDias(3) });
  const envio = await envia(
    [
      { pendencia_id: p.Cones, quantidade: 2 },
      { pendencia_id: p[CINTO], quantidade: 2 },
      { pendencia_id: p[ESCADA] },
    ],
    { saiu_em: dia(-2) }
  );
  await registradoHa(envio, 2);
  // o escritório já registrou, e na vistoria da manhã elas ainda estavam no caminhão: a equipe repete o que vê
  await vistoriar(ruins, { inicio: haDias(1) });
  const [cones, cinto, escada] = envio.itens.map((i) => i.id);
  // enquanto está fora, o envio mostra o que ela disse
  assert.deepEqual(
    (await lista()).envios[0].itens.map((i) => i.depois.texto),
    ["Venceu", "Venceu", "Costura solta"]
  );
  await volta(envio.id, [
    { id: cones, fora: 2, boas: 2 },
    { id: cinto, fora: 2, boas: 2 },
    { id: escada, fora: 1, boas: 1 },
  ]);
  // só os cones continuam: foram 2 de 20, e o aviso pode ser das que ficaram
  const { ferramentas: naLista, ferramentas_resolvidas } = await irregular();
  assert.deepEqual(
    naLista.map((x) => [x.ferramenta, x.tipo, x.texto]),
    [["Cones", "quebrada", "Venceu"]]
  );
  assert.deepEqual(ferramentas_resolvidas.map((x) => [x.ferramenta, x.como]).sort(), [
    [CINTO, "consertou"],
    [ESCADA, "consertou"],
  ]);
});

test("foram todas, voltaram boas, e a equipe viu defeito do dia da volta em diante: continua na lista", async () => {
  const p = await vistoriar({ [CINTO]: VENCEU, [ESCADA]: VENCEU }, { inicio: haDias(3) });
  const envio = await envia(
    [
      { pendencia_id: p[CINTO], quantidade: 2 },
      { pendencia_id: p[ESCADA], quantidade: 2 },
      ...ESCRITA,
    ],
    { saiu_em: dia(-2) }
  );
  await registradoHa(envio, 2);
  await vistoriar({ [CINTO]: SOLTA, [ESCADA]: SOLTA }, agoraMesmo());
  const [cinto, escada] = envio.itens;
  // uma voltou ontem e a outra hoje: nos dois casos o escritório só registra depois da vistoria da manhã
  await volta(envio.id, [{ id: cinto.id, fora: 2, boas: 2 }], { dia: dia(-1) });
  await volta(envio.id, [{ id: escada.id, fora: 2, boas: 2 }]);
  const asDuas = [
    [CINTO, "quebrada", "Fivela solta"],
    [ESCADA, "quebrada", "Fivela solta"],
  ];
  assert.deepEqual(await oQueFicou(), asDuas);
  // escrever mais alguma coisa na linha delas não as tira da lista
  await volta(envio.id, [
    { id: cinto.id, texto: "Veio com etiqueta nova" },
    { id: escada.id, texto: "Veio com nota" },
  ]);
  assert.deepEqual(await oQueFicou(), asDuas);
  // o envio já não as segura: o BOM da equipe fecha
  await vistoriar({ [CINTO]: "boa", [ESCADA]: "boa" }, agoraMesmo());
  assert.deepEqual(await oQueFicou(), []);
});

test("foram todas e voltaram em duas vezes: o defeito dito entre uma e outra é da que já tinha voltado", async () => {
  const p = await vistoriar({ [CINTO]: VENCEU }, { inicio: haDias(6) });
  const envio = await envia([{ pendencia_id: p[CINTO], quantidade: 2 }], { saiu_em: dia(-5) });
  await registradoHa(envio, 5);
  const [cinto] = envio.itens;
  await volta(envio.id, [{ id: cinto.id, fora: 2, boas: 1 }], { dia: dia(-3) });
  // o mesmo defeito, antes do dia da volta: se tivessem voltado de uma vez, não seguraria
  await vistoriar({ [CINTO]: VENCEU }, { inicio: haDias(2) });
  await volta(envio.id, [{ id: cinto.id, fora: 1, boas: 1 }]);
  assert.deepEqual(await oQueFicou(), [[CINTO, "quebrada", "Venceu"]]);
});

test("a lista do caminhão diminuiu com uma fora: o defeito dito da que ficou continua na lista", async () => {
  const p = await vistoriar({ [CINTO]: VENCEU }, { inicio: haDias(6) });
  const envio = await envia([{ pendencia_id: p[CINTO] }], { saiu_em: dia(-5) }); // vai um dos 2
  await registradoHa(envio, 5);
  await vistoriar({ [CINTO]: { ...SOLTA, quantidade: 1 } }, { inicio: haDias(3) });
  await volta(envio.id, [{ id: envio.itens[0].id, fora: 1, boas: 1 }]);
  assert.deepEqual(await oQueFicou(), [[CINTO, "quebrada", "Fivela solta"]]);
});

test("a saída e a volta registradas depois: o defeito repetido segura do dia da volta em diante", async () => {
  const ruins = { [CINTO]: VENCEU, [ESCADA]: VENCEU, Cones: VENCEU };
  const p = await vistoriar(ruins, { inicio: haDias(6) });
  await vistoriar(ruins, { inicio: haDias(2) });
  // só hoje o escritório registra que saíram todas há cinco dias
  const envio = await envia(
    [
      { pendencia_id: p[CINTO], quantidade: 2 },
      { pendencia_id: p[ESCADA], quantidade: 2 },
      { pendencia_id: p.Cones, quantidade: 20 },
    ],
    { saiu_em: dia(-5) }
  );
  const [cinto, escada, cones] = envio.itens;
  // há dois dias o cinto já tinha voltado, a escada estava voltando, e os cones ainda não tinham ido
  await volta(envio.id, [{ id: cinto.id, fora: 2, boas: 2 }], { dia: dia(-3) });
  await volta(envio.id, [{ id: escada.id, fora: 2, boas: 2 }], { dia: dia(-2) });
  await volta(envio.id, [{ id: cones.id, fora: 20, boas: 20 }]);
  assert.deepEqual(await oQueFicou(), [
    [CINTO, "quebrada", "Venceu"],
    [ESCADA, "quebrada", "Venceu"],
  ]);
});

test("a saída registrada dias depois: o defeito que a equipe viu depois de ela sair é da que ficou", async () => {
  const p = await vistoriar({ [CINTO]: VENCEU, Cones: VENCEU }, { inicio: haDias(6) });
  await vistoriar({ [CINTO]: SOLTA, Cones: PRECISA }, { inicio: haDias(2) });
  await vistoriar({ Cones: { resposta: "falta", faltam: 3 } }, { inicio: haDias(1) });
  // saiu uma de cada há cinco dias
  const envio = await envia([{ pendencia_id: p[CINTO] }, { pendencia_id: p.Cones }], {
    saiu_em: dia(-5),
  });
  // o envio mostra o defeito; a falta dita antes do registro pode ser a da própria ferramenta
  assert.deepEqual(
    envio.itens.map((i) => i.depois.texto),
    ["Fivela solta", "Costura solta"]
  );
  await volta(
    envio.id,
    envio.itens.map((i) => ({ id: i.id, fora: 1, boas: 1 }))
  );
  assert.deepEqual(await oQueFicou(), [
    [CINTO, "quebrada", "Fivela solta"],
    ["Cones", "manutencao", "Costura solta"],
  ]);
});

test("envio cancelado e refeito com o mesmo dia de saída: o defeito dito da que ficou continua na lista", async () => {
  const p = await vistoriar({ [CINTO]: VENCEU }, { inicio: haDias(6) });
  const cinto = [{ pendencia_id: p[CINTO] }]; // vai um dos 2
  const engano = await envia(cinto, { saiu_em: dia(-5) });
  await registradoHa(engano, 5);
  await vistoriar({ [CINTO]: SOLTA }, { inicio: haDias(2) });
  await cancela(engano.id);
  const envio = await envia(cinto, { saiu_em: dia(-5) });
  await volta(envio.id, [{ id: envio.itens[0].id, fora: 1, boas: 1 }]);
  assert.deepEqual(await oQueFicou(), [[CINTO, "quebrada", "Fivela solta"]]);
});

test("foram todas, e a equipe as viu ruins antes do dia da volta: defeito novo, ou que veio depois do ainda não voltou, segura", async () => {
  const p = await vistoriar({ [CINTO]: VENCEU, [ESCADA]: VENCEU }, { inicio: haDias(6) });
  const envio = await envia(
    [
      { pendencia_id: p[CINTO], quantidade: 2 },
      { pendencia_id: p[ESCADA], quantidade: 2 },
    ],
    { saiu_em: dia(-5) }
  );
  await registradoHa(envio, 5);
  await vistoriar({ [ESCADA]: "na_manutencao" }, { inicio: haDias(3) });
  await vistoriar({ [CINTO]: SOLTA, [ESCADA]: VENCEU }, { inicio: haDias(1) });
  // o escritório só registra hoje, com o dia de hoje, que já vem na tela
  await volta(
    envio.id,
    envio.itens.map((i) => ({ id: i.id, fora: 2, boas: 2 }))
  );
  assert.deepEqual(await oQueFicou(), [
    [CINTO, "quebrada", "Fivela solta"],
    [ESCADA, "quebrada", "Venceu"],
  ]);
});

test("voltou sem conserto, e foram todas de novo e voltaram boas: o BOM fecha outra vez", async () => {
  const p = await vistoriar({ [CINTO]: VENCEU }, { inicio: haDias(6) });
  const cintos = [{ pendencia_id: p[CINTO], quantidade: 2 }]; // os 2 do caminhão
  const um = await envia(cintos, { saiu_em: dia(-5) });
  await registradoHa(um, 5);
  await volta(um.id, [{ id: um.itens[0].id, fora: 2, boas: 1, sem_conserto: 1 }], { dia: dia(-4) });
  await vistoriar({ [CINTO]: "boa" }, { inicio: haDias(3) }); // quem só olha não vê o que o laboratório viu
  assert.deepEqual(await oQueFicou(), [[CINTO, "quebrada", "Venceu"]]);

  // um envio cancelado no meio não conta
  await cancela((await envia(cintos)).id);
  await vistoriar({ [CINTO]: "boa" }, { inicio: haDias(2) });
  assert.deepEqual(await oQueFicou(), [[CINTO, "quebrada", "Venceu"]]);

  const dois = await envia(cintos, { saiu_em: dia(-2) });
  await registradoHa(dois, 2);
  // voltaram, e no mesmo dia a equipe viu outra coisa
  await vistoriar({ [CINTO]: SOLTA }, { inicio: haDias(1) });
  await volta(dois.id, [{ id: dois.itens[0].id, fora: 2, boas: 2 }], { dia: dia(-1) });
  assert.deepEqual(await oQueFicou(), [[CINTO, "quebrada", "Fivela solta"]]);
  await vistoriar({ [CINTO]: "boa" }, agoraMesmo());
  assert.deepEqual(await oQueFicou(), []);
});

test("duas voltaram sem conserto e só uma foi de novo: continua na lista até o Resolver, e nem o BOM a tira", async () => {
  const p = await vistoriar({ Cones: VENCEU }, { inicio: haDias(6) });
  const um = await envia([{ pendencia_id: p.Cones, quantidade: 3 }], { saiu_em: dia(-5) });
  await registradoHa(um, 5);
  await volta(um.id, [{ id: um.itens[0].id, fora: 3, boas: 1, sem_conserto: 2 }], { dia: dia(-4) });
  const dois = await envia([{ pendencia_id: p.Cones }], { saiu_em: dia(-3) });
  await registradoHa(dois, 3);
  await volta(dois.id, [{ id: dois.itens[0].id, fora: 1, boas: 1 }], { dia: dia(-2) });
  assert.deepEqual(await oQueFicou(), [["Cones", "quebrada", "Venceu"]]);
  await vistoriar({ Cones: "boa" }, { inicio: haDias(1) });
  assert.deepEqual(await oQueFicou(), [["Cones", "quebrada", "Venceu"]]);
  await resolver(p.Cones, "chegou_outra");
  assert.deepEqual(await oQueFicou(), []);
});

test("o conserto não renova o laudo: a que venceu continua na lista, e sai quando o laboratório aprova", async () => {
  const quebrada = (texto) => ({ resposta: "quebrada", texto });
  const TRAVA = "Trava convencional solta"; // tem "venc" no meio da palavra, e não é laudo
  const VENCIDO = "Tá VENÇIDO"; // escrito à mão: a tela entende, com o acento que for
  // a equipe diz uma coisa por vez: em uma o vencimento veio antes, na outra veio depois
  await vistoriar({ [CINTO]: VENCEU, Cones: quebrada("Base rachada") }, { inicio: haDias(4) });
  const p = await vistoriar(
    { [CINTO]: SOLTA, Cones: quebrada(VENCIDO), [ESCADA]: quebrada(TRAVA) },
    { inicio: haDias(3) }
  );
  /** Vai e volta boa: { nome: quantas }. */
  const vaiEVolta = async (tipo, quantas) => {
    const nomes = Object.keys(quantas);
    const { id, itens } = await envia(
      nomes.map((nome) => ({ pendencia_id: p[nome], quantidade: quantas[nome] })),
      { tipo }
    );
    const voltas = itens.map((i, n) => ({
      id: i.id,
      fora: quantas[nomes[n]],
      boas: quantas[nomes[n]],
    }));
    await volta(id, voltas);
  };
  await vaiEVolta("conserto", { [CINTO]: 1, Cones: 1, [ESCADA]: 1 });
  const vencidas = [
    [CINTO, "quebrada", "Venceu"],
    ["Cones", "quebrada", VENCIDO],
  ];
  assert.deepEqual((await oQueFicou()).sort(), vencidas);
  // o que o conserto arrumou foi a base, mesmo dita antes do vencimento
  const avisos = await todos(
    db,
    "select texto, arrumado from public._cam_manutencao_avisos(array[$1::uuid]) order by quando",
    [p.Cones]
  );
  assert.deepEqual(avisos, [
    { texto: "Base rachada", arrumado: true },
    { texto: VENCIDO, arrumado: false },
  ]);
  // nem quando vão todas ao conserto
  await vaiEVolta("conserto", { [CINTO]: 2, Cones: 20 });
  assert.deepEqual((await oQueFicou()).sort(), vencidas);
  await vaiEVolta("laboratorio", { [CINTO]: 1, Cones: 1 });
  assert.deepEqual(await oQueFicou(), []);
});

test("o laboratório já aprovou uma, e a outra venceu: vão as duas ao conserto, e a que venceu continua na lista", async () => {
  const VENCIDA = { resposta: "quebrada", texto: "Tá vençida" };
  await vistoriar({ [CINTO]: VENCIDA }, { inicio: haDias(9) });
  const um = (await abertas())[0].id;
  const laboratorio = await envia([{ pendencia_id: um }], { saiu_em: dia(-9) }); // 1 dos 2 do caminhão
  await registradoHa(laboratorio, 9);
  await vistoriar({ [CINTO]: VENCIDA }, { inicio: haDias(7) });
  await volta(laboratorio.id, [{ id: laboratorio.itens[0].id, fora: 1, boas: 1 }], {
    dia: dia(-6),
  });
  assert.deepEqual(await oQueFicou(), [[CINTO, "quebrada", VENCIDA.texto]]);
  await vistoriar({ [CINTO]: SOLTA }, { inicio: haDias(5) });
  const conserto = await envia([{ pendencia_id: um, quantidade: 2 }], {
    tipo: "conserto",
    saiu_em: dia(-5),
  });
  await registradoHa(conserto, 5);
  await volta(conserto.id, [{ id: conserto.itens[0].id, fora: 2, boas: 2 }]);
  assert.deepEqual(await oQueFicou(), [[CINTO, "quebrada", VENCIDA.texto]]);
});

test("a que o laboratório reprovou e o conserto arrumou volta ao laboratório: nem o BOM a tira da lista", async () => {
  const p = await vistoriar({ [CINTO]: PRECISA, [ESCADA]: PRECISA }, { inicio: haDias(3) });
  const vai = async (nome, tipo, como) => {
    const { id, itens } = await envia([{ pendencia_id: p[nome], quantidade: 2 }], { tipo }); // vão todas
    await volta(id, [{ id: itens[0].id, fora: 2, [como]: 2 }]);
  };
  const ficou = async () => (await oQueFicou()).map(([nome]) => nome);
  await vai(CINTO, "laboratorio", "sem_conserto");
  await vai(CINTO, "conserto", "boas");
  await vistoriar({ [CINTO]: "boa" }, agoraMesmo());
  assert.deepEqual((await ficou()).sort(), [CINTO, ESCADA]);
  await vai(CINTO, "laboratorio", "boas");
  assert.deepEqual(await ficou(), [ESCADA]);
  // a que o conserto não arrumou, qualquer um dos dois devolve boa
  await vai(ESCADA, "conserto", "sem_conserto");
  await vai(ESCADA, "laboratorio", "boas");
  assert.deepEqual(await ficou(), []);
  p[ESCADA] = (await vistoriar({ [ESCADA]: PRECISA }, agoraMesmo()))[ESCADA];
  await vai(ESCADA, "conserto", "sem_conserto");
  await vai(ESCADA, "conserto", "boas");
  assert.deepEqual(await ficou(), []);
});

test("o precisa de manutenção que já foi arrumado não volta para a lista junto com o aviso das que ficaram", async () => {
  const p = await vistoriar({ Cones: PRECISA, [CINTO]: PRECISA }, { inicio: haDias(1) });
  const envio = await envia(
    [{ pendencia_id: p.Cones, quantidade: 2 }, { pendencia_id: p[CINTO] }],
    {
      tipo: "conserto",
    }
  );
  await vistoriar(
    {
      Cones: { resposta: "falta", faltam: 1 },
      [CINTO]: { resposta: "quebrada", texto: "Fivela solta" },
    },
    agoraMesmo()
  );
  await volta(
    envio.id,
    envio.itens.map((i) => ({ id: i.id, fora: i.quantidade, boas: i.quantidade }))
  );
  const naLista = async () =>
    (await abertas()).map((x) => [x.ferramenta, x.tipo, x.faltam, x.texto]);
  assert.deepEqual(await naLista(), [
    [CINTO, "quebrada", null, "Fivela solta"],
    ["Cones", "falta", 1, null],
  ]);
  assert.deepEqual(await noCelular(), { Cones: ["falta", null], [CINTO]: ["quebrada", null] });
  // dito de novo depois do envio, vale outra vez
  await vistoriar({ Cones: { resposta: "manutencao", texto: "Base rachada" } }, agoraMesmo());
  assert.deepEqual((await naLista())[1], ["Cones", "manutencao", null, "Base rachada"]);
});

test("para onde, quantas e o que está escrito à mão", async () => {
  for (const tipo of [undefined, null, "garagem"])
    await diz(envia(ESCRITA, { tipo }), "Escolha para onde vai.");
  for (const itens of [undefined, null, [], {}]) {
    await diz(envia(itens), "Marque pelo menos uma ferramenta.");
    await diz(paraOficina(itens), "Marque pelo menos um defeito.");
  }
  const muitas = (n) => Array.from({ length: n }, (_, i) => ({ nome: `Peça ${i + 1}` }));
  await diz(envia(muitas(301)), "Vão no máximo 300 de cada vez.");
  assert.equal((await envia(muitas(300))).itens.at(-1).nome, "Peça 300");

  for (const nome of [undefined, "  "]) {
    await diz(envia([{ nome }]), "Escreva o nome da que você colocou.");
    await diz(paraOficina([{ nome }]), "Escreva o que é para fazer.");
  }
  assert.equal((await envia([{ nome: "x".repeat(80) }])).itens[0].nome.length, 60);
  for (const quantidade of [0, 1000, -1, 1.5, "", "duas"])
    await diz(envia([{ nome: "Corda", quantidade }]), "Escreva quantas vão: Corda.");
  assert.equal((await envia([{ nome: "Corda", quantidade: "999" }])).itens[0].quantidade, 999);
});

test("quantas: da ferramenta da vistoria, no máximo as que o caminhão tem; a escrita à mão vai até 999", async () => {
  // o caminhão leva 20 cones e 2 cintos; a escada, neste, é uma só: é o que a lista do celular pedia no dia
  const p = await vistoriar({
    Cones: VENCEU,
    [CINTO]: PRECISA,
    [ESCADA]: { ...VENCEU, quantidade: 1 },
  });
  // o mesmo número que a tela Irregular mostra
  assert.deepEqual(
    (await abertas()).map((x) => [x.ferramenta, x.quantidade]),
    [
      [CINTO, 2],
      ["Cones", 20],
      [ESCADA, 1],
    ]
  );
  await diz(
    envia([{ pendencia_id: p.Cones, quantidade: 21 }]),
    "Cones: aqui são 20. Confira quantas vão."
  );
  await diz(
    envia([{ pendencia_id: p[CINTO], quantidade: 999 }], { tipo: "conserto" }),
    "Cinto paraquedista: aqui são 2. Confira quantas vão."
  );
  await diz(
    envia([{ pendencia_id: p[ESCADA], quantidade: 2 }]),
    "Escada de extensão: aqui é 1. Confira quantas vão."
  );
  assert.deepEqual((await lista()).envios, []);
  const envio = await envia([
    { pendencia_id: p.Cones, quantidade: 20 },
    { pendencia_id: p[CINTO], quantidade: "2" },
    { pendencia_id: p[ESCADA] },
    { nome: "Corda", quantidade: 999 },
  ]);
  assert.deepEqual(
    envio.itens.map((i) => i.quantidade),
    [20, 2, 1, 999]
  );
});

test("os dias: saiu até 30 dias atrás; volta do dia em que saiu até um ano depois", async () => {
  const br = (d) => d.split("-").reverse().join("/");
  const umAno = async (d) =>
    (await um(db, "select ($1::date + interval '1 year')::date::text as d", [d])).d;
  for (const saiu_em of [undefined, null, ""])
    assert.equal((await envia(ESCRITA, { saiu_em })).saiu_em, dia());
  const antigo = await envia(ESCRITA, {
    saiu_em: dia(-30),
    volta_prevista: await umAno(dia(-30)),
  });
  assert.equal(antigo.saiu_em, dia(-30));
  assert.equal((await envia(ESCRITA, { volta_prevista: dia() })).volta_prevista, dia());
  assert.equal((await envia(ESCRITA, { volta_prevista: "" })).volta_prevista, null);
  for (const saiu_em of [dia(-31), dia(1)])
    await diz(
      envia(ESCRITA, { saiu_em }),
      `Confira o dia em que saiu: de ${br(dia(-30))} até hoje.`
    );
  const ultimo = await umAno(dia(-2));
  for (const volta_prevista of [dia(-3), `9${ultimo.slice(1)}`])
    await diz(
      envia(ESCRITA, { saiu_em: dia(-2), volta_prevista }),
      `Confira o dia de voltar: de ${br(dia(-2))} até ${br(ultimo)}.`
    );
});

// ─── Para quem ──────────────────────────────────────────────────────────────

test("fornecedor do cadastro: apagado ou de outra empresa não serve, e o que saiu no papel não muda", async () => {
  for (const fornecedor_id of [undefined, null, ""])
    await diz(envia(ESCRITA, { fornecedor_id }), "Escolha para quem vai.");
  const outros = [
    await fornecedor({ deleted_at: agora() }),
    await fornecedor({}, c.e2),
    novoId(),
    "x",
  ];
  for (const fornecedor_id of outros)
    await diz(
      envia(ESCRITA, { fornecedor_id }),
      "Este fornecedor não está mais no cadastro. Escolha outro."
    );
  const id = await fornecedor({ nome_fantasia: " ", telefone: "" });
  const papel = (e) => [e.fornecedor, e.fornecedor_telefone, e.fornecedor_cnpj];
  assert.deepEqual(papel(await envia(ESCRITA, { fornecedor_id: id })), [
    "Oficina Exemplo",
    null,
    null,
  ]);
  // escolheu um da lista depois de começar a escrever um novo: vale só o da lista
  const fornecedor_novo = { nome: "Outra", telefone: "(31) 3000-0009", cnpj: "9" };
  assert.deepEqual(papel(await envia(ESCRITA, { fornecedor_id: id, fornecedor_novo })), [
    "Oficina Exemplo",
    null,
    null,
  ]);
  await db.query("update fornecedor set nome_razao = 'Mudou', cnpj = '1' where id = $1", [id]);
  assert.deepEqual(papel((await lista()).envios[0]), ["Oficina Exemplo", null, null]);
  await db.query("delete from fornecedor where id = $1", [id]);
  const [envio] = (await lista()).envios;
  assert.deepEqual([envio.fornecedor_id, ...papel(envio)], [null, "Oficina Exemplo", null, null]);
});

test("fornecedor novo: entra no cadastro uma vez só, e depois é achado pelo CNPJ ou pelo nome", async () => {
  const novo = (fornecedor_novo, itens = ESCRITA) =>
    envia(itens, { fornecedor_id: null, fornecedor_novo });
  const cadastro = async () =>
    (
      await todos(
        db,
        `select id, nome_razao, telefone, cnpj, ativo from fornecedor
          where empresa_id = $1 and deleted_at is null and id <> $2 order by created_at`,
        [c.e1, lab]
      )
    ).map(Object.values);
  for (const nome of [undefined, " "])
    await diz(novo({ nome, telefone: "(31) 3000-0002" }), "Escreva o nome do fornecedor.");
  // a lista tinha um erro: não fica um fornecedor sozinho no cadastro
  await diz(novo({ nome: "Oficina São José" }, [{}]), "Escreva o nome da que você colocou.");
  assert.deepEqual(await cadastro(), []);

  const dados = { telefone: "(31) 3000-0002", cnpj: "22.222.222/0001-22" };
  const a = await novo({ nome: " Oficina  São José ", ...dados });
  const daOficina = [a.fornecedor_id, "Oficina São José", ...Object.values(dados), true];
  assert.deepEqual(await cadastro(), [daOficina]);
  assert.deepEqual(
    [a.fornecedor, a.fornecedor_telefone, a.fornecedor_cnpj],
    ["Oficina São José", ...Object.values(dados)]
  );
  // o mesmo CNPJ com outro nome, ou o mesmo nome sem acento: é ele, com o que está no cadastro
  for (const outro of [
    { nome: "Outro nome", telefone: "(31) 3000-0009", cnpj: "22222222000122" },
    { nome: "OFICINA SAO JOSE" },
    { nome: "Laboratório Exemplo", cnpj: "22.222.222/0001-22" }, // o nome é de um e o CNPJ, de outro: vale o CNPJ
  ]) {
    const e = await novo(outro);
    assert.deepEqual(
      [e.fornecedor_id, e.fornecedor, e.fornecedor_telefone],
      [a.fornecedor_id, "Oficina São José", dados.telefone]
    );
  }
  assert.equal((await novo({ nome: "laboratorio exemplo" })).fornecedor_id, lab); // o nome fantasia
  assert.deepEqual(await cadastro(), [daOficina]);

  // o que falta no cadastro sai no papel como foi escrito, e o cadastro não muda
  const semTelefone = await fornecedor({ nome_razao: "Calibração Exemplo" });
  const b = await novo({ nome: "Calibração Exemplo", telefone: "(31) 3000-0003" });
  assert.deepEqual([b.fornecedor_id, b.fornecedor_telefone], [semTelefone, "(31) 3000-0003"]);
  assert.equal((await cadastro())[1][2], null);

  // o apagado e o da outra empresa não contam: entra um novo
  await fornecedor({ nome_razao: "Já Saiu", deleted_at: agora() });
  await fornecedor({ nome_razao: "De Lá", cnpj: "33.333.333/0001-33" }, c.e2);
  await novo({ nome: "Já Saiu" });
  await novo({ nome: "Mais um", cnpj: "33.333.333/0001-33" });
  assert.deepEqual(
    (await cadastro()).map((x) => x[1]),
    ["Oficina São José", "Calibração Exemplo", "Já Saiu", "Mais um"]
  );
});

test("fornecedor novo: o CNPJ com letras se compara com elas, e o mesmo nome com outro CNPJ é outra empresa", async () => {
  const novo = (fornecedor_novo) => envia(ESCRITA, { fornecedor_id: null, fornecedor_novo });
  const papel = (e) => [e.fornecedor, e.fornecedor_cnpj, e.fornecedor_telefone];
  // os mesmos algarismos com outras letras: é outra, e entra no cadastro
  const uma = await novo({ nome: "Oficina Um", cnpj: "45.RST.678/02GH-40" });
  const duas = await novo({ nome: "Oficina Dois", cnpj: "45.UVW.678/02JK-40" });
  assert.notEqual(duas.fornecedor_id, uma.fornecedor_id);
  assert.deepEqual(papel(duas), ["Oficina Dois", "45.UVW.678/02JK-40", null]);
  // o mesmo, em minúscula e sem os pontos: é ela
  for (const cnpj of ["45rst67802gh40", " 45.rst.678/02gh-40 "])
    assert.equal((await novo({ nome: "Outro nome", cnpj })).fornecedor_id, uma.fornecedor_id);
  // o que não é um CNPJ inteiro vale só pelos algarismos, como sempre: com "CNPJ:" na frente, acha o do cadastro
  assert.equal(
    (await novo({ nome: "Outro nome", cnpj: "CNPJ: 11.111.111/0001-11" })).fornecedor_id,
    lab
  );
  // e "isento" não é CNPJ: dois que escreveram isso não viram o mesmo
  const isento = await novo({ nome: "Borracharia Um", cnpj: "isento" });
  const outroIsento = await novo({ nome: "Borracharia Dois", cnpj: "Isento" });
  assert.notEqual(outroIsento.fornecedor_id, isento.fornecedor_id);
  assert.equal(outroIsento.fornecedor, "Borracharia Dois");

  // o mesmo nome de um do cadastro, com outro CNPJ: não junta, e o papel sai com o que a pessoa escreveu
  const central = await fornecedor({
    nome_razao: "Elétrica do Centro",
    cnpj: "44.444.444/0001-44",
    telefone: "(31) 3000-0044",
  });
  const outra = { nome: "Elétrica do Centro", cnpj: "88.888.888/0001-88" };
  const daOutra = await novo({ ...outra, telefone: "(31) 3000-0088" });
  assert.notEqual(daOutra.fornecedor_id, central);
  assert.deepEqual(papel(daOutra), [outra.nome, outra.cnpj, "(31) 3000-0088"]);
  assert.equal((await novo(outra)).fornecedor_id, daOutra.fornecedor_id); // e não entra outra vez
  // sem CNPJ escrito, ou sem CNPJ de verdade no cadastro, continua valendo o nome: o mais antigo
  assert.equal((await novo({ nome: "eletrica do centro" })).fornecedor_id, central);
  assert.equal(
    (await novo({ nome: "Borracharia Um", cnpj: "55.555.555/0001-55" })).fornecedor_id,
    isento.fornecedor_id
  );
});

// ─── Enquanto está fora ─────────────────────────────────────────────────────

test("o celular: antes, o que a pessoa disse; fora, manutenção e quantas; depois, some da lista", async () => {
  const p = await vistoriar(
    { Cones: VENCEU, [CINTO]: PRECISA, [ESCADA]: FALTA },
    { inicio: haDias(1) }
  );
  const outras = { [CINTO]: ["manutencao", null], [ESCADA]: ["falta", null] };
  assert.deepEqual(await noCelular(), { Cones: ["quebrada", null], ...outras });

  const envio = await envia([{ pendencia_id: p.Cones, quantidade: 3 }]);
  assert.deepEqual(await noCelular(), { Cones: ["manutencao", 3], ...outras });
  // "ainda não voltou": é a mesma, com o texto do dia em que ela foi vista ruim
  assert.equal((await vistoriar({ Cones: "na_manutencao" })).Cones, p.Cones);
  assert.deepEqual(await noCelular(), { Cones: ["manutencao", 3], ...outras });
  const cones = (await abertas()).find((x) => x.id === p.Cones);
  assert.deepEqual([cones.tipo, cones.texto], ["manutencao", "Venceu"]);

  await volta(envio.id, [{ id: envio.itens[0].id, fora: 3, boas: 1 }]);
  assert.deepEqual(await noCelular(), { Cones: ["manutencao", 2], ...outras });
  await volta(envio.id, [{ id: envio.itens[0].id, fora: 2, boas: 2 }]);
  assert.deepEqual(await noCelular(), outras);
});

test("a do eletricista também vai, e o celular dele sabe em qualquer caminhão", async () => {
  for (const caminhao of [c.c1, c.c2])
    await rpc(db, c.sst, "cam_salvar_pessoas", [
      caminhao,
      [{ funcionario_id: c.pedro, papeis: ["eletricista"] }],
    ]);
  const feito_por = { id: c.pedro };
  const p = await vistoriar({ "Alicate universal": VENCEU }, { de: "eletricista", feito_por });
  const { itens } = await envia([{ pendencia_id: p["Alicate universal"] }], { tipo: "conserto" });
  // outro eletricista tem o alicate dele: sem o dono, quem recebe de volta não sabe de quem é o que reprovou
  assert.equal(itens[0].quem, "Pedro Operador");
  const cel = await liberar(db, c.pedro);
  for (const caminhao of [0, 1])
    assert.deepEqual(await noCelular(cel, caminhao), { "Alicate universal": ["manutencao", 1] });
});

test("com a ferramenta fora, o BOM da vistoria não fecha nada: quem encerra o envio é o escritório", async () => {
  const p = await vistoriar({ Cones: VENCEU, [CINTO]: PRECISA }, { inicio: haDias(1) });
  const envio = await envia([{ pendencia_id: p.Cones, quantidade: 2 }, { pendencia_id: p[CINTO] }]);
  const [cones, cinto] = envio.itens.map((i) => i.id);
  // o celular que não sabe do envio só tem BOM para dizer das 18 que ficaram; o que sabe manda o mesmo quando voltou
  assert.deepEqual(await vistoriar({ Cones: "boa", [CINTO]: "boa" }), p);
  assert.deepEqual(await noCelular(), { Cones: ["manutencao", 2], [CINTO]: ["manutencao", 1] });
  let visto = (await lista()).envios[0];
  assert.deepEqual(
    [visto.aberto, ...situacoes(visto)],
    [true, ["fora", 0, 0, 2], ["fora", 0, 0, 1]]
  );
  // a resposta fica gravada na vistoria
  const { boas } = await um(
    db,
    "select count(*)::int as boas from cam_vistoria_item where empresa_id = $1 and resposta = 'boa'",
    [c.e1]
  );
  assert.equal(boas, 2);

  // voltou uma parte: o BOM continua sem fechar; voltou o resto: aí sim a ferramenta sai da lista
  await volta(envio.id, [{ id: cones, fora: 2, boas: 1 }]);
  await vistoriar({ Cones: "boa" });
  assert.deepEqual(await noCelular(), { Cones: ["manutencao", 1], [CINTO]: ["manutencao", 1] });
  visto = await volta(envio.id, [
    { id: cones, fora: 1, boas: 1 },
    { id: cinto, fora: 1, sem_conserto: 1 },
  ]);
  assert.deepEqual(
    [visto.aberto, ...situacoes(visto)],
    [false, ["voltou", 2, 0, 0], ["sem_conserto", 0, 1, 0]]
  );
  // a que voltou sem conserto não está mais fora, e mesmo assim o BOM não fecha
  assert.deepEqual(await noCelular(), { [CINTO]: ["manutencao", null] });
  assert.deepEqual(await vistoriar({ [CINTO]: "boa" }), { [CINTO]: p[CINTO] });
});

test("a que voltou sem conserto fica na lista até o escritório resolver, ou até irem todas de novo e voltarem boas", async () => {
  const p = await vistoriar({ Cones: VENCEU, [CINTO]: VENCEU }, { inicio: haDias(1) });
  const envio = await envia([
    { pendencia_id: p.Cones, quantidade: 2 },
    { pendencia_id: p[CINTO], quantidade: 2 },
  ]);
  // esta foi feita com elas fora e só chegou depois do Chegou: o celular estava sem sinal
  const semSinal = vistoria(c.c1, { [f.Cones]: "boa", [f[CINTO]]: "boa" }, agoraMesmo());
  await volta(envio.id, [
    { id: envio.itens[0].id, fora: 2, boas: 1, sem_conserto: 1, texto: "Trincou por dentro" },
    { id: envio.itens[1].id, fora: 2, sem_conserto: 2 },
  ]);
  const naLista = async () => (await abertas()).map((x) => x.ferramenta);
  assert.ok((await enviar(db, c.cel, semSinal)).registros[0].ok);
  assert.deepEqual(await naLista(), [CINTO, "Cones"]);
  // nem o BOM do dia seguinte, de quem só olhou
  await vistoriar({ Cones: "boa", [CINTO]: "boa" }, agoraMesmo());
  assert.deepEqual(await naLista(), [CINTO, "Cones"]);

  await resolver(p.Cones, "chegou_outra");
  assert.deepEqual(await naLista(), [CINTO]);
  const outro = await envia([{ pendencia_id: p[CINTO], quantidade: 2 }]);
  await volta(outro.id, [{ id: outro.itens[0].id, fora: 2, boas: 2 }]);
  assert.deepEqual(await naLista(), []);
});

test("FALTA da que saiu inteira é só ainda não voltou; da que saiu em parte, fica como a equipe disse", async () => {
  const p = await vistoriar({ Cones: VENCEU, [CINTO]: VENCEU }, { inicio: haDias(1) });
  const envio = await envia([
    { pendencia_id: p.Cones, quantidade: 2 },
    { pendencia_id: p[CINTO], quantidade: 2 },
  ]);
  // o celular que não sabe do envio só tem FALTA para dizer das que saíram
  await vistoriar({
    Cones: { resposta: "falta", faltam: 2 },
    [CINTO]: { resposta: "falta", faltam: 2 },
  });
  const gravado = await todos(
    db,
    `select i.nome, i.resposta, i.faltam from cam_vistoria_item i join cam_vistoria v on v.id = i.vistoria_id
      where i.pendencia_id = any($1) order by v.inicio, i.nome`,
    [[p.Cones, p[CINTO]]]
  );
  assert.deepEqual(gravado.map(Object.values), [
    [CINTO, "quebrada", null],
    ["Cones", "quebrada", null],
    [CINTO, "na_manutencao", null], // saíram os 2 que o caminhão tem: não é notícia
    ["Cones", "falta", 2], // saíram 2 de 20: não dá para saber se quem respondeu contou as que saíram
  ]);
  // o que foi dito antes continua valendo, e depois de um cancelamento dá para enviar de novo
  await cancela(envio.id);
  const cinto = (await abertas()).find((x) => x.id === p[CINTO]);
  assert.deepEqual([cinto.tipo, cinto.texto, cinto.faltam], ["quebrada", "Venceu", null]);
  assert.equal((await envia([{ pendencia_id: p[CINTO], quantidade: 2 }])).numero, 2);
});

test("o que a equipe avisa depois do envio aparece nele, e segura a pendência aberta quando as outras voltam boas", async () => {
  const p = await vistoriar(
    { Cones: VENCEU, [CINTO]: VENCEU, [ESCADA]: VENCEU },
    { inicio: haDias(1) }
  );
  const envio = await envia([
    { pendencia_id: p.Cones, quantidade: 2 },
    { pendencia_id: p[CINTO] },
    { pendencia_id: p[ESCADA] },
    ...ESCRITA,
  ]);
  const avisos = async () => (await lista()).envios[0].itens.map((i) => [i.depois, i.boa_em]);
  const nada = [null, null];
  assert.deepEqual(
    envio.itens.map((i) => [i.depois, i.boa_em]),
    [nada, nada, nada, nada]
  );
  // vale a hora em que a vistoria foi feita: a de antes do envio, que só chegou agora, não é aviso de depois dele
  await vistoriar({ Cones: { resposta: "falta", faltam: 1 }, [CINTO]: "boa" });
  assert.deepEqual(await avisos(), [nada, nada, nada, nada]);

  // depois do envio: das que ficaram, faltam 3 cones e o cinto está com defeito; a escada, a equipe marcou BOM
  await vistoriar(
    {
      Cones: { resposta: "falta", faltam: 3 },
      [CINTO]: { resposta: "quebrada", texto: "Fivela solta" },
      [ESCADA]: "boa",
    },
    agoraMesmo()
  );
  const [cones, cinto, escada, vara] = (await lista()).envios[0].itens;
  const { em } = cones.depois;
  assert.ok(new Date(em) > new Date(envio.em));
  assert.deepEqual(
    [cones.depois, cones.boa_em],
    [{ tipo: "falta", faltam: 3, texto: null, por: "João Motorista", em }, null]
  );
  assert.deepEqual(
    [cinto.depois, cinto.boa_em],
    [{ tipo: "quebrada", faltam: null, texto: "Fivela solta", por: "João Motorista", em }, null]
  );
  assert.deepEqual([escada.depois, escada.boa_em, vara.depois, vara.boa_em], [null, em, ...nada]);
  // "ainda não voltou" não é aviso, e não apaga o que foi dito
  await vistoriar({ Cones: "na_manutencao", [CINTO]: "na_manutencao" }, agoraMesmo());
  assert.deepEqual((await avisos()).slice(0, 2), [
    [cones.depois, null],
    [cinto.depois, null],
  ]);

  // voltaram boas as que foram: a que não tem aviso fecha; as outras continuam abertas, com o que a equipe disse
  const r = await volta(envio.id, [
    { id: cones.id, fora: 2, boas: 2 },
    { id: cinto.id, fora: 1, boas: 1 },
    { id: escada.id, fora: 1, boas: 1 },
  ]);
  assert.deepEqual(situacoes(r), [
    ["voltou", 2, 0, 0],
    ["voltou", 1, 0, 0],
    ["voltou", 1, 0, 0],
    ["fora", 0, 0, 1],
  ]);
  const { ferramentas: naLista, ferramentas_resolvidas } = await irregular();
  assert.deepEqual(
    naLista.map((x) => [x.ferramenta, x.tipo, x.faltam, x.texto]),
    [
      [CINTO, "quebrada", null, "Fivela solta"],
      ["Cones", "falta", 3, null],
    ]
  );
  assert.deepEqual(
    ferramentas_resolvidas.map((x) => [x.ferramenta, x.como]),
    [[ESCADA, "consertou"]]
  );
  assert.deepEqual(await noCelular(), { Cones: ["falta", null], [CINTO]: ["quebrada", null] });
});

test("o BOM de depois do envio só conta o da mesma ferramenta, no mesmo caminhão ou do mesmo eletricista", async () => {
  await rpc(db, c.sst, "cam_salvar_pessoas", [
    c.c1,
    [
      { funcionario_id: c.joao, papeis: ["dirige"] },
      { funcionario_id: c.pedro, papeis: ["eletricista"] },
      { funcionario_id: c.ana, papeis: ["eletricista"] },
    ],
  ]);
  const doEletricista = (id, doNome, quando) =>
    vistoriar(doNome, { de: "eletricista", feito_por: { id }, ...quando });
  await doEletricista(c.pedro, { "Alicate universal": VENCEU }, { inicio: haDias(1) });
  const p = await vistoriar({ Cones: VENCEU }, { inicio: haDias(1) });
  const envio = await envia(
    [{ pendencia_id: p["Alicate universal"] }, { pendencia_id: p.Cones, quantidade: 2 }],
    { tipo: "conserto" }
  );
  const boas = async () => (await lista()).envios[0].itens.map((i) => i.boa_em);
  // o alicate de outro eletricista e os cones do outro caminhão são outros
  await doEletricista(c.ana, { "Alicate universal": "boa" }, agoraMesmo());
  await enviar(db, c.cel, vistoria(c.c2, { [f.Cones]: "boa" }, agoraMesmo()));
  assert.deepEqual(await boas(), [null, null]);
  await doEletricista(c.pedro, { "Alicate universal": "boa" }, agoraMesmo());
  await vistoriar({ Cones: "boa" }, agoraMesmo());
  const [doAlicate, dosCones] = await boas();
  assert.ok(new Date(doAlicate) > new Date(envio.em), String(doAlicate));
  assert.ok(new Date(dosCones) > new Date(doAlicate), String(dosCones));
});

test("com a ferramenta fora, o Resolver de uma tela velha não vale: a que volta reprovada tem de estar na lista", async () => {
  const p = await vistoriar({ Cones: VENCEU, [CINTO]: PRECISA });
  const envio = await envia([{ pendencia_id: p.Cones, quantidade: 2 }]);
  const outro = await envia([{ pendencia_id: p[CINTO] }], { tipo: "conserto" });
  const noEnvio = ({ numero }) =>
    `Esta ferramenta foi para a manutenção no envio ${numero}. Atualize a lista.`;
  for (const como of ["chegou_outra", "consertou", "apareceu", "nao_precisa"]) {
    await diz(resolver(p.Cones, como), noEnvio(envio));
    await diz(resolver(p[CINTO], como), noEnvio(outro));
  }
  // quem não pode mexer continua ouvindo só isso
  await recusa(
    rpc(db, c.ver, "cam_ferramenta_resolver", [p.Cones, "consertou", null]),
    /permissão/
  );
  // com uma de volta e a outra ainda lá, também não
  await volta(envio.id, [{ id: envio.itens[0].id, fora: 2, boas: 1 }]);
  await diz(resolver(p.Cones, "consertou"), noEnvio(envio));
  assert.deepEqual((await irregular()).ferramentas_resolvidas, []);
  // a última voltou reprovada: está na lista, e agora quem resolve é o escritório
  const r = await volta(envio.id, [{ id: envio.itens[0].id, fora: 1, sem_conserto: 1 }]);
  assert.deepEqual([r.aberto, ...situacoes(r)], [false, ["sem_conserto", 1, 1, 0]]);
  assert.deepEqual((await abertas()).map((x) => x.ferramenta).sort(), [CINTO, "Cones"]);
  await resolver(p.Cones, "chegou_outra");
  // o envio cancelado devolve a ferramenta para a lista, e o Resolver vale de novo
  await cancela(outro.id);
  await resolver(p[CINTO], "consertou");
  assert.deepEqual(await abertas(), []);
});

test("a pendência que fechou com a ferramenta fora, enquanto a 0211 esteve desfeita, não atrapalha o Chegou nem o Cancelar", async () => {
  const p = await vistoriar({ Cones: VENCEU, [CINTO]: PRECISA });
  const envio = await envia([{ pendencia_id: p.Cones, quantidade: 2 }]);
  const outro = await envia([{ pendencia_id: p[CINTO] }], { tipo: "conserto" });
  for (const id of [p.Cones, p[CINTO]])
    await db.query(
      `insert into cam_pendencia_baixa (pendencia_id, empresa_id, como, por_nome)
       values ($1, $2, 'chegou_outra', 'x')`,
      [id, c.e1]
    );
  assert.deepEqual(await abertas(), []);
  // as que estão com o fornecedor continuam lá: nenhum dos dois envios se encerra sozinho
  assert.deepEqual(
    (await lista()).envios.map((e) => [e.aberto, ...situacoes(e)]),
    [
      [true, ["fora", 0, 0, 2]],
      [true, ["fora", 0, 0, 1]],
    ]
  );
  // o escritório ainda registra a volta, e a baixa que já existia fica como estava
  const r = await volta(envio.id, [{ id: envio.itens[0].id, fora: 2, boas: 2 }]);
  assert.deepEqual([r.aberto, ...situacoes(r)], [false, ["voltou", 2, 0, 0]]);
  assert.deepEqual(
    (await irregular()).ferramentas_resolvidas.map((x) => [x.ferramenta, x.como]).sort(),
    [
      [CINTO, "chegou_outra"],
      ["Cones", "chegou_outra"],
    ]
  );
  // ou cancela, se foi engano
  assert.deepEqual(situacoes(await cancela(outro.id)), [["cancelado", 0, 0, 0]]);
});

test("aviso das 17h10: a que está fora conta como manutenção, e a que voltou sem conserto, não", async () => {
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), true, null]);
  const aviso = async () => {
    await limparFila(db);
    await srv(db, "cam_avisos_tarde");
    const { texto } = (await fila(db)).find((x) => x.telefone === "31900000001");
    return texto.split("\n").filter((l) => l.includes("Ferramentas"));
  };
  const p = await vistoriar({ Cones: VENCEU, [CINTO]: VENCEU });
  assert.deepEqual(await aviso(), ["• Ferramentas, Caminhão 1: 2 com defeito."]);
  const envio = await envia([{ pendencia_id: p.Cones }]);
  assert.deepEqual(await aviso(), ["• Ferramentas, Caminhão 1: 1 com defeito, 1 para manutenção."]);
  await volta(envio.id, [{ id: envio.itens[0].id, fora: 1, sem_conserto: 1 }]);
  assert.deepEqual(await aviso(), ["• Ferramentas, Caminhão 1: 2 com defeito."]);
});

// ─── Chegou ─────────────────────────────────────────────────────────────────

test("volta em duas vezes: soma, e a última tira a ferramenta da lista dizendo de onde voltou", async () => {
  const p = await vistoriar({ Cones: VENCEU }, { inicio: haDias(5) });
  const envio = await envia([{ pendencia_id: p.Cones, quantidade: 3 }, ...ESCRITA], {
    saiu_em: dia(-5),
  });
  const [cones, vara] = envio.itens.map((i) => i.id);
  const primeira = { dia: dia(-2) };
  let r = await volta(
    envio.id,
    [{ id: cones, fora: 3, boas: 2, texto: " Etiqueta  nova " }],
    primeira
  );
  assert.deepEqual(situacoes(r), [
    ["fora", 2, 0, 1],
    ["fora", 0, 0, 1],
  ]);
  assert.deepEqual([r.aberto, r.itens[0].volta_texto], [true, "Etiqueta nova"]);
  assert.deepEqual(
    await um(
      db,
      `select volta_por, (volta_em at time zone 'America/Sao_Paulo')::date::text as volta_dia
         from cam_manutencao_item where id = $1`,
      [cones]
    ),
    { volta_por: "Rita da Segurança", volta_dia: dia(-2) }
  );
  assert.equal((await abertas()).length, 1);

  await diz(
    volta(envio.id, [{ id: cones, fora: 1, boas: 1, sem_conserto: 1 }]),
    "Voltou mais do que foi."
  );
  r = await volta(envio.id, [
    { id: cones, fora: 1, boas: "1", sem_conserto: "", texto: "Sem a capa" },
  ]);
  assert.deepEqual(situacoes(r)[0], ["voltou", 3, 0, 0]);
  assert.equal(r.aberto, true); // falta a que foi escrita à mão
  const { ferramentas: naLista, ferramentas_resolvidas } = await irregular();
  assert.deepEqual(naLista, []);
  assert.deepEqual(
    ferramentas_resolvidas.map((x) => [x.ferramenta, x.como, x.texto, x.por]),
    [
      [
        "Cones",
        "consertou",
        "Voltou de Laboratório Exemplo, envio 1. Etiqueta nova. Sem a capa",
        "Rita da Segurança",
      ],
    ]
  );
  r = await volta(envio.id, [{ id: vara, fora: 1, boas: 1 }]);
  assert.deepEqual([r.aberto, r.voltou_em], [false, null]); // o dia em que voltou é o do caminhão
});

test("o que volta sem conserto continua na lista, e pode ir para outro lugar", async () => {
  const p = await vistoriar({ Cones: VENCEU });
  const envio = await envia([{ pendencia_id: p.Cones, quantidade: 3 }]);
  const r = await volta(envio.id, [{ id: envio.itens[0].id, fora: 3, boas: 2, sem_conserto: 1 }]);
  assert.deepEqual([r.aberto, ...situacoes(r)], [false, ["sem_conserto", 2, 1, 0]]);
  assert.deepEqual(await noCelular(), { Cones: ["quebrada", null] });
  assert.deepEqual(
    (await abertas()).map((x) => x.id),
    [p.Cones]
  );
  const outro = await envia([{ pendencia_id: p.Cones }], { tipo: "conserto" });
  assert.deepEqual(await noCelular(), { Cones: ["manutencao", 1] });
  await volta(outro.id, [{ id: outro.itens[0].id, fora: 1, boas: 1 }]);
  // são 20 no caminhão, e o sistema não sabe se é a mesma que foi: quem a tira da lista é o escritório
  assert.deepEqual(await noCelular(), { Cones: ["quebrada", null] });
  await resolver(p.Cones, "consertou");
  assert.deepEqual(await abertas(), []);
  assert.deepEqual(situacoes((await lista()).envios[1]), [["sem_conserto", 2, 1, 0]]);
});

test("chegou: o que não dá para entender não grava nada", async () => {
  const p = await vistoriar({ Cones: VENCEU });
  const envio = await envia([{ pendencia_id: p.Cones, quantidade: 3 }, ...ESCRITA], {
    saiu_em: dia(-2),
  });
  const outro = await envia(ESCRITA);
  const [{ id }, { id: vara }] = envio.itens;
  const br = (d) => d.split("-").reverse().join("/");
  for (const quando of [dia(-3), dia(1)])
    await diz(
      volta(envio.id, [{ id, fora: 3, boas: 1 }], { dia: quando }),
      `Confira o dia em que voltou: de ${br(dia(-2))} até hoje.`
    );
  for (const itens of [
    undefined,
    null,
    [],
    [{ id }],
    [{ id, boas: 0, sem_conserto: 0, texto: " " }],
  ])
    await diz(volta(envio.id, itens), "Diga quantas voltaram.");
  await diz(volta(envio.id, [], { encerrar: true }), "Diga quantas voltaram."); // isso é da oficina
  for (const errado of [{ boas: -1 }, { boas: "duas" }, { boas: 1, sem_conserto: 1.5 }])
    await diz(volta(envio.id, [{ id, fora: 3, ...errado }]), "Confira quantas voltaram: Cones.");
  for (const deOutro of [outro.itens[0].id, novoId(), "x", undefined])
    await diz(
      volta(envio.id, [
        { id, fora: 3, boas: 3 },
        { id: deOutro, fora: 1, boas: 1 },
      ]),
      "Esta linha não é deste envio. Atualize a lista."
    );
  await diz(
    volta(envio.id, [
      { id, fora: 3, boas: 3 },
      { id: vara, fora: 1, boas: 2 },
    ]),
    "Voltou mais do que foi."
  );
  assert.deepEqual((await lista()).envios, [envio, outro]);
  assert.equal((await abertas()).length, 1);

  // Com número, a tela tem de mandar quantas ela mostrava fora na linha. Sem isso, ou se já mudou (a mesma chamada de
  // novo, ou outra pessoa), não soma outra vez
  const mudou = "Esta lista já mudou. Atualize e confira.";
  for (const fora of [undefined, null, "", "x", 2, 4])
    await diz(volta(envio.id, [{ id, fora, boas: 1 }]), mudou);
  await diz(volta(envio.id, [{ id, sem_conserto: 3 }]), mudou);
  assert.deepEqual((await lista()).envios, [envio, outro]);
  const uma = [{ id, fora: 3, boas: 1 }];
  assert.equal((await volta(envio.id, uma)).itens[0].boas, 1);
  await diz(volta(envio.id, uma), mudou);
  assert.equal((await volta(envio.id, [{ id, fora: "2", boas: 1 }])).itens[0].boas, 2);

  // só o que escrever não soma nada: vai sem o "fora", ou com ele já mudado
  for (const [fora, texto] of [
    [undefined, "Veio com a nota"],
    [3, "Falta a capa"],
  ])
    await volta(envio.id, [{ id, fora, texto }]);
  const [{ itens }] = (await lista()).envios;
  assert.deepEqual(
    [itens[0].boas, itens[0].fora, itens[0].volta_texto],
    [2, 1, "Veio com a nota. Falta a capa"]
  );
});

// ─── Oficina ────────────────────────────────────────────────────────────────

test("oficina: vai o defeito, com o nome dele e o que a equipe disse, e a lista não decide nada", async () => {
  const pneu = await defeito("pneu_frente_motorista", { texto: "Careca" }); // este para o caminhão
  const outra = await defeito(null, { origem: "avulso", texto: "Freio demorando para soltar" });
  const antes = [await situacao(db, pneu), await situacao(db, outra)];
  assert.deepEqual(
    antes.map((s) => [s.situacao, s.parado]),
    [
      ["decidir", true],
      ["decidir", false],
    ]
  );
  await limparFila(db);
  const itens = [
    { problema_id: pneu, nome: "outro nome", quantidade: 5, motivo: "outro motivo" },
    { problema_id: outra },
    { nome: "Trocar o óleo", motivo: "Vence logo" },
  ];
  const envio = await paraOficina(itens);
  assert.deepEqual([envio.caminhao_id, envio.caminhao, envio.aberto], [c.c1, "Caminhão 1", true]);
  assert.deepEqual(
    envio.itens.map((i) => [i.problema_id, i.nome, i.motivo, i.caminhao, i.quantidade, i.situacao]),
    [
      [pneu, "Pneu da frente, lado do motorista", "Careca", "Caminhão 1", 1, "fora"],
      [
        outra,
        "Freio demorando para soltar",
        "Freio demorando para soltar",
        "Caminhão 1",
        1,
        "fora",
      ],
      [null, "Trocar o óleo", "Vence logo", "Caminhão 1", 1, "fora"],
    ]
  );
  assert.deepEqual([await situacao(db, pneu), await situacao(db, outra)], antes);
  assert.deepEqual(await fila(db), []);
  // o mesmo defeito pode estar em outra lista, mas não duas vezes na mesma
  assert.equal((await paraOficina([{ problema_id: pneu }])).numero, 2);
  await diz(
    paraOficina([{ problema_id: pneu }, { problema_id: pneu }]),
    "Pneu da frente, lado do motorista está duas vezes na lista."
  );
});

test("oficina: só o que está aberto naquele caminhão", async () => {
  const no2 = await defeito("tacografo", {}, c.c2);
  const fechado = await defeito("tacografo");
  await consertar(fechado);
  for (const problema_id of [no2, fechado, novoId(), "x", ""])
    await diz(
      paraOficina([{ problema_id, nome: "Tacógrafo" }]),
      "Tacógrafo não está mais na lista deste caminhão. Atualize a tela."
    );
  for (const caminhao_id of [undefined, null, c.c9, "x"])
    await diz(paraOficina([{ problema_id: no2 }], { caminhao_id }), "Escolha o caminhão.");
  for (const tipo of ["laboratorio", "conserto"])
    await diz(envia([{ problema_id: no2 }], { tipo }), "Defeito do caminhão vai para a oficina.");
  await db.query("update caminhao set deleted_at = now() where id = $1", [c.c2]);
  await diz(paraOficina([{ problema_id: no2 }], { caminhao_id: c.c2 }), "Escolha o caminhão.");
  // no laboratório e no conserto o caminhão da tela não conta: cada linha tem o seu
  assert.equal((await envia(ESCRITA, { caminhao_id: c.c1 })).caminhao_id, null);
});

test("oficina: o laudo que o Sistema cobra também vai, e se resolve quando o novo é lançado", async () => {
  await rpc(db, c.sst, "cam_guias_ligar", [c.e1, true]);
  const { problemas } = await irregular();
  const laudo = problemas.find((x) => x.item === "doc:laudo_munck" && x.caminhao_id === c.c1);
  const envio = await paraOficina([{ problema_id: laudo.id }]);
  assert.deepEqual(
    [envio.itens[0].nome, envio.itens[0].motivo, envio.itens[0].situacao],
    [laudo.titulo, laudo.texto, "fora"]
  );
  await documento(db, c.sst, c.c1, "laudo_munck");
  const [depois] = (await lista()).envios;
  assert.deepEqual([depois.aberto, ...situacoes(depois)], [true, ["resolvida", 0, 0, 0]]);
});

test("oficina: o conserto se registra no defeito, o escrito à mão tem Feito, e só fecha com o caminhão de volta", async () => {
  const pneu = await defeito("pneu_frente_motorista", { texto: "Careca" });
  const farol = await defeito("farois_lanternas", { noite_ou_chuva: false });
  const envio = await paraOficina(
    [{ problema_id: pneu }, { problema_id: farol }, { nome: "Trocar o óleo" }],
    { saiu_em: dia(-3) }
  );
  const [doPneu, doFarol, oleo] = envio.itens.map((i) => i.id);
  await diz(
    volta(envio.id, [
      { id: oleo, fora: 1, boas: 1 },
      { id: doPneu, boas: 1 },
    ]),
    "Registre o conserto deste defeito."
  );
  let r = await volta(envio.id, [
    { id: oleo, fora: 1, boas: 1 },
    { id: doFarol, texto: "Falta a peça" },
  ]);
  assert.deepEqual(situacoes(r), [
    ["fora", 0, 0, 1],
    ["fora", 0, 0, 1],
    ["voltou", 1, 0, 0],
  ]);
  assert.equal(r.itens[1].volta_texto, "Falta a peça");
  await consertar(pneu);
  [r] = (await lista()).envios;
  assert.deepEqual([r.aberto, r.itens[0].situacao], [true, "resolvida"]);

  r = await volta(envio.id, [], { encerrar: true, dia: dia(-1) });
  assert.deepEqual([r.aberto, r.voltou_em, r.voltou_por], [false, dia(-1), "Rita da Segurança"]);
  assert.deepEqual(situacoes(r), [
    ["resolvida", 0, 0, 0],
    ["sem_conserto", 0, 0, 0], // o caminhão voltou sem ele feito
    ["voltou", 1, 0, 0],
  ]);
  assert.equal((await situacao(db, farol)).situacao, "decidir"); // continua na lista
  for (const extra of [{}, { encerrar: true }])
    await diz(
      volta(envio.id, [{ id: doFarol, texto: "x" }], extra),
      "Este envio já foi encerrado. Atualize a lista."
    );

  // com tudo feito, continua aberto até o caminhão voltar; dá para dizer as duas coisas de uma vez
  const outro = await paraOficina(ESCRITA);
  const feito = [{ id: outro.itens[0].id, fora: 1, boas: 1 }];
  assert.equal((await volta(outro.id, feito)).aberto, true);
  const juntos = await paraOficina(ESCRITA);
  r = await volta(juntos.id, [{ id: juntos.itens[0].id, fora: 1, boas: 1 }], { encerrar: true });
  assert.deepEqual([r.aberto, r.voltou_em, ...situacoes(r)], [false, dia(), ["voltou", 1, 0, 0]]);
});

// ─── Cancelar e anexar ──────────────────────────────────────────────────────

test("cancelar: com motivo, só enquanto nada voltou, e a ferramenta volta para a lista sozinha", async () => {
  const p = await vistoriar({ Cones: VENCEU });
  const envio = await envia([{ pendencia_id: p.Cones, quantidade: 2 }]);
  for (const motivo of [null, "  "])
    await diz(cancela(envio.id, motivo), "Escreva por que está cancelando.");
  const r = await cancela(envio.id, " Foi  engano ");
  assert.deepEqual(
    [r.aberto, r.cancelado_por, r.cancelado_motivo, ...situacoes(r)],
    [false, "Rita da Segurança", "Foi engano", ["cancelado", 0, 0, 0]]
  );
  assert.ok(new Date(r.cancelado_em) <= new Date());
  assert.deepEqual(await noCelular(), { Cones: ["quebrada", null] });
  const encerrado = "Este envio já foi encerrado. Atualize a lista.";
  await diz(cancela(envio.id), encerrado);
  await diz(volta(envio.id, [{ id: envio.itens[0].id, fora: 2, boas: 1 }]), encerrado);

  const outro = await envia([{ pendencia_id: p.Cones, quantidade: 2 }]);
  await volta(outro.id, [{ id: outro.itens[0].id, fora: 2, sem_conserto: 1 }]);
  await diz(cancela(outro.id), "Já voltou alguma coisa deste envio.");
  await volta(outro.id, [{ id: outro.itens[0].id, fora: 1, boas: 1 }]);
  await diz(cancela(outro.id), "Já voltou alguma coisa deste envio.");
  const oficina = await paraOficina(ESCRITA);
  await volta(oficina.id, [], { encerrar: true });
  await diz(cancela(oficina.id), encerrado);
});

test("laudo ou nota: cada arquivo entra uma vez, também depois de encerrado; em cancelado, não", async () => {
  const envio = await envia(ESCRITA);
  const ref = `laudos/${c.e1}/novo.pdf`;
  await anexa(envio.id, ref, "Laudo novo.pdf");
  const [{ id, em, ...arquivo }] = (await anexa(envio.id, ref, "O mesmo")).arquivos;
  assert.ok(id && new Date(em) <= new Date());
  assert.deepEqual(arquivo, { ref, nome: "Laudo novo.pdf", por: "Rita da Segurança" });
  await volta(envio.id, [{ id: envio.itens[0].id, fora: 1, boas: 1 }]);
  const r = await anexa(envio.id, `laudos/${c.e1}/nota.jpg`, " ");
  assert.deepEqual(
    [r.aberto, r.arquivos.map((x) => x.nome)],
    [false, ["Laudo novo.pdf", "Arquivo"]]
  );
  for (const errado of [
    null,
    "",
    `laudos/${c.e2}/novo.pdf`,
    `inspecoes/${c.e1}/novo.jpg`,
    `https://exemplo.test/laudos/${c.e1}/novo.pdf`,
  ])
    await diz(
      anexa(envio.id, errado),
      "O arquivo não foi enviado para o lugar certo. Escolha de novo."
    );
  // o mesmo arquivo serve a dois envios
  const outro = await envia(ESCRITA);
  assert.equal((await anexa(outro.id, ref)).arquivos.length, 1);
  await cancela(outro.id);
  await diz(anexa(outro.id), "Este envio foi cancelado. Atualize a lista.");
});

// ─── A lista da tela ────────────────────────────────────────────────────────

test("a lista: os abertos, do mais velho; depois os que acabaram em 90 dias, até 40", async () => {
  const oDe = (saiu) => envia(ESCRITA, { saiu_em: dia(saiu) });
  const numeros = async () => (await lista()).envios.map((e) => e.numero);
  assert.deepEqual(await numeros(), []);
  const envios = [];
  for (const saiu of [-1, -9, -5, -5, -9]) envios.push(await oDe(saiu));
  const [velho, cancelado] = [envios[1], envios[4]];
  assert.deepEqual(await numeros(), [2, 5, 3, 4, 1]);
  await volta(velho.id, [{ id: velho.itens[0].id, fora: 1, boas: 1 }], { dia: dia(-1) });
  await cancela(cancelado.id);
  assert.deepEqual(await numeros(), [3, 4, 1, 5, 2]); // dos que acabaram, primeiro o último

  // o que acabou há mais de 90 dias sai da tela, por mais que o envio seja antigo ou novo
  const acabouHa = (id, dias) =>
    db.query("update cam_manutencao_item set volta_em = $2 where manutencao_id = $1", [
      id,
      haDias(dias),
    ]);
  await db.query("update cam_manutencao set em = $2, saiu_em = $3 where id = $1", [
    velho.id,
    haDias(200),
    dia(-200),
  ]);
  await acabouHa(velho.id, 89);
  assert.deepEqual(await numeros(), [3, 4, 1, 5, 2]);
  await acabouHa(velho.id, 91);
  assert.deepEqual(await numeros(), [3, 4, 1, 5]);

  // muitos cancelados não escondem os abertos
  await db.query(
    `insert into cam_manutencao (id, empresa_id, numero, tipo, fornecedor, saiu_em, por_nome, cancelado_em)
     select gen_random_uuid(), $1, 100 + n, 'conserto', 'Oficina Exemplo', current_date, 'x',
            now() - n * interval '1 day' from generate_series(1, 45) n`,
    [c.e1]
  );
  const todosOs = await numeros();
  assert.equal(todosOs.length, 3 + 40);
  assert.deepEqual(todosOs.slice(0, 5), [3, 4, 1, 5, 101]);
});

test("a lista: o envio acabou no dia em que a última linha voltou, e não quando a ferramenta foi resolvida", async () => {
  const p = await vistoriar({ Cones: VENCEU });
  const envio = await envia([{ pendencia_id: p.Cones }]);
  await volta(envio.id, [{ id: envio.itens[0].id, fora: 1, sem_conserto: 1 }]);
  await db.query("update cam_manutencao_item set volta_em = $2 where manutencao_id = $1", [
    envio.id,
    haDias(91),
  ]);
  assert.deepEqual((await lista()).envios, []);
  // a que voltou sem conserto continua em Irregular: resolvê-la meses depois não traz o envio de volta para a tela
  await rpc(db, c.sst, "cam_ferramenta_resolver", [p.Cones, "nao_precisa", null]);
  assert.deepEqual((await lista()).envios, []);
});

// ─── Quem pode o quê ────────────────────────────────────────────────────────

test("quem só vê lê e não grava; sem permissão não lê; uma empresa não alcança a outra", async () => {
  const envio = await envia(ESCRITA);
  const { id } = envio;
  const semPermissao = /^Você não tem permissão para isso em Caminhões$/;
  const deOutra = /^Acesso negado: .* de outra empresa$/;
  assert.deepEqual((await lista(c.ver)).envios, [envio]);
  await recusa(lista(c.nada), semPermissao);
  await recusa(lista(c.admin2), deOutra);
  const gravam = [
    (sessao) => envia(ESCRITA, {}, sessao),
    (sessao) => volta(id, [{ id: envio.itens[0].id, fora: 1, boas: 1 }], {}, sessao),
    (sessao) => cancela(id, "Foi engano", sessao),
    (sessao) => anexa(id, undefined, undefined, sessao),
  ];
  for (const grava of gravam) {
    await recusa(grava(c.ver), semPermissao);
    await recusa(grava(c.nada), semPermissao);
    await recusa(grava(c.admin2), deOutra);
  }
  // o número que não existe recebe a mesma frase do que é de outra empresa
  await recusa(volta(novoId(), []), deOutra);
  await recusa(cancela(novoId()), deOutra);
  await recusa(anexa(novoId()), deOutra);
  assert.deepEqual((await lista()).envios, [envio]);
  // o gestor cadastrado grava, mesmo sem a permissão marcada
  assert.equal((await cancela(id, "Foi engano", c.gestor)).cancelado_por, "Gil Gestor");
});

test("tabelas fechadas para a API, com RLS; função de dentro não é da tela", async () => {
  const tabelas = await todos(
    db,
    `select c.relname, c.relrowsecurity as rls, has_table_privilege('service_role', c.oid, 'select') as servidor,
            has_table_privilege('authenticated', c.oid, 'select,insert,update,delete,truncate') as aberta,
            has_table_privilege('anon', c.oid, 'select,insert,update,delete,truncate') as aberta_anon
       from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
        and c.relname like 'cam\\_manutencao%' order by 1`
  );
  assert.deepEqual(
    tabelas.map((t) => t.relname),
    ["cam_manutencao", "cam_manutencao_arquivo", "cam_manutencao_item"]
  );
  for (const { relname, ...t } of tabelas)
    assert.deepEqual(t, { rls: true, servidor: true, aberta: false, aberta_anon: false }, relname);
  const funcoes = await todos(
    db,
    `select p.proname as nome, p.prosecdef as definer, p.proconfig::text as config,
            has_function_privilege('anon', p.oid, 'execute') as anon,
            has_function_privilege('authenticated', p.oid, 'execute') as tela,
            has_function_privilege('service_role', p.oid, 'execute') as servidor
       from pg_proc p where p.pronamespace = 'public'::regnamespace
        and (p.proname like '%cam\\_manutenc%' or p.proname = '_cam_pendencia_fora') order by 1`
  );
  assert.deepEqual(
    funcoes.filter((x) => x.tela).map((x) => x.nome),
    [
      "cam_manutencao_anexar",
      "cam_manutencao_cancelar",
      "cam_manutencao_enviar",
      "cam_manutencao_laudos",
      "cam_manutencao_voltou",
      "cam_manutencoes",
    ]
  );
  assert.ok(funcoes.length > 5);
  for (const x of funcoes) {
    assert.deepEqual([x.definer, x.anon, x.servidor], [true, false, true], x.nome);
    assert.equal(x.config, "{search_path=public}", x.nome);
  }
});

test("direto no banco: cada um com o que é da sua empresa, a conta fecha, e nada se apaga", async () => {
  const p = await vistoriar({ Cones: VENCEU });
  const pneu = await defeito("pneu_frente_motorista");
  const envio = await envia([{ pendencia_id: p.Cones, quantidade: 2 }]);
  await anexa(envio.id);
  const poe = (tabela, linha) =>
    db.query(
      `insert into public.${tabela} (${Object.keys(linha)})
       values (${Object.keys(linha).map((_, i) => `$${i + 1}`)})`,
      Object.values(linha)
    );
  const novo = (dados) =>
    poe("cam_manutencao", {
      id: novoId(),
      empresa_id: c.e2,
      numero: 9,
      tipo: "conserto",
      fornecedor: "Oficina Exemplo",
      saiu_em: dia(),
      por_nome: "x",
      ...dados,
    });
  const linha = (dados) =>
    poe("cam_manutencao_item", {
      manutencao_id: envio.id,
      empresa_id: c.e1,
      ordem: 9,
      nome: "Corda",
      ...dados,
    });
  const deOutra = /empresa/;
  await recusa(novo({ fornecedor_id: lab }), deOutra);
  await recusa(novo({ tipo: "oficina", caminhao_id: c.c1 }), deOutra);
  await recusa(linha({ empresa_id: c.e2 }), deOutra);
  await recusa(novo({ tipo: "oficina" }), /cam_manutencao_caminhao_chk/);
  await recusa(novo({ empresa_id: c.e1, numero: 1 }), /cam_manutencao_empresa_id_numero_key/);
  await recusa(linha({ pendencia_id: p.Cones, problema_id: pneu }), /um_chk/);
  await recusa(linha({ quantidade: 0 }), /quantidade_check/);
  await recusa(linha({ quantidade: 2, boas: 2, sem_conserto: 1 }), /volta_chk/);
  await recusa(linha({ boas: -1 }), /volta_chk/);
  const arquivo = { manutencao_id: envio.id, empresa_id: c.e1, nome: "x", por_nome: "x" };
  await recusa(
    poe("cam_manutencao_arquivo", { ...arquivo, ref: `laudos/${c.e2}/x.pdf` }),
    /ref_chk/
  );
  for (const tabela of ["cam_manutencao_arquivo", "cam_manutencao_item", "cam_manutencao"]) {
    await recusa(db.query(`delete from public.${tabela}`), /não pode ser apagado/);
    await recusa(db.query(`truncate public.${tabela} cascade`), /não pode ser esvaziado/);
    await noPassado(db, `delete from public.${tabela}`); // a limpeza de teste, como nas outras
  }
});

test("a 0210 sozinha por cima desta desfaz a parte do envio em duas funções, e esta, logo depois, põe de volta", async () => {
  const p = await vistoriar({ Cones: VENCEU });
  await envia([{ pendencia_id: p.Cones, quantidade: 2 }]);
  const corpos = async () =>
    Object.fromEntries(
      (
        await todos(
          db,
          `select p.proname as nome, md5(p.prosrc) as corpo from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname like any ('{cam\\_%,\\_cam\\_%}')`
        )
      ).map((x) => [x.nome, x.corpo])
    );
  const antes = await corpos();
  try {
    await aplicar(db, MANUTENCAO);
    const meio = await corpos();
    assert.deepEqual(
      Object.keys(antes)
        .filter((nome) => antes[nome] !== meio[nome])
        .sort(),
      ["_cam_pendencias", "_cam_receber_vistoria"]
    );
    // é o que o cabeçalho da 0210 avisa: a que está com o fornecedor deixa de ser manutenção para o celular
    assert.deepEqual(await noCelular(), { Cones: ["quebrada", 2] });
  } finally {
    // e a 0215 depois dela: duas funções daqui estão refeitas lá
    await reaplicar(db, [ENVIO, LABORATORIO]);
  }
  assert.deepEqual(await corpos(), antes);
  assert.deepEqual(await noCelular(), { Cones: ["manutencao", 2] });
});

test("a _cam_receber_vistoria daqui é a da 0210, linha por linha, fora o que muda para a ferramenta que está fora", () => {
  const linhas = (arquivo) =>
    funcao(arquivo, "_cam_receber_vistoria")
      .split("\n")
      .map((l) => l.trim());
  const [da0210, daqui] = [linhas(MANUTENCAO), linhas(ENVIO)];
  // esta roda depois e é a que vale: quem consertar uma tem de consertar a outra
  assert.deepEqual(
    daqui.filter((l) => !da0210.includes(l)),
    [
      "v_quantas integer;",
      "v_quantas := case when i ->> 'quantidade' ~ '^\\d{1,3}$' then (i ->> 'quantidade')::integer",
      "when v_de = 'caminhao' then f.quantidade else f.quantidade_eletricista end;",
      "elsif v_resp = 'falta' and public._cam_pendencia_fora(v_pend) >= greatest(v_quantas, 1) then",
      "v_resp := 'na_manutencao';   -- saíram todas: falta porque está com o fornecedor",
      "-- com alguma fora, ou sem conserto, só o escritório fecha",
      "and public._cam_pendencia_fora(p.id) is null and not public._cam_manutencao_reprovada(p.id)",
      "values (p_envio.id, f.id, p_envio.empresa_id, coalesce(public._cam_texto(i ->> 'nome', 60), f.nome), v_quantas,",
    ]
  );
  // lá, a conta de quantas a lista pede está dentro do insert; aqui é feita antes, para comparar com as que saíram
  assert.equal(da0210.filter((l) => !daqui.includes(l)).length, 3);
});

test("rodar de novo não muda nada: nem os envios, nem as tabelas, nem quem chama cada função", async () => {
  const p = await vistoriar({ Cones: VENCEU, [CINTO]: PRECISA });
  const envio = await envia([{ pendencia_id: p.Cones, quantidade: 3 }]);
  await volta(envio.id, [{ id: envio.itens[0].id, fora: 3, boas: 1 }]);
  await anexa(envio.id);
  await cancela((await envia([{ pendencia_id: p[CINTO] }])).id);
  const tudo = async () => ({
    lista: await lista(),
    celular: await noCelular(),
    irregular: await abertas(),
    travas: await todos(
      db,
      `select conrelid::regclass::text as tabela, conname as nome, pg_get_constraintdef(oid) as regra from pg_constraint
        where conrelid::regclass::text like 'cam\\_manutencao%'
       union all
       select tgrelid::regclass::text, tgname, pg_get_triggerdef(oid) from pg_trigger
        where tgrelid::regclass::text like 'cam\\_manutencao%' and not tgisinternal
       union all
       select tablename, indexname, indexdef from pg_indexes where tablename like 'cam\\_manutencao%' order by 1, 2, 3`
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
  assert.deepEqual(antes.celular, { Cones: ["manutencao", 2], [CINTO]: ["manutencao", null] });
  await reaplicar(db);
  await reaplicar(db);
  assert.deepEqual(await tudo(), antes);
});
