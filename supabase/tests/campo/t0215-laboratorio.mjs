// 0215, mandar ao laboratório pela lista de vencimentos: a linha do envio é uma peça do cadastro do Ferramental, que não
// passou por vistoria nenhuma. Ela só está em um envio de cada vez, e o laudo novo, escrito depois que ela volta
// aprovada, muda o cadastro.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import {
  aplicar,
  cenario,
  dia,
  ENVIO,
  enviar,
  ferramentas,
  LABORATORIO,
  novoBanco,
  novoId,
  reaplicar,
  recusa,
  rpc,
  todos,
  um,
  vistoria,
} from "./banco.mjs";

const db = await novoBanco();
let c;
let f;
let lab;
beforeEach(async () => {
  c = await cenario(db);
  f = await ferramentas(db, c);
  lab = novoId();
  await db.query(
    "insert into public.fornecedor (id, empresa_id, nome_razao) values ($1, $2, 'Laboratório Exemplo')",
    [lab, c.e1]
  );
});
after(() => db.close());

const LUVA = "Luva isolante classe 2";
const VARA = "Bastão de manobra com 6 elementos";
const CINTO = "Cinto paraquedista";
const br = (data) => data.split("-").reverse().join("/");

/** Uma peça do cadastro do Ferramental, com o laudo vencido ontem. */
async function peca(dados = {}, empresa = c.e1) {
  const linha = {
    id: novoId(),
    empresa_id: empresa,
    codigo: `F-${Math.random()}`,
    descricao: LUVA,
    status: "Disponível",
    numero_serie: "S-100",
    numero_laudo: "90180",
    data_vencimento_laudo: dia(-1),
    ...dados,
  };
  await db.query(
    `insert into public.ferramenta (${Object.keys(linha)})
     values (${Object.keys(linha).map((_, i) => `$${i + 1}`)})`,
    Object.values(linha)
  );
  return linha.id;
}
const noCadastro = (id) =>
  um(
    db,
    "select numero_laudo as numero, data_vencimento_laudo::text as vence from public.ferramenta where id = $1",
    [id]
  );

const envia = (itens, extra = {}, sessao = c.sst) =>
  rpc(db, sessao, "cam_manutencao_enviar", [
    c.e1,
    { id: novoId(), tipo: "laboratorio", fornecedor_id: lab, itens, ...extra },
  ]);
const daLista = (...ids) => ids.map((cadastro_id) => ({ cadastro_id }));
const volta = (envio, como) =>
  rpc(db, c.sst, "cam_manutencao_voltou", [
    envio.id,
    { itens: envio.itens.map((i) => ({ id: i.id, fora: i.fora, ...como })) },
  ]);
const aprovada = (envio) => volta(envio, { boas: 1 });
const cancela = (envio) => rpc(db, c.sst, "cam_manutencao_cancelar", [envio.id, "Foi engano"]);
const laudos = (envio, linhas, sessao = c.sst) =>
  rpc(db, sessao, "cam_manutencao_laudos", [envio.id, linhas]);
const NOVO = { numero: "77001", vence: dia(180) };
const quantosEnvios = async () =>
  (
    await um(db, "select count(*)::int as n from public.cam_manutencao where empresa_id = $1", [
      c.e1,
    ])
  ).n;

/** A frase inteira, como a tela mostra. */
const diz = (promessa, frase) =>
  recusa(promessa, new RegExp(`^${frase.replace(/[.?()]/g, "\\$&")}$`));

// ─── Vai ────────────────────────────────────────────────────────────────────
test("vai com o que o cadastro diz, e não com o que a tela mandou", async () => {
  const noCaminhao = await peca({
    localizacao: "BBB-2B22",
    funcionario_id: c.ana,
    funcionario_nome: "Ana da Turma",
  });
  const comAlguem = await peca({
    descricao: VARA,
    numero_serie: " ",
    funcionario_id: c.ana,
    funcionario_nome: "Ana da Turma",
  });
  const noEstoque = await peca({
    numero_serie: null,
    numero_laudo: null,
    data_vencimento_laudo: null,
    laudo_obrigatorio: true,
  });
  const envio = await envia([
    {
      cadastro_id: noCaminhao,
      nome: "Outro nome",
      serie: "Outra",
      vence: "01/01/2001",
      motivo: "Outro",
      quantidade: 1,
    },
    ...daLista(comAlguem, noEstoque),
  ]);
  const vai = envio.itens.map((i) => [
    i.cadastro_id,
    i.nome,
    i.caminhao,
    i.com,
    i.serie,
    i.vence,
    i.motivo,
  ]);
  const ontem = br(dia(-1));
  assert.deepEqual(vai, [
    [noCaminhao, LUVA, "Caminhão 2", null, "S-100", ontem, "Laudo 90180"],
    // sem número de série, vale o do laudo
    [comAlguem, VARA, null, "Ana da Turma", "Laudo 90180", ontem, "Laudo 90180"],
    [noEstoque, LUVA, null, null, null, null, null],
  ]);
  assert.deepEqual(
    envio.itens.map((i) => [
      i.situacao,
      i.fora,
      i.quantidade,
      i.pendencia_id,
      i.laudo_numero,
      i.laudo_vence,
    ]),
    Array(3).fill(["fora", 1, 1, null, null, null])
  );
  assert.equal(envio.aberto, true);
  // sair não muda o cadastro
  assert.deepEqual(await noCadastro(noCaminhao), { numero: "90180", vence: dia(-1) });
});

