// 0196, as ferramentas: o cadastro (de quem é cada uma, foto, quantidade), a vistoria do dia e o que falta ou quebrou.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import {
  agora,
  cenario,
  checklist,
  cpf,
  enviar,
  ferramentas,
  fila,
  haDias,
  liberar,
  limparFila,
  novoBanco,
  novoId,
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

const salvar = (itens, quem = c.sst) => rpc(db, quem, "cam_ferramentas_salvar", [c.e1, itens]);
const irregular = () => rpc(db, c.ver, "cam_irregular", [c.e1]);
const ruins = async () =>
  (await irregular()).ferramentas.map((x) => [x.ferramenta, x.tipo, x.faltam, x.quem]);
const doPainel = async (dia = null) =>
  (await rpc(db, c.ver, "cam_painel", [c.e1, dia])).caminhoes.map((x) => x.ferramentas);
const eletricistas = (...ids) =>
  rpc(db, c.sst, "cam_salvar_pessoas", [
    c.c1,
    [
      { funcionario_id: c.joao, papeis: ["dirige"] },
      ...ids.map((id) => ({ funcionario_id: id, papeis: ["eletricista", "turma"] })),
    ],
  ]);
const dia = (atras) => haDias(atras).slice(0, 10);

test("cadastro: as duas marcas, a quantidade e a exceção de cada caminhão", async () => {
  const lista = await rpc(db, c.ver, "cam_ferramentas", [c.e1]);
  assert.equal(lista.posso_editar, false);
  assert.equal(lista.foto, "todas");
  assert.deepEqual(
    lista.itens.map((i) => [i.nome, i.caminhao, i.eletricista, i.quantidade]),
    [
      ["Alicate universal", false, true, 1],
      ["Cinto paraquedista", true, true, 2],
      ["Cones", true, false, 20],
      ["Escada de extensão", true, false, 2],
    ]
  );
  assert.deepEqual(lista.itens[3].por_caminhao, { [c.c2]: 0 });
  // com id, muda só o que veio
  const depois = await salvar([
    { id: f.Cones, eletricista: true, por_caminhao: { [c.c1]: 12, [c.c9]: 5 } },
  ]);
  const cones = depois.itens.find((i) => i.id === f.Cones);
  assert.deepEqual([cones.nome, cones.caminhao, cones.eletricista], ["Cones", true, true]);
  assert.equal(cones.foto_ref, `inspecoes/${c.e1}/cones.jpg`);
  assert.deepEqual(cones.por_caminhao, { [c.c1]: 12 }); // o caminhão da outra empresa não entra
  const semFoto = await salvar([{ id: f.Cones, foto_ref: null }]);
  assert.equal(semFoto.itens.find((i) => i.id === f.Cones).foto_ref, null);
});

test("cadastro: recusa nome repetido, foto de outra empresa e quem não pode", async () => {
  await recusa(salvar([{ nome: " cones " }]), /Já existe uma ferramenta com o nome cones/);
  await recusa(salvar([{ nome: "  " }]), /Escreva o nome/);
  await recusa(salvar([{ nome: "Pá", quantidade: 0 }]), /de 1 a 999/);
  await recusa(salvar([{ nome: "Pá", foto_ref: `inspecoes/${c.e2}/pa.jpg` }]), /Foto inválida/);
  await recusa(salvar([{ id: novoId(), nome: "Pá" }]), /não encontrada/);
  await recusa(salvar([{ nome: "Pá" }], c.ver), /permissão/);
  await recusa(rpc(db, c.nada, "cam_ferramentas", [c.e1]), /permissão/);
  await recusa(rpc(db, c.admin2, "cam_ferramentas", [c.e1]), /./);
  await recusa(
    rpc(db, c.admin2, "cam_ferramentas_salvar", [c.e2, [{ id: f.Cones }]]),
    /não encontrada/
  );
  await recusa(rpc(db, c.ver, "cam_ferramentas_regra", [c.e1, "dez"]), /permissão/);
  await recusa(rpc(db, c.sst, "cam_ferramentas_regra", [c.e1, "nenhuma"]), /Escolha/);
  // a que saiu da lista libera o nome
  await salvar([{ id: f.Cones, ativo: false }]);
  await salvar([{ nome: "Cones" }]);
  await recusa(salvar([{ id: f.Cones, ativo: true }]), /Já existe/);
});

