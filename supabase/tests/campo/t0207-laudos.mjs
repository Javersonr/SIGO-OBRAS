// 0207, a vistoria dos laudos: uma ferramenta por registro, no caminhão ou no estoque, o tacógrafo do caminhão, e a
// etiqueta lida no escritório. Os ajustes da 0208 (as contas das lidas e das vencidas, a unidade que não existe, a
// ferramenta refeita, o pedido sem login, quem anotou sem nome e duas pessoas na mesma): t0208-laudos-ajustes.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import {
  aUnidade,
  agora,
  cenario,
  enviar,
  ferramentas,
  liberar,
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
  f = await ferramentas(db, c, [
    { nome: "Detector de tensão", caminhao: true, laudo: true, quantidade: 1, ordem: 1 },
    { nome: "Luva isolante", eletricista: true, laudo: true, ordem: 2 },
    { nome: "Bastão de resgate", laudo: true, ordem: 3 },
  ]);
});
after(() => db.close());

/** Uma ferramenta vista. `unidades`: "boa" | "ruim" | { resposta, texto, etiqueta: false } */
function laudo(vistoria_id, lugar, chave, unidades, extra = {}) {
  const lista = unidades.map((u) => (typeof u === "string" ? { resposta: u } : u));
  return {
    id: novoId(),
    tipo: "laudo",
    dados: {
      vistoria_id,
      caminhao_id: lugar,
      chave,
      nome: "Detector de tensão",
      quantas: lista.length,
      terminou: false,
      inicio: agora(12),
      fim: agora(10),
      unidades: lista.map(({ resposta, texto }, i) => ({ n: i + 1, resposta, texto })),
      arquivos: lista.flatMap((u, i) => [
        { id: novoId(), ponto: chave, n: i + 1, sha256: sha(novoId()), tirada_em: agora(10) },
        u.etiqueta === false
          ? { id: novoId(), ponto: `laudo:${chave}`, n: i + 1, motivo: "Não tem etiqueta" }
          : {
              id: novoId(),
              ponto: `laudo:${chave}`,
              n: i + 1,
              sha256: sha(novoId()),
              tirada_em: agora(10),
            },
      ]),
      ...extra,
    },
  };
}
const laudos = (quem = c.ver) => rpc(db, quem, "cam_laudos", [c.e1]);
const ver = (id, quem = c.ver) => rpc(db, quem, "cam_laudo_ver", [id]);

test("cadastro: a marca do laudo entra, muda e volta na lista", async () => {
  const lista = await rpc(db, c.ver, "cam_ferramentas", [c.e1]);
  const marcadas = () => lista.itens.filter((i) => i.laudo).map((i) => i.nome);
  assert.deepEqual(marcadas(), ["Detector de tensão", "Luva isolante", "Bastão de resgate"]);
  const outra = await rpc(db, c.sst, "cam_ferramentas_salvar", [
    c.e1,
    [
      { id: f.Cones, laudo: true },
      { id: f["Luva isolante"], nome: "Luva de 17 kV" }, // sem a chave, a marca não muda
      { id: f["Detector de tensão"], laudo: false },
    ],
  ]);
  assert.deepEqual(
    outra.itens
      .filter((i) => i.laudo)
      .map((i) => i.nome)
      .sort(),
    ["Bastão de resgate", "Cones", "Luva de 17 kV"]
  );
});

test("o celular baixa a marca, também da que não é de caminhão nem de eletricista", async () => {
  const base = await srv(db, "cam_baixar", [c.cel]);
  const de = (nome) => base.ferramentas.itens.find((i) => i.nome === nome);
  assert.equal(de("Cones").laudo, false);
  assert.equal(de("Detector de tensão").laudo, true);
  assert.deepEqual(
    [
      de("Bastão de resgate").caminhao,
      de("Bastão de resgate").eletricista,
      de("Bastão de resgate").laudo,
    ],
    [false, false, true]
  );
  assert.deepEqual(base.laudos, { feitos: {} });
  // tirou a marca: volta a sumir do celular
  await rpc(db, c.sst, "cam_ferramentas_salvar", [
    c.e1,
    [{ id: f["Bastão de resgate"], laudo: false }],
  ]);
  const depois = await srv(db, "cam_baixar", [c.cel]);
  assert.equal(
    depois.ferramentas.itens.some((i) => i.nome === "Bastão de resgate"),
    false
  );
});