test("o lugar: a placa escrita de qualquer jeito, e a que não é de caminhão do cadastro", async () => {
  await db.query("update public.caminhao set deleted_at = now() where id = $1", [c.c2]);
  const lugares = [
    "AAA1A11",
    "caminhão aaa 1a11",
    "AAA-1A11 (munck)",
    "BBB2B22",
    "ccc-3c33",
    "Almoxarifado",
    " ",
  ];
  const ids = [];
  for (const localizacao of lugares) ids.push(await peca({ localizacao }));
  const envio = await envia(daLista(...ids));
  assert.deepEqual(
    envio.itens.map((i) => i.caminhao),
    // o 2 foi apagado, e o CCC3C33 é da outra empresa: vão pela placa
    ["Caminhão 1", "Caminhão 1", "Caminhão 1", "BBB2B22", "CCC3C33", null, null]
  );
});

test("um envio leva junto a da vistoria, a da lista e a escrita à mão", async () => {
  const r = { [f[CINTO]]: { resposta: "quebrada", texto: "Venceu" } };
  await enviar(db, c.cel, vistoria(c.c1, r));
  const [pendencia] = (await rpc(db, c.ver, "cam_irregular", [c.e1])).ferramentas;
  const id = await peca();
  const envio = await envia([
    { pendencia_id: pendencia.id, quantidade: 2, serie: "S-9", vence: "02/02/2027" },
    ...daLista(id),
    { nome: "Vara de manobra", quantidade: 3 },
  ]);
  assert.deepEqual(
    envio.itens.map((i) => [i.nome, i.quantidade, i.serie, i.vence, i.cadastro_id]),
    [
      [CINTO, 2, "S-9", "02/02/2027", null],
      [LUVA, 1, "S-100", br(dia(-1)), id],
      ["Vara de manobra", 3, null, null, null],
    ]
  );
  // a da vistoria continua com o jeito da 0211: enquanto está fora, é manutenção
  const [depois] = (await rpc(db, c.ver, "cam_irregular", [c.e1])).ferramentas;
  assert.equal(depois.tipo, "manutencao");
});

test("quantas: o cadastro é o teto, e zero no cadastro conta como uma", async () => {
  const kit = await peca({ quantidade_estoque: 3 });
  const zero = await peca({ quantidade_estoque: 0 });
  await diz(
    envia([{ cadastro_id: kit, quantidade: 4 }]),
    `${LUVA}: aqui são 3. Confira quantas vão.`
  );
  await diz(
    envia([{ cadastro_id: zero, quantidade: 2 }]),
    `${LUVA}: aqui é 1. Confira quantas vão.`
  );
  await diz(envia([{ cadastro_id: kit, quantidade: 0 }]), `Escreva quantas vão: ${LUVA}.`);
  const envio = await envia([
    { cadastro_id: kit, quantidade: 3 },
    { cadastro_id: zero, quantidade: 1 },
  ]);
  assert.deepEqual(
    envio.itens.map((i) => i.quantidade),
    [3, 1]
  );
});

// ─── Não vai ────────────────────────────────────────────────────────────────
test("a mesma peça só está em um envio de cada vez", async () => {
  const [a, b, outra] = [await peca(), await peca(), await peca({ descricao: VARA })];
  const primeiro = await envia(daLista(a, b));
  // o nome repetido é dito uma vez só
  await diz(envia(daLista(outra, b, a)), `${LUVA} já está no envio 1. Atualize a tela e confira.`);
  await envia(daLista(outra));
  await diz(
    envia(daLista(a, outra)),
    `${LUVA} já está no envio 1. ${VARA} já está no envio 2. Atualize a tela e confira.`
  );
  assert.equal(await quantosEnvios(), 2);
  await cancela(primeiro);
  const segundo = await envia(daLista(a, b));
  await volta(segundo, { sem_conserto: 1, texto: "Furada" });
  const terceiro = await envia(daLista(a));
  await aprovada(terceiro);
  assert.equal((await envia(daLista(a))).numero, 5);
});