test("as listas que o SIGO já tem: a do caminhão e o kit do eletricista, sem o que foi apagado", async () => {
  await db.query(
    `insert into caminhao_campo_obrigatorio (empresa_id, caminhao_id, nome_campo, quantidade_obrigatoria, ativo, deleted_at)
     values ($1,$2,'Cone de sinalização',20,true,null), ($1,$3,'Cone de sinalização',18,true,null),
            ($1,$2,'Velha',1,false,null), ($1,$2,'Apagada',1,true,now())`,
    [c.e1, c.c1, c.c2]
  );
  const kit = JSON.stringify([{ ferramenta: "ESPORA DT", quantidade: "2" }, { ferramenta: "" }]);
  await db.query(
    `insert into funcao (empresa_id, nome, modelo_ferramentas, modelo_epi) values
       ($1,'Instalador II', to_jsonb($2::text), '[{"item":"Talabarte","quantidade":1}]'),
       ($1,'Motorista', '[{"ferramenta":"Chave de roda","quantidade":1}]', '[]'),
       ($1,'Engenheiro Eletricista', '[{"ferramenta":"Trena","quantidade":1}]', '[]')`,
    [c.e1, kit]
  );
  assert.deepEqual(await rpc(db, c.sst, "cam_ferramentas_do_sigo", [c.e1]), {
    caminhoes: [{ nome: "Cone de sinalização", quantidade: 20 }],
    kits: [
      { nome: "ESPORA DT", quantidade: 2 },
      { nome: "Talabarte", quantidade: 1 },
    ],
  });
});

test("o celular baixa a lista, a versão de cada foto e as exceções; as fotos, só da empresa dele", async () => {
  await salvar([{ nome: "Sem dono" }]);
  const b = await srv(db, "cam_baixar", [c.cel]);
  assert.equal(b.ferramentas.foto, "todas");
  assert.deepEqual(
    b.ferramentas.itens.map((i) => i.nome),
    ["Alicate universal", "Cinto paraquedista", "Cones", "Escada de extensão"]
  );
  const versao = b.ferramentas.itens.find((i) => i.nome === "Cones").foto;
  assert.match(versao, /^[0-9a-f]{12}$/);
  assert.ok(!JSON.stringify(b.ferramentas).includes("inspecoes/"));
  assert.deepEqual(b.caminhoes[1].ferramentas_dif, { [f["Escada de extensão"]]: 0 });
  await salvar([{ id: f.Cones, foto_ref: `inspecoes/${c.e1}/nova.jpg` }]);
  const outra = (await srv(db, "cam_baixar", [c.cel])).ferramentas.itens;
  assert.notEqual(outra.find((i) => i.nome === "Cones").foto, versao);

  const fotos = await srv(db, "cam_ferramenta_fotos", [c.cel, Object.values(f)]);
  assert.deepEqual(fotos, [{ id: f.Cones, ref: `inspecoes/${c.e1}/nova.jpg` }]);
  await recusa(rpc(db, c.sst, "cam_ferramenta_fotos", [c.cel, []]), /permission denied/);
});

test("falta hoje, continua faltando amanhã: é uma pendência só; quando aparece BOM, fecha sozinha", async () => {
  const cones = { resposta: "falta", faltam: 3, nome: "Cones", quantidade: 20 };
  const r = await enviar(
    db,
    c.cel,
    vistoria(c.c1, { [f.Cones]: cones, [f["Cinto paraquedista"]]: "boa" }, { inicio: haDias(2) })
  );
  assert.equal(r.registros[0].separado, undefined);
  assert.deepEqual(await ruins(), [["Cones", "falta", 3, null]]);
  const [primeira] = (await irregular()).ferramentas;
  assert.equal(primeira.dias, 2);
  await enviar(
    db,
    c.cel,
    vistoria(
      c.c1,
      { [f.Cones]: { resposta: "quebrada", texto: "Rasgados" } },
      { inicio: haDias(1) }
    )
  );
  const [segunda] = (await irregular()).ferramentas;
  assert.equal(segunda.id, primeira.id);
  assert.deepEqual(
    [segunda.tipo, segunda.texto, segunda.em],
    ["quebrada", "Rasgados", primeira.em]
  );
  assert.ok(segunda.visto_em > primeira.visto_em);

  const hoje = await enviar(db, c.cel, vistoria(c.c1, { [f.Cones]: "boa" }));
  assert.deepEqual(hoje.caminhoes[0].pendencias, []);
  assert.equal(hoje.caminhoes[0].hoje.ferramentas.por, "João Motorista");
  const irr = await irregular();
  assert.deepEqual(irr.ferramentas, []);
  assert.deepEqual(
    irr.ferramentas_resolvidas.map((x) => [x.ferramenta, x.tipo, x.como, x.por]),
    [["Cones", "quebrada", "conferida", "João Motorista"]]
  );
});