test("caminhão: três do mesmo, cada um com a sua foto e a sua etiqueta", async () => {
  const v = novoId();
  const id = f["Detector de tensão"];
  const r = laudo(v, c.c1, id, [
    "boa",
    { resposta: "ruim", texto: "Quebrou" },
    { resposta: "boa", etiqueta: false },
  ]);
  const saida = await enviar(db, c.cel, r);
  assert.deepEqual(saida.registros, [{ id: r.id, ok: true }]);
  assert.equal(saida.caminhoes.length, 1);
  assert.equal(saida.caminhoes[0].id, c.c1);

  const { feitas } = await laudos();
  assert.equal(feitas.length, 1);
  const { inicio, fim, ...resumo } = feitas[0];
  assert.ok(inicio < fim);
  assert.deepEqual(resumo, {
    id: v,
    lugar: c.c1,
    nome: "Caminhão 1",
    placa: "AAA1A11",
    por: "João Motorista",
    cpf_confere: null,
    celular_de: null,
    terminou: false,
    ferramentas: 1,
    nao_tem: 0,
    pecas: 3,
    ruins: 1,
    sem_etiqueta: 1,
    lidas: 0,
    // as três contas do que o escritório leu, da 0208
    vencidas: 0,
    perto: 0,
    sem_data: 0,
  });

  const inteira = await ver(v);
  assert.equal(inteira.posso_editar, false);
  const [item] = inteira.itens;
  assert.deepEqual(
    item.unidades.map((u) => [u.n, u.resposta, u.texto, u.tem_etiqueta, u.lida]),
    [
      [1, "boa", null, true, false],
      [2, "ruim", "Quebrou", true, false],
      [3, "boa", null, false, false],
    ]
  );
  assert.equal(item.arquivos.length, 6);
  assert.equal(item.arquivos.filter((a) => a.ponto === `laudo:${id}` && !a.motivo).length, 2);
});

test("estoque: não é de caminhão nenhum e o envio volta sem caminhão", async () => {
  const v = novoId();
  const r1 = laudo(v, "estoque", f["Bastão de resgate"], ["boa"], { nome: "Bastão de resgate" });
  const r2 = laudo(v, "estoque", f["Luva isolante"], [], { nome: "Luva isolante", terminou: true });
  const saida = await enviar(db, c.cel, [r1, r2]);
  assert.deepEqual(
    saida.registros.map((x) => [x.ok, x.separado]),
    [
      [true, undefined],
      [true, undefined],
    ]
  );
  assert.deepEqual(saida.caminhoes, []); // um nulo aqui travaria a fila do celular

  const [feita] = (await laudos()).feitas;
  assert.deepEqual(
    [
      feita.lugar,
      feita.nome,
      feita.placa,
      feita.terminou,
      feita.ferramentas,
      feita.nao_tem,
      feita.pecas,
    ],
    ["estoque", "Estoque", null, true, 2, 1, 1]
  );
  const base = await srv(db, "cam_baixar", [c.cel]);
  assert.deepEqual(Object.keys(base.laudos.feitos), ["estoque"]);
  assert.equal(base.laudos.feitos.estoque.por, "João Motorista");

  // no mesmo pedido, estoque e caminhão: volta só o caminhão
  const juntos = await enviar(db, c.cel, [
    laudo(novoId(), "estoque", f["Bastão de resgate"], ["boa"]),
    laudo(novoId(), c.c2, f["Detector de tensão"], ["boa"]),
    laudo(novoId(), "estoque", f["Bastão de resgate"], ["boa"]),
  ]);
  assert.deepEqual(
    juntos.caminhoes.map((x) => x.id),
    [c.c2]
  );
});