test("recusa a que saiu do cadastro, a de outra empresa, a repetida e o destino errado", async () => {
  const some = `Uma ferramenta não está mais no cadastro. Atualize a tela.`;
  for (const dados of [{ deleted_at: new Date() }, { ativo: false }, { status: "Sucata" }])
    await diz(envia(daLista(await peca(dados))), some);
  await diz(envia(daLista(await peca({}, c.e2))), some);
  await diz(envia(daLista(novoId())), some);
  await diz(
    envia([{ cadastro_id: "x", nome: "Luva 7" }]),
    "Luva 7 não está mais no cadastro. Atualize a tela."
  );
  const id = await peca({ ativo: null, status: null }); // a marca de ativa vazia não tira do cadastro
  await diz(envia(daLista(id, id)), `${LUVA} está duas vezes na lista.`);
  const so = "Pela lista de vencimentos, só para o laboratório.";
  await diz(envia(daLista(id), { tipo: "conserto" }), so);
  await diz(envia(daLista(id), { tipo: "oficina", caminhao_id: c.c1 }), so);
  assert.equal(await quantosEnvios(), 0);
  assert.equal((await envia(daLista(id))).numero, 1);
});

test("o mesmo pedido de novo devolve o envio, e não manda outra vez", async () => {
  const pedido = { id: novoId() };
  const itens = daLista(await peca());
  const um1 = await envia(itens, pedido);
  assert.deepEqual(await envia(itens, pedido), um1);
  assert.equal(await quantosEnvios(), 1);
});

// ─── O laudo novo ───────────────────────────────────────────────────────────
test("o laudo novo fica no envio e muda só a peça dele no cadastro", async () => {
  const [a, b, vizinha] = [await peca(), await peca(), await peca()];
  const envio = await aprovada(await envia(daLista(a, b)));
  const [la, lb] = envio.itens;
  const depois = await laudos(envio, [{ id: la.id, ...NOVO, numero: "  77001 " }]);
  assert.deepEqual(
    depois.itens.map((i) => [i.laudo_numero, i.laudo_vence, i.serie, i.vence]),
    [
      ["77001", NOVO.vence, "S-100", br(dia(-1))],
      [null, null, "S-100", br(dia(-1))],
    ]
  );
  assert.deepEqual(await noCadastro(a), NOVO);
  for (const id of [b, vizinha])
    assert.deepEqual(await noCadastro(id), { numero: "90180", vence: dia(-1) });
  const quem = await um(
    db,
    "select laudo_por, laudo_em is not null as tem from public.cam_manutencao_item where id = $1",
    [la.id]
  );
  assert.deepEqual(quem, { laudo_por: "Rita da Segurança", tem: true });
  // sem número, o antigo não fica com a data nova
  await laudos(envio, [{ id: lb.id, vence: dia(90) }]);
  assert.deepEqual(await noCadastro(b), { numero: null, vence: dia(90) });
  // escrever de novo corrige
  await laudos(envio, [{ id: la.id, numero: "77002", vence: dia(200) }]);
  assert.deepEqual(await noCadastro(a), { numero: "77002", vence: dia(200) });
});

test("só a que voltou aprovada, com um vencimento que serve", async () => {
  const id = await peca();
  const envio = await envia([...daLista(id), { nome: "Escrita à mão" }]);
  const [linha, escrita] = envio.itens;
  await diz(
    laudos(envio, [{ id: linha.id, ...NOVO }]),
    `${LUVA} ainda não voltou aprovada. Registre em Chegou.`
  );
  await aprovada(envio);
  const naoE = "Esta linha não é deste envio. Atualize a lista.";
  await diz(laudos(envio, [{ id: escrita.id, ...NOVO }]), naoE);
  await diz(laudos(envio, [{ id: novoId(), ...NOVO }]), naoE);
  for (const vence of [undefined, null, "", "amanhã"])
    await diz(
      laudos(envio, [{ id: linha.id, vence }]),
      `Escreva o vencimento do laudo novo: ${LUVA}.`
    );
  for (const vence of [dia(), dia(-1), "0027-01-05", dia(3700)])
    await diz(
      laudos(envio, [{ id: linha.id, vence }]),
      `Confira o vencimento do laudo novo: ${LUVA}.`
    );
  for (const nada of [[], null, {}])
    await diz(laudos(envio, nada), "Escreva pelo menos um laudo novo.");
  assert.deepEqual(await noCadastro(id), { numero: "90180", vence: dia(-1) });
  await laudos(envio, [{ id: linha.id, vence: dia(1) }]);
  assert.equal((await noCadastro(id)).vence, dia(1));
});