test("o escritório resolve, com permissão e uma vez só; se faltar de novo, é outra", async () => {
  await enviar(db, c.cel, vistoria(c.c1, { [f.Cones]: "falta" }, { inicio: haDias(1) }));
  const [{ id }] = (await irregular()).ferramentas;
  assert.equal((await irregular()).posso_editar, false);
  await recusa(rpc(db, c.ver, "cam_ferramenta_resolver", [id, "consertou", null]), /permissão/);
  await recusa(rpc(db, c.admin2, "cam_ferramenta_resolver", [id, "consertou", null]), /./);
  await recusa(rpc(db, c.sst, "cam_ferramenta_resolver", [id, "conferida", null]), /Escolha/);
  await rpc(db, c.sst, "cam_ferramenta_resolver", [id, "chegou_outra", "comprei 20"]);
  await recusa(
    rpc(db, c.sst, "cam_ferramenta_resolver", [id, "consertou", null]),
    /já foi resolvida/
  );
  const irr = await irregular();
  assert.deepEqual(irr.ferramentas, []);
  assert.deepEqual(
    irr.ferramentas_resolvidas.map((x) => [x.como, x.texto, x.por]),
    [["chegou_outra", "comprei 20", "Rita da Segurança"]]
  );
  const depois = new Date(Date.now() + 1000).toISOString();
  await enviar(db, c.cel, vistoria(c.c1, { [f.Cones]: "falta" }, { inicio: depois, fim: depois }));
  const [nova] = (await irregular()).ferramentas;
  assert.notEqual(nova.id, id);
});

test("sem internet, a vistoria de ontem chega depois da de hoje: vale a hora em que foi feita", async () => {
  const ontem = (r) => vistoria(c.c1, { [f.Cones]: r }, { inicio: haDias(1) });
  const hoje = (r) => vistoria(c.c1, { [f.Cones]: r }, { inicio: agora(30) });
  // ruim ontem, boa hoje: nasce resolvida
  await enviar(db, c.cel, hoje("boa"));
  await enviar(db, c.cel, ontem("falta"));
  assert.deepEqual(await ruins(), []);
  assert.equal((await irregular()).ferramentas_resolvidas.length, 1);

  // boa ontem, ruim hoje: continua aberta
  const cinto = f["Cinto paraquedista"];
  await enviar(db, c.cel, vistoria(c.c1, { [cinto]: "falta" }, { inicio: agora(30) }));
  await enviar(db, c.cel, vistoria(c.c1, { [cinto]: "boa" }, { inicio: haDias(1) }));
  assert.deepEqual(await ruins(), [["Cinto paraquedista", "falta", null, null]]);
  // ruim anteontem e hoje: é a mesma
  await enviar(db, c.cel, vistoria(c.c1, { [cinto]: "quebrada" }, { inicio: haDias(2) }));
  assert.deepEqual(await ruins(), [["Cinto paraquedista", "falta", null, null]]);

  // o escritório já resolveu, e só então chega a de ontem, que também estava ruim: não abre outra
  const [{ id }] = (await irregular()).ferramentas;
  await rpc(db, c.sst, "cam_ferramenta_resolver", [id, "apareceu", null]);
  await enviar(db, c.cel, vistoria(c.c1, { [cinto]: "falta" }, { inicio: haDias(1, 9) }));
  assert.deepEqual(await ruins(), []);
});