test("tacógrafo: um por caminhão, e no estoque não existe", async () => {
  const v = novoId();
  const r = laudo(v, c.c1, "tacografo", ["boa"], { nome: "Tacógrafo", terminou: true });
  const { registros } = await enviar(db, c.cel, [
    r,
    laudo(novoId(), "estoque", "tacografo", ["boa"]),
    laudo(novoId(), c.c1, "extintor", ["boa"]),
  ]);
  assert.deepEqual(
    registros.map((x) => x.separado ?? null),
    [null, "nao_entendido", "nao_entendido"]
  );
  const { itens } = await ver(v);
  assert.deepEqual(
    itens.map((i) => [i.chave, i.nome, i.foto_ref, i.unidades.length, i.unidades[0].tem_etiqueta]),
    [["tacografo", "Tacógrafo", null, 1, true]]
  );
  const lida = aUnidade(
    await rpc(db, c.sst, "cam_laudo_anotar", [r.id, 1, "123", "2027-05-10"]),
    r.id,
    1
  );
  assert.equal(lida.vence_em, "2027-05-10");
  // com ferramentas na mesma vistoria, ele fica no fim da lista
  await enviar(db, c.cel, laudo(v, c.c1, f["Luva isolante"], ["boa"], { nome: "Luva isolante" }));
  assert.deepEqual(
    (await ver(v)).itens.map((i) => i.nome),
    ["Luva isolante", "Tacógrafo"]
  );
});

test("refeita na mesma vistoria: vale a última; o mesmo registro outra vez não repete", async () => {
  const v = novoId();
  const id = f["Detector de tensão"];
  const primeiro = laudo(v, c.c1, id, ["boa", "boa"]);
  await enviar(db, c.cel, primeiro);
  await enviar(db, c.cel, laudo(v, c.c1, id, ["ruim"], { terminou: true }));
  const repetido = await enviar(db, c.cel, primeiro);
  assert.equal(repetido.registros[0].repetido, true);
  const [feita] = (await laudos()).feitas;
  assert.deepEqual([feita.ferramentas, feita.pecas, feita.ruins, feita.terminou], [1, 1, 1, true]);
  assert.equal((await ver(v)).itens.length, 1);
  const base = await srv(db, "cam_baixar", [c.cel]);
  assert.deepEqual(Object.keys(base.laudos.feitos), [c.c1]);
});

test("não mexe na vistoria do dia nem nas pendências", async () => {
  await enviar(
    db,
    c.cel,
    vistoria(c.c1, { [f["Detector de tensão"]]: { resposta: "quebrada", texto: "Quebrou" } })
  );
  const antes = await rpc(db, c.ver, "cam_irregular", [c.e1]);
  assert.equal(antes.ferramentas.length, 1);
  await enviar(
    db,
    c.cel,
    laudo(novoId(), c.c1, f["Detector de tensão"], ["boa"], { terminou: true })
  );
  const depois = await rpc(db, c.ver, "cam_irregular", [c.e1]);
  assert.deepEqual(
    depois.ferramentas.map((x) => [x.ferramenta, x.tipo]),
    [["Detector de tensão", "quebrada"]]
  );
  const { caminhoes } = await rpc(db, c.ver, "cam_painel", [c.e1, null]);
  assert.equal(JSON.stringify(caminhoes).includes("laudo:"), false);
  const outro = laudo(novoId(), c.c2, f["Detector de tensão"], ["boa"], { terminou: true });
  const { caminhoes: json } = await enviar(db, c.cel, outro);
  assert.equal(json[0].hoje.ferramentas, null); // o caminhão 2 continua sem a vistoria de hoje
});

test("o que não se entende fica separado, e o resto entra", async () => {
  const id = f["Detector de tensão"];
  const ruins = [
    laudo(novoId(), c.c1, novoId(), ["boa"]), // ferramenta que não existe
    laudo(null, c.c1, id, ["boa"]), // sem o número da vistoria
    laudo(novoId(), c.c9, id, ["boa"]), // caminhão da outra empresa
    laudo(novoId(), c.c1, id, ["talvez"]),
    laudo(novoId(), c.c1, id, ["boa"], { quantas: "muitas" }),
  ];
  const boa = laudo(novoId(), c.c1, id, ["boa"]);
  const { registros } = await enviar(db, c.cel, [...ruins, boa]);
  assert.deepEqual(
    registros.map((r) => r.separado ?? null),
    [...ruins.map(() => "nao_entendido"), null]
  );
  assert.equal((await laudos()).feitas.length, 1);
  // as fotos do que foi separado também ficaram
  const { n } = await um(
    db,
    "select count(*)::int as n from public.cam_arquivo where registro_id = $1",
    [ruins[3].id]
  );
  assert.equal(n, 2);
});