test("uma linha errada não grava as outras", async () => {
  const [a, b] = [await peca(), await peca()];
  const envio = await aprovada(await envia(daLista(a, b)));
  const linhas = [
    { id: envio.itens[0].id, ...NOVO },
    { id: envio.itens[1].id, vence: dia(-5) },
  ];
  await recusa(laudos(envio, linhas), /Confira o vencimento/);
  assert.deepEqual(await noCadastro(a), { numero: "90180", vence: dia(-1) });
});

test("a reprovada não ganha laudo, e a que foi de novo só ganha no envio mais novo", async () => {
  const id = await peca();
  const reprovada = await volta(await envia(daLista(id)), { sem_conserto: 1 });
  await recusa(
    laudos(reprovada, [{ id: reprovada.itens[0].id, ...NOVO }]),
    /ainda não voltou aprovada/
  );
  const boa = await aprovada(await envia(daLista(id)));
  await laudos(boa, [{ id: boa.itens[0].id, ...NOVO }]);
  const cancelado = await envia(daLista(id));
  await cancela(cancelado);
  await laudos(boa, [{ id: boa.itens[0].id, ...NOVO, numero: "77003" }]); // o cancelado não conta
  const outra = await envia(daLista(id));
  await diz(
    laudos(boa, [{ id: boa.itens[0].id, ...NOVO }]),
    `${LUVA} já foi de novo, no envio ${outra.numero}. Escreva o laudo lá.`
  );
  assert.equal((await noCadastro(id)).numero, "77003");
});

// ─── Quem pode ──────────────────────────────────────────────────────────────
test("quem só vê não escreve o laudo; a outra empresa e quem não entrou não alcançam", async () => {
  const id = await peca();
  const envio = await aprovada(await envia(daLista(id)));
  const linhas = [{ id: envio.itens[0].id, ...NOVO }];
  for (const sessao of [c.ver, c.nada, c.admin2]) await recusa(laudos(envio, linhas, sessao), /./);
  assert.deepEqual(await noCadastro(id), { numero: "90180", vence: dia(-1) });
  const anonimo = await um(
    db,
    `select has_function_privilege('anon', 'public.cam_manutencao_laudos(uuid,jsonb)', 'execute') as laudos,
            has_function_privilege('authenticated', 'public._cam_lugar_da_peca(uuid,text)', 'execute') as lugar`
  );
  assert.deepEqual(anonimo, { laudos: false, lugar: false });
  // quem só vê, vê o laudo novo na lista
  await laudos(envio, linhas);
  const { envios } = await rpc(db, c.ver, "cam_manutencoes", [c.e1]);
  assert.deepEqual(
    [envios[0].itens[0].laudo_numero, envios[0].itens[0].laudo_vence],
    [NOVO.numero, NOVO.vence]
  );
});

test("a peça apagada de vez deixa a linha com o nome e o número", async () => {
  const id = await peca({ funcionario_id: c.ana, funcionario_nome: "Ana da Turma" });
  const envio = await envia(daLista(id));
  await db.query("delete from public.ferramenta where id = $1", [id]);
  const [linha] = (await rpc(db, c.ver, "cam_manutencoes", [c.e1])).envios[0].itens;
  assert.deepEqual(
    [linha.nome, linha.serie, linha.cadastro_id, linha.com],
    [LUVA, "S-100", null, null]
  );
  // ela volta como qualquer outra; só não há mais cadastro para mudar
  assert.equal((await aprovada(envio)).itens[0].situacao, "voltou");
});

test("aplicar de novo não muda nada, e a 0211 seguida dela também não", async () => {
  const id = await peca();
  const envio = await aprovada(await envia(daLista(id)));
  await laudos(envio, [{ id: envio.itens[0].id, ...NOVO }]);
  const lista = () => rpc(db, c.ver, "cam_manutencoes", [c.e1]);
  const antes = await lista();
  await aplicar(db, LABORATORIO);
  await reaplicar(db, [ENVIO, LABORATORIO]);
  assert.deepEqual(await lista(), antes);
  await diz(envia(daLista(novoId())), "Uma ferramenta não está mais no cadastro. Atualize a tela.");
  const travas = await todos(
    db,
    "select conname from pg_constraint where conrelid = 'public.cam_manutencao_item'::regclass and conname like '%_um_chk'"
  );
  assert.equal(travas.length, 1);
});