test("a ferramenta do eletricista é da pessoa: cada um tem a sua, no caminhão que for", async () => {
  await eletricistas(c.pedro, c.ana);
  const alicate = f["Alicate universal"];
  const celPedro = await liberar(db, c.pedro);
  const minhas = (r, extra = {}) =>
    vistoria(c.c1, { [alicate]: r }, { de: "eletricista", ...extra });
  await enviar(db, celPedro, minhas("falta"));
  // a Ana usa o celular do Pedro
  await enviar(db, celPedro, minhas("quebrada", { feito_por: { id: c.ana, nome: "Ana" } }));
  assert.deepEqual(
    (await ruins()).sort((a, b) => a[3].localeCompare(b[3])),
    [
      ["Alicate universal", "quebrada", null, "Ana da Turma"],
      ["Alicate universal", "falta", null, "Pedro Operador"],
    ]
  );
  const [p1] = await doPainel();
  assert.deepEqual(
    p1.eletricistas.map((x) => x.nome),
    ["Ana da Turma", "Pedro Operador"]
  );
  assert.deepEqual(
    p1.vistorias.map((x) => [x.de, x.por, x.celular_de]),
    [
      ["eletricista", "Pedro Operador", null],
      ["eletricista", "Ana da Turma", "Pedro Operador"],
    ]
  );
  // no outro caminhão, o Pedro responde BOM: a pendência dele fecha, a da Ana não
  const r = await enviar(
    db,
    celPedro,
    vistoria(c.c2, { [alicate]: "boa" }, { de: "eletricista", inicio: agora(1), fim: agora(0) })
  );
  assert.equal(r.registros[0].separado, undefined);
  assert.deepEqual(await ruins(), [["Alicate universal", "quebrada", null, "Ana da Turma"]]);
  const b = await srv(db, "cam_baixar", [celPedro]);
  assert.deepEqual(b.caminhoes[0].equipe.find((x) => x.id === c.pedro).papeis, [
    "eletricista",
    "turma",
  ]);
  assert.deepEqual(
    b.caminhoes[0].hoje.eletricistas.map((x) => [x.por, x.faltando, x.quebradas]).sort(),
    [
      ["Ana da Turma", 0, 1],
      ["Pedro Operador", 0, 0],
    ]
  );
  assert.deepEqual(
    b.caminhoes[0].pendencias.map((x) => [x.de, x.funcionario_id, x.tipo]),
    [["eletricista", c.ana, "quebrada"]]
  );
});

test("a que saiu da lista, ou que este caminhão não tem, deixa de cobrar", async () => {
  await enviar(
    db,
    c.cel,
    vistoria(c.c1, { [f.Cones]: "falta", [f["Escada de extensão"]]: "falta" })
  );
  assert.equal((await doPainel())[0].abertas, 2);
  await salvar([{ id: f.Cones, ativo: false }]);
  assert.equal((await doPainel())[0].abertas, 1);
  await salvar([{ id: f["Escada de extensão"], por_caminhao: { [c.c1]: 0 } }]);
  assert.deepEqual(await ruins(), []);
  assert.deepEqual(
    (await doPainel()).map((x) => x.total),
    [1, 2] // caminhão 1: cinto; caminhão 2: cinto e escada, que a troca acima devolveu
  );
});

test("o que o sistema não entende fica separado, com as fotos, e não abre pendência", async () => {
  await rpc(db, c.admin2, "cam_ferramentas_salvar", [c.e2, [{ nome: "Pá", caminhao: true }]]);
  const { id: deFora } = await um(db, "select id from cam_ferramenta where empresa_id = $1", [
    c.e2,
  ]);
  const r = await enviar(db, c.cel, [
    vistoria(c.c1, { [f.Cones]: "falta", [deFora]: "falta" }),
    vistoria(c.c1, { [f.Cones]: "talvez" }),
    vistoria(c.c1, { [f.Cones]: "falta" }, { de: "sei la" }),
  ]);
  assert.deepEqual(
    r.registros.map((x) => x.separado),
    ["nao_entendido", "nao_entendido", "nao_entendido"]
  );
  assert.deepEqual(
    await todos(db, "select id from cam_vistoria where empresa_id = $1", [c.e1]),
    []
  );
  assert.deepEqual(await ruins(), []);
  const { separados } = await irregular();
  assert.deepEqual(
    separados.map((x) => [x.caminhao, x.itens_ruins]),
    [
      ["Caminhão 1", []],
      ["Caminhão 1", []],
      ["Caminhão 1", []],
    ]
  );
});