test("a etiqueta lida no escritório: vale a última, e só quem edita escreve", async () => {
  const v = novoId();
  const r = laudo(v, c.c1, f["Detector de tensão"], ["boa", "boa"]);
  await enviar(db, c.cel, r);
  const anotar = (n, numero, vence, quem = c.sst) =>
    rpc(db, quem, "cam_laudo_anotar", [r.id, n, numero, vence]);

  const lida = aUnidade(await anotar(1, "  TESTE-1 / 24 ", "2026-12-30"), r.id, 1);
  assert.deepEqual(
    [lida.n, lida.numero, lida.vence_em, lida.lida, lida.lida_por],
    [1, "TESTE-1 / 24", "2026-12-30", true, "Rita da Segurança"]
  );
  await anotar(1, "TESTE-2", "2027-01-02"); // corrigiu
  await anotar(2, null, null); // não dá para ler
  const { unidades } = (await ver(v)).itens[0];
  assert.deepEqual(
    unidades.map((u) => [u.numero, u.vence_em, u.lida]),
    [
      ["TESTE-2", "2027-01-02", true],
      [null, null, true],
    ]
  );
  assert.equal((await laudos()).feitas[0].lidas, 2);

  await recusa(anotar(1, "x", null, c.ver), /./);
  await recusa(anotar(1, "x", null, c.admin2), /./);
  await recusa(anotar(9, "x", null), /./); // essa unidade não existe
  await recusa(anotar(1, "x", "0026-12-30"), /Confira o vencimento/);
});

test("de fora: outra empresa e quem não tem acesso não veem; ninguém apaga", async () => {
  const v = novoId();
  await enviar(db, c.cel, laudo(v, c.c1, f["Detector de tensão"], ["boa"]));
  await recusa(laudos(c.nada), /./);
  await recusa(ver(v, c.nada), /./);
  await recusa(ver(v, c.admin2), /./);
  await recusa(ver(novoId()), /./);
  await recusa(rpc(db, c.admin2, "cam_laudos", [c.e1]), /./);
  assert.deepEqual((await rpc(db, c.admin2, "cam_laudos", [c.e2])).feitas, []);
  for (const t of ["cam_laudo_item", "cam_laudo_unidade"])
    await assert.rejects(db.query(`delete from public.${t}`));
});

test("o número da vistoria nasce no celular: repetido por outra empresa, cada uma vê só a sua", async () => {
  await db.query(
    `insert into public.cam_config (empresa_id, ativo) values ($1, true)
     on conflict (empresa_id) do update set ativo = true`,
    [c.e2]
  );
  const cel2 = await liberar(db, c.deFora);
  const delas = novoId();
  await db.query(
    `insert into public.cam_ferramenta (id, empresa_id, nome, laudo) values ($1, $2, 'Bastão da Dois', true)`,
    [delas, c.e2]
  );
  const v = novoId();
  const meu = laudo(v, c.c1, f["Detector de tensão"], ["boa", "ruim"]);
  await enviar(db, c.cel, [
    meu,
    laudo(v, c.c1, "tacografo", ["boa"], { nome: "Tacógrafo", terminou: true }),
  ]);
  const antes = await ver(v);
  const lista = await laudos();

  const { registros } = await enviar(db, cel2, [
    laudo(v, "estoque", delas, ["ruim", "ruim", "ruim"], { nome: "Bastão da Dois" }),
    laudo(v, c.c9, "tacografo", ["ruim"], { nome: "Tacógrafo" }),
  ]);
  assert.deepEqual(
    registros.map((x) => x.ok),
    [true, true]
  );
  // a empresa 1 continua abrindo a dela, igual ao que era
  assert.deepEqual(await ver(v), antes);
  assert.deepEqual(await laudos(), lista);
  // e a empresa 2 vê só o que ela mandou
  const outra = await ver(v, c.admin2);
  assert.deepEqual(outra.itens.map((i) => [i.nome, i.unidades.length]).sort(), [
    ["Bastão da Dois", 3],
    ["Tacógrafo", 1],
  ]);
  assert.equal(JSON.stringify(outra).includes(meu.id), false);
  const [feita] = (await rpc(db, c.admin2, "cam_laudos", [c.e2])).feitas;
  assert.deepEqual([feita.ferramentas, feita.pecas, feita.ruins, feita.terminou], [2, 4, 4, false]);
  // anotar a etiqueta devolve a vistoria da empresa de quem anota
  const depois = await rpc(db, c.sst, "cam_laudo_anotar", [meu.id, 2, "77", "2027-03-01"]);
  assert.deepEqual(depois, { ...(await ver(v, c.sst)), gravou: true });
  const lida = aUnidade(depois, meu.id, 2);
  assert.deepEqual([lida.n, lida.resposta, lida.numero], [2, "ruim", "77"]);
  await recusa(rpc(db, c.admin2, "cam_laudo_anotar", [meu.id, 1, "x", null]), /./);
});

test("fecho: a lista encolheu no celular e o TERMINAR manda só o aviso de que terminou", async () => {
  const v = novoId();
  const bastao = { nome: "Bastão de resgate" };
  await enviar(db, c.cel, laudo(v, "estoque", f["Bastão de resgate"], ["boa"], bastao));
  assert.equal((await laudos()).feitas[0].terminou, false);
  assert.deepEqual((await srv(db, "cam_baixar", [c.cel])).laudos, { feitos: {} });
  const fecho = (vistoria_id, lugar) => ({
    id: novoId(),
    tipo: "laudo",
    dados: {
      vistoria_id,
      caminhao_id: lugar,
      chave: "fecho",
      nome: "Fecho",
      quantas: 0,
      terminou: true,
      inicio: agora(12),
      fim: agora(5),
      unidades: [],
      arquivos: [],
    },
  });
  const r = fecho(v, "estoque");
  assert.deepEqual((await enviar(db, c.cel, r)).registros, [{ id: r.id, ok: true }]);

  // a vistoria terminou, e o fecho não conta como ferramenta nem aparece na lista dela
  const [feita] = (await laudos()).feitas;
  assert.deepEqual(
    [feita.terminou, feita.ferramentas, feita.nao_tem, feita.pecas],
    [true, 1, 0, 1]
  );
  assert.deepEqual(
    (await ver(v)).itens.map((i) => i.nome),
    ["Bastão de resgate"]
  );
  const base = await srv(db, "cam_baixar", [c.cel]);
  assert.deepEqual(Object.keys(base.laudos.feitos), ["estoque"]);

  // no caminhão também; sozinho, sem ferramenta vista, não vira linha na lista do escritório
  const sozinho = fecho(novoId(), c.c1);
  assert.equal((await enviar(db, c.cel, sozinho)).registros[0].ok, true);
  const depois = (await laudos()).feitas;
  assert.equal(depois.length, 1);
  assert.equal(depois.includes(null), false);
});

test("feito por outra pessoa no celular do João; aplicar a migração outra vez não muda nada", async () => {
  const v = novoId();
  await enviar(
    db,
    c.cel,
    laudo(v, c.c1, f["Detector de tensão"], ["boa"], {
      feito_por: { id: c.pedro, nome: "Pedro Operador", cpf: c.cpf.pedro },
    })
  );
  const [feita] = (await laudos()).feitas;
  assert.deepEqual(
    [feita.por, feita.celular_de, feita.cpf_confere],
    ["Pedro Operador", "João Motorista", true]
  );
  const antes = await todos(db, "select * from public.cam_laudo_item order by ordem");
  await reaplicar(db);
  assert.deepEqual(await todos(db, "select * from public.cam_laudo_item order by ordem"), antes);
  const cel2 = await liberar(db, c.pedro);
  await enviar(db, cel2, laudo(v, c.c1, f["Luva isolante"], ["boa"]));
  assert.equal((await ver(v)).itens.length, 2);
});