test("fotos: uma por ferramenta, no toque da resposta; o gestor vê ao lado da cadastrada", async () => {
  const foto = (ponto, n = 1) => ({ id: novoId(), ponto, n, sha256: sha(ponto + n) });
  const v = vistoria(
    c.c1,
    { [f.Cones]: { resposta: "quebrada" }, [f["Cinto paraquedista"]]: "boa" },
    {
      arquivos: [
        foto(f.Cones),
        foto(`audio:${f.Cones}`),
        foto(f["Cinto paraquedista"]),
        { id: novoId(), ponto: f["Escada de extensão"], motivo: "Não consigo tirar foto" },
      ],
    }
  );
  await enviar(db, c.cel, v);
  await srv(db, "cam_arquivo_chegou", [
    v.dados.arquivos[0].id,
    `campo-arquivos/${c.e1}/2026/12/x.jpg`,
    "image/jpeg",
    1000,
    sha(f.Cones + 1),
  ]);
  const ver = await rpc(db, c.ver, "cam_vistoria_ver", [v.id]);
  assert.deepEqual([ver.fotos, ver.fotos_chegaram, ver.quebradas, ver.boas], [2, 1, 1, 1]);
  assert.equal(ver.itens.find((i) => i.nome === "Cones").foto_ref, `inspecoes/${c.e1}/cones.jpg`);
  assert.equal(ver.arquivos.length, 4);
  assert.equal(ver.caminhao, "Caminhão 1");
  const [ruim] = (await irregular()).ferramentas;
  assert.deepEqual(
    ruim.arquivos.map((x) => x.ponto),
    [f.Cones, `audio:${f.Cones}`]
  );
  await recusa(rpc(db, c.admin2, "cam_vistoria_ver", [v.id]), /./);
  await recusa(rpc(db, c.nada, "cam_vistoria_ver", [v.id]), /permissão/);
});

test("quem conferiu: o painel e a vistoria dizem se o CPF é o do cadastro", async () => {
  await db.query("update funcionario set cpf = '' where id = $1", [c.ze]);
  const casos = [
    [{ id: c.ana, nome: "Ana", cpf: c.cpf.ana }, true, null],
    [{ id: c.ana, nome: "Ana", cpf: cpf(99) }, false, null],
    [{ id: c.ze, nome: "Zé", cpf: cpf(99) }, null, null], // cadastro sem CPF: não há com o que comparar
    [{ id: null, nome: "Carlos", cpf: c.cpf.ana }, false, "Ana da Turma"], // ele disse que não é ela
  ];
  const feitas = casos.map(([feito_por], i) =>
    vistoria(c.c1, { [f.Cones]: "boa" }, { feito_por, inicio: agora(50 - i) })
  );
  await enviar(db, c.cel, feitas);
  const esperado = casos.map(([, confere]) => confere);
  const [{ vistorias }] = await doPainel();
  assert.deepEqual(
    vistorias.map((x) => x.cpf_confere),
    esperado
  );
  for (const [i, v] of feitas.entries()) {
    const ver = await rpc(db, c.ver, "cam_vistoria_ver", [v.id]);
    assert.deepEqual([ver.cpf_confere, ver.cpf_de], casos[i].slice(1));
  }
  // a última é a que o celular mostra como feita hoje, sem dizer de quem é o CPF
  const { caminhoes } = await srv(db, "cam_baixar", [c.cel]);
  assert.equal(caminhoes[0].hoje.ferramentas.por, "Carlos");
  assert.ok(!JSON.stringify(caminhoes).includes("cpf_de"));
});

test("não terminada não conta como feita; quem não é da equipe fica marcado", async () => {
  const meia = vistoria(
    c.c1,
    { [f.Cones]: "boa", [f["Escada de extensão"]]: "sem_resposta" },
    { terminado: false, fim: undefined, feito_por: { id: c.novato, nome: "Novato" } }
  );
  delete meia.dados.fim;
  const r = await enviar(db, c.cel, meia);
  assert.equal(r.caminhoes[0].hoje.ferramentas, null);
  const [{ vistorias }] = await doPainel();
  assert.deepEqual(
    vistorias.map((x) => [x.terminado, x.boas, x.sem_resposta, x.fora_da_lista]),
    [[false, 1, 1, true]]
  );
});

test("8h: cobra o eletricista que não conferiu as ferramentas dele, feita em qualquer caminhão", async () => {
  await eletricistas(c.pedro, c.ana);
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(0), true, null]);
  const linha = async () => {
    await limparFila(db);
    await srv(db, "cam_avisos_manha");
    const x = (await fila(db)).find((y) => y.telefone === "31900000001");
    return x?.texto.split("\n").find((l) => l.startsWith("Caminhão 1"));
  };
  const de = (id, caminhao = c.c1) =>
    vistoria(
      caminhao,
      { [f["Alicate universal"]]: "boa" },
      { de: "eletricista", feito_por: { id } }
    );
  assert.equal(
    await linha(),
    "Caminhão 1: checklist e ferramentas do caminhão e de 2 eletricistas não chegaram, pode estar sem internet"
  );
  await enviar(db, c.cel, [await checklist(db, c.c1), de(c.pedro, c.c2)]);
  assert.equal(
    await linha(),
    "Caminhão 1: ferramentas do caminhão e de 1 eletricista sem conferir"
  );
  await enviar(db, c.cel, vistoria(c.c1, { [f.Cones]: "boa" }));
  assert.equal(await linha(), "Caminhão 1: ferramentas de 1 eletricista sem conferir");
  await enviar(db, c.cel, de(c.ana));
  assert.equal(await linha(), undefined);
});

test("8h: cobra a vistoria do caminhão que tem ferramenta na lista, e só dele", async () => {
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(0), true, null]);
  const texto = async () => (await fila(db)).find((x) => x.telefone === "31900000001")?.texto;
  await enviar(db, c.cel, vistoria(c.c1, { [f.Cones]: "boa" }));
  await srv(db, "cam_avisos_manha");
  assert.match(await texto(), /Caminhão 1: checklist não chegou,/);
  assert.match(await texto(), /Caminhão 2: checklist e ferramentas não chegaram,/);
  await limparFila(db);
  await salvar(Object.values(f).map((id) => ({ id, caminhao: false })));
  await srv(db, "cam_avisos_manha");
  assert.match(await texto(), /Caminhão 2: checklist não chegou,/);
});

test("o mês: dias com vistoria, eletricistas que conferiram e ferramentas que ficaram ruins", async () => {
  await eletricistas(c.pedro);
  await enviar(db, c.cel, [
    vistoria(c.c1, { [f.Cones]: "falta" }),
    vistoria(c.c1, { [f.Cones]: "falta" }, { inicio: agora(5) }),
    vistoria(
      c.c1,
      { [f["Alicate universal"]]: "boa" },
      { de: "eletricista", feito_por: { id: c.pedro } }
    ),
  ]);
  const mes = await rpc(db, c.ver, "cam_relatorio_mes", [c.e1, dia(0)]);
  assert.equal(mes.desde, dia(0));
  const [c1, c2] = mes.caminhoes;
  assert.deepEqual([c1.vistorias, c1.vistorias_eletricistas, c1.ferramentas_ruins], [1, 1, 1]);
  assert.deepEqual([c2.vistorias, c2.ferramentas_ruins, c2.fora], [0, 0, null]);
});

test("a lista de faltas avisa da ferramenta sem dono e sem foto, sem impedir de ligar", async () => {
  const faltas = async () =>
    (await rpc(db, c.sst, "cam_cadastro", [c.e1])).faltas.filter((x) =>
      /ferramenta|eletricista/.test(x.tipo)
    );
  assert.deepEqual(
    (await faltas()).map((x) => [x.tipo, x.grave, x.texto]),
    [
      [
        "sem_eletricista",
        false,
        "Há ferramentas de eletricista, e ninguém está marcado como eletricista.",
      ],
      ["ferramenta_sem_foto", false, "3 ferramentas estão sem foto."],
    ]
  );
  await eletricistas(c.pedro);
  await salvar(Object.values(f).map((id) => ({ id, ativo: false })));
  assert.deepEqual(
    (await faltas()).map((x) => x.tipo),
    ["sem_ferramentas"]
  );
});
