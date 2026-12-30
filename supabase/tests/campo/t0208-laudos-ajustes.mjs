// 0208, os ajustes da vistoria dos laudos (0207): a conta das etiquetas lidas, a conta das vencidas, a unidade que não
// existe, a ferramenta que a equipe refez no celular com a leitura aberta no escritório, quem anotou sem nome no
// cadastro, o pedido sem login e duas pessoas lendo a mesma vistoria.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import {
  LAUDOS,
  LAUDOS_AJUSTES,
  aUnidade,
  agora,
  cenario,
  dia,
  enviar,
  ferramentas,
  liberar,
  novoBanco,
  novoId,
  quem,
  reaplicar,
  rpc,
  servidor,
  sha,
  srv,
  todos,
} from "./banco.mjs";

const db = await novoBanco();
let c;
let f;
let dono; // o suporte: super administrador, sem cadastro na empresa
beforeEach(async () => {
  c = await cenario(db);
  f = await ferramentas(db, c, [
    { nome: "Detector de tensão", caminhao: true, laudo: true, quantidade: 1, ordem: 1 },
    { nome: "Luva isolante", eletricista: true, laudo: true, ordem: 2 },
  ]);
  dono = quem("dono@sigo.test", c.e1, { is_super_admin: true });
});
after(() => db.close());

const SERVIDOR = null; // no lugar da sessão: chama como a Edge Function
const DE_OUTRA = ["42501", "Acesso negado: ferramenta de outra empresa", null, null];
const SEM_PERMISSAO = ["42501", "Você não tem permissão para isso em Caminhões", null, null];
const REFEITA = [
  "P0001",
  "A equipe fez esta ferramenta de novo no celular. Feche e abra a vistoria para ver as fotos novas.",
  null,
  null,
];

/**
 * Uma ferramenta vista no Caminhão 1. `nome`: o do cadastro, "tacografo" ou "fecho". `unidades`: "boa", "ruim" ou "sem"
 * (boa, e sem a foto da etiqueta).
 */
function laudo(vistoria_id, nome, unidades, extra = {}) {
  const chave = f[nome] ?? nome;
  const foto = (ponto, n) => ({
    id: novoId(),
    ponto,
    n,
    sha256: sha(novoId()),
    tirada_em: agora(10),
  });
  return {
    id: novoId(),
    tipo: "laudo",
    dados: {
      vistoria_id,
      caminhao_id: c.c1,
      chave,
      nome,
      quantas: unidades.length,
      terminou: false,
      inicio: agora(12),
      fim: agora(10),
      unidades: unidades.map((u, i) => ({ n: i + 1, resposta: u === "ruim" ? "ruim" : "boa" })),
      arquivos: unidades.flatMap((u, i) => [
        foto(chave, i + 1),
        u === "sem"
          ? { id: novoId(), ponto: `laudo:${chave}`, n: i + 1, motivo: "Não tem etiqueta" }
          : foto(`laudo:${chave}`, i + 1),
      ]),
      ...extra,
    },
  };
}
/** Manda e confere que entrou: registro separado não vira vistoria, e o teste passaria sem provar nada. */
async function chega(cel, registros) {
  const saida = await enviar(db, cel, registros);
  assert.deepEqual(
    saida.registros.map((r) => [r.ok, r.separado ?? null]),
    [].concat(registros).map(() => [true, null])
  );
}
const pedir = (sessao, parametros) =>
  sessao === SERVIDOR
    ? srv(db, "cam_laudo_anotar", parametros)
    : rpc(db, sessao, "cam_laudo_anotar", parametros);
/** Sem dizer o que já viu: grava. Devolve a unidade como ficou. */
const anotar = async (id, n, numero, vence, sessao = c.sst) =>
  aUnidade(await pedir(sessao, [id, n, numero, vence]), id, n);
/** Como a tela: `leitura` é o número desta, e `conhecidas`, as que a pessoa já viu. Devolve a vistoria e `gravou`. */
const gravar = ([id, n], [numero, vence], leitura, conhecidas, sessao = c.sst) =>
  pedir(sessao, [id, n, numero, vence, leitura, `{${conhecidas.map(String).join(",")}}`]);
const lista = async () => (await rpc(db, c.ver, "cam_laudos", [c.e1])).feitas;
const inteira = (v, sessao = c.ver) => rpc(db, sessao, "cam_laudo_ver", [v]);

/** A recusa como chega à tela: [código, frase, detalhe, dica]. Nulo se não recusou. */
async function recusaDe(promessa) {
  try {
    await promessa;
  } catch (e) {
    return [e.code, e.message, e.detail ?? null, e.hint ?? null];
  }
  return null;
}
/** O que o escritório já escreveu nesta empresa, na ordem. */
const etiquetas = () =>
  todos(
    db,
    `select laudo_id, n, numero, vence_em::text as vence_em, por_nome from public.cam_laudo_etiqueta
      where empresa_id = $1 order by ordem`,
    [c.e1]
  );

/** As funções dos laudos que a 0208 mexe, como estão no catálogo: { nome: { parametros, retorno, ..., corpo } }. */
async function catalogo() {
  const linhas = await todos(
    db,
    `select p.proname as nome, pg_get_function_arguments(p.oid) as parametros,
            pg_get_function_result(p.oid) as retorno, l.lanname as lingua, p.provolatile as muda,
            p.prosecdef as definer, p.proconfig::text as config,
            has_function_privilege('public', p.oid, 'execute') as publico,
            has_function_privilege('anon', p.oid, 'execute') as anon,
            has_function_privilege('authenticated', p.oid, 'execute') as tela,
            has_function_privilege('service_role', p.oid, 'execute') as servidor, p.prosrc as corpo
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
      where n.nspname = 'public'
        and p.proname in ('_cam_laudo_json', '_cam_laudo_inteiro', 'cam_laudo_ver', 'cam_laudo_anotar')
      order by p.proname`
  );
  const funcoes = Object.fromEntries(linhas.map(({ nome, ...x }) => [nome, x]));
  assert.equal(linhas.length, Object.keys(funcoes).length); // nenhuma ficou com uma irmã de outros parâmetros
  return funcoes;
}
const semCorpo = ({ corpo: _, ...x }) => x;
// Como a 0207 deixou: as de dentro só para o servidor; as da tela para quem está com a sessão aberta.
const DE_DENTRO = {
  parametros: "p_empresa_id uuid, p_vistoria_id uuid",
  retorno: "jsonb",
  lingua: "sql",
  muda: "s",
  definer: true,
  config: "{search_path=public}",
  publico: false,
  anon: false,
  tela: false,
  servidor: true,
};
const DA_TELA = { ...DE_DENTRO, lingua: "plpgsql", tela: true };
const DE_ANTES = "p_laudo_id uuid, p_n integer, p_numero text, p_vence_em date";
const NO_CATALOGO = {
  _cam_laudo_inteiro: DE_DENTRO,
  _cam_laudo_json: DE_DENTRO,
  cam_laudo_anotar: {
    ...DA_TELA,
    parametros: `${DE_ANTES}, p_id uuid DEFAULT gen_random_uuid(), p_conhecidas uuid[] DEFAULT NULL::uuid[]`,
    muda: "v",
  },
  cam_laudo_ver: { ...DA_TELA, parametros: "p_vistoria_id uuid" },
};

/** Roda `acao` com as funções como estão na 0207, que é o que está em produção, e volta para a 0208. */
async function comA0207(acao) {
  await db.exec(`drop function public.cam_laudo_anotar(uuid, integer, text, date, uuid, uuid[]);
    drop function public._cam_laudo_inteiro(uuid, uuid)`);
  await reaplicar(db, [LAUDOS]);
  try {
    return await acao();
  } finally {
    await reaplicar(db, [LAUDOS_AJUSTES]);
  }
}

test("a conta das lidas é só das que têm foto da etiqueta", async () => {
  const v = novoId();
  const detector = laudo(v, "Detector de tensão", ["boa", "ruim", "sem"]);
  const luva = laudo(v, "Luva isolante", ["boa", "boa"], { terminou: true });
  await chega(c.cel, [detector, luva]);
  // 5 peças, 1 sem etiqueta. Das 4 etiquetas, o escritório leu 3
  await anotar(detector.id, 1, "TESTE-1", "2027-01-09");
  await anotar(detector.id, 2, null, null); // não dá para ler: está lida também
  await anotar(luva.id, 1, "TESTE-2", "2027-07-06");
  assert.deepEqual(
    (await lista()).map((x) => [x.pecas, x.sem_etiqueta, x.lidas]),
    [[5, 1, 3]]
  );

  // e escreveu o número que está no corpo da que não tem etiqueta: fica guardado, e não entra na conta
  const sem = await anotar(detector.id, 3, "TESTE-3", "2027-07-16");
  assert.deepEqual(
    [sem.n, sem.tem_etiqueta, sem.lida, sem.numero, sem.vence_em],
    [3, false, true, "TESTE-3", "2027-07-16"]
  );
  assert.deepEqual(
    (await lista()).map((x) => [x.pecas, x.sem_etiqueta, x.lidas]),
    [[5, 1, 3]]
  );
  const aberta = await inteira(v);
  assert.deepEqual([aberta.pecas, aberta.sem_etiqueta, aberta.lidas], [5, 1, 3]);
  assert.deepEqual(
    aberta.itens.flatMap((i) =>
      i.unidades.map((u) => [i.nome, u.n, u.tem_etiqueta, u.lida, u.numero])
    ),
    [
      ["Detector de tensão", 1, true, true, "TESTE-1"],
      ["Detector de tensão", 2, true, true, null],
      ["Detector de tensão", 3, false, true, "TESTE-3"],
      ["Luva isolante", 1, true, true, "TESTE-2"],
      ["Luva isolante", 2, true, false, null],
    ]
  );

  // lida a que faltava: 4 de 4, e não 5
  await anotar(luva.id, 2, "TESTE-4", "2027-07-06");
  assert.equal((await lista())[0].lidas, 4);
  assert.equal((await inteira(v)).lidas, 4);
});

test("a conta do que se leu: as vencidas, as que vencem em até 30 dias e as que ficaram sem data", async () => {
  const v = novoId();
  const detector = laudo(v, "Detector de tensão", ["boa", "boa", "boa", "sem"]);
  const luva = laudo(v, "Luva isolante", ["boa", "boa", "boa"], { terminou: true });
  await chega(c.cel, [detector, luva]);
  const conta = (x) => [x.vencidas, x.perto, x.sem_data];
  // ninguém leu nada: a lista não inventa
  assert.deepEqual(conta((await lista())[0]), [0, 0, 0]);

  await anotar(detector.id, 1, "TESTE-1", dia(-1)); // venceu ontem
  await anotar(detector.id, 2, "TESTE-2", dia(0)); // vence hoje ainda não venceu
  await anotar(detector.id, 3, "TESTE-3", dia(30)); // o último dia do aviso
  await anotar(detector.id, 4, "TESTE-4", dia(-40)); // o número escrito no corpo da que não tem etiqueta também vence
  await anotar(luva.id, 1, "TESTE-5", null); // só o número
  await anotar(luva.id, 2, null, null); // não dá para ler: não é "sem data"
  await anotar(luva.id, 3, "TESTE-6", dia(31)); // em dia
  assert.deepEqual(conta((await lista())[0]), [2, 2, 1]);
  assert.deepEqual(conta(await inteira(v)), [2, 2, 1]);

  // vale a última leitura de cada uma
  await anotar(detector.id, 1, "TESTE-1", dia(400));
  await anotar(luva.id, 1, null, null);
  await anotar(luva.id, 3, null, dia(5)); // só a data
  assert.deepEqual(conta((await lista())[0]), [1, 3, 0]);
  assert.deepEqual(conta(await inteira(v)), [1, 3, 0]);
});

test("unidade que não existe: para todo mundo, a mesma recusa de quem pede a de outra empresa", async () => {
  const r = laudo(novoId(), "Detector de tensão", ["boa"]);
  await chega(c.cel, r);
  // a de outra empresa existe e é recusada assim; a que não existe tem de ser recusada igual, para ninguém descobrir
  // o que existe
  assert.deepEqual(await recusaDe(anotar(r.id, 1, "TESTE-1", null, c.admin2)), DE_OUTRA);

  const naoExiste = [
    ["registro que não existe", novoId(), 1],
    ["número que o registro não tem", r.id, 2],
    ["número zero", r.id, 0],
    ["sem o registro", null, 1],
    ["sem o número", r.id, null],
  ];
  const quemPede = [
    ["quem edita", c.sst],
    ["o Admin", c.admin],
    ["quem só vê", c.ver],
    ["quem não tem acesso", c.nada],
    ["a outra empresa", c.admin2],
    ["o super administrador", dono],
    ["o servidor", SERVIDOR],
  ];
  for (const [pessoa, sessao] of quemPede)
    for (const [caso, id, n] of naoExiste)
      assert.deepEqual(
        await recusaDe(anotar(id, n, "TESTE-1", "2027-01-09", sessao)),
        DE_OUTRA,
        `${pessoa}, ${caso}`
      );
  // e quem roda direto no banco, sem sessão nenhuma
  await servidor(db);
  assert.deepEqual(
    await recusaDe(db.query("select public.cam_laudo_anotar($1, 1, 'x', null)", [novoId()])),
    DE_OUTRA
  );
  assert.deepEqual(await etiquetas(), []);

  // a que existe continua aceitando, também do servidor e do super administrador
  for (const [sessao, por] of [
    [c.sst, "Rita da Segurança"],
    [dono, "Suporte"],
    [SERVIDOR, "servidor"],
  ]) {
    const lida = await anotar(r.id, 1, "TESTE-2", "2027-01-09", sessao);
    assert.deepEqual([lida.numero, lida.lida, lida.lida_por], ["TESTE-2", true, por]);
  }
});

test("quem anotou sem nome no cadastro da empresa: o e-mail não vai para a tela de quem só vê", async () => {
  const r = laudo(novoId(), "Detector de tensão", ["boa", "boa", "boa"]);
  await chega(c.cel, r);
  // o usuário da empresa com o nome em branco: o banco punha o e-mail no lugar do nome
  await db.query(
    `insert into public.usuario_empresa (usuario_email, empresa_id, nome_completo, perfil)
     values ('semnome@um.test', $1, '  ', 'Admin')`,
    [c.e1]
  );
  const semNome = quem("semnome@um.test", c.e1);
  const lidas = [
    await anotar(r.id, 1, "TESTE-1", "2027-01-09", dono), // o suporte: super administrador, sem cadastro na empresa
    await anotar(r.id, 2, "TESTE-2", "2027-01-09", semNome),
    await anotar(r.id, 3, "TESTE-3", "2027-01-09", c.sst),
  ];
  assert.deepEqual(
    lidas.map((u) => u.lida_por),
    ["Suporte", "semnome", "Rita da Segurança"]
  );
  // quem só vê abre a vistoria e não lê e-mail nenhum
  const aberta = JSON.stringify(await inteira((await lista())[0].id, c.ver));
  assert.doesNotMatch(aberta, /@/);
  assert.match(aberta, /"lida_por":"Suporte"/);
  // o e-mail continua guardado, para saber quem foi
  assert.deepEqual(
    await todos(
      db,
      "select por_nome, por_email from public.cam_laudo_etiqueta where empresa_id = $1 order by ordem",
      [c.e1]
    ),
    [
      { por_nome: "Suporte", por_email: "dono@sigo.test" },
      { por_nome: "semnome", por_email: "semnome@um.test" },
      { por_nome: "Rita da Segurança", por_email: "sst@um.test" },
    ]
  );
});

test("a equipe refez a ferramenta: o registro velho não aceita mais, nada é gravado, e o novo aceita", async () => {
  const v = novoId();
  const velho = laudo(v, "Detector de tensão", ["boa", "boa"]);
  await chega(c.cel, velho);
  await anotar(velho.id, 1, "TESTE-1", "2027-01-09"); // lida antes de a equipe refazer: essa fica
  const novo = laudo(v, "Detector de tensão", ["ruim"], { terminou: true });
  await chega(c.cel, novo);
  const antes = await etiquetas();
  assert.equal(antes.length, 1);

  // com a leitura ainda aberta no escritório, as fotos na tela são as do registro velho
  const quemGrava = [
    ["quem edita", c.sst],
    ["o Admin", c.admin],
    ["o super administrador", dono],
    ["o servidor", SERVIDOR],
  ];
  for (const [pessoa, sessao] of quemGrava)
    for (const n of [1, 2])
      assert.deepEqual(
        await recusaDe(anotar(velho.id, n, "TESTE-2", "2027-02-02", sessao)),
        REFEITA,
        `${pessoa}, unidade ${n}`
      );
  assert.deepEqual(await recusaDe(anotar(velho.id, 2, null, null)), REFEITA); // "não dá para ler" também não
  // a permissão vem antes: quem não grava recebe a recusa de sempre
  assert.deepEqual(await recusaDe(anotar(velho.id, 1, "TESTE-2", null, c.ver)), SEM_PERMISSAO);
  assert.deepEqual(await recusaDe(anotar(velho.id, 1, "TESTE-2", null, c.nada)), SEM_PERMISSAO);
  assert.deepEqual(await recusaDe(anotar(velho.id, 1, "TESTE-2", null, c.admin2)), DE_OUTRA);
  assert.deepEqual(await etiquetas(), antes); // nada entrou

  const lida = await anotar(novo.id, 1, " TESTE-3 ", "2027-03-03");
  assert.deepEqual(
    [lida.n, lida.resposta, lida.numero, lida.vence_em, lida.lida, lida.lida_por],
    [1, "ruim", "TESTE-3", "2027-03-03", true, "Rita da Segurança"]
  );
  assert.deepEqual(
    (await etiquetas()).map((e) => [e.laudo_id, e.n, e.numero]),
    [
      [velho.id, 1, "TESTE-1"],
      [novo.id, 1, "TESTE-3"],
    ]
  );
  // a lista conta só o registro que vale
  assert.deepEqual(
    (await lista()).map((x) => [x.pecas, x.lidas]),
    [[1, 1]]
  );

  // refeita outra vez, agora "não tem lá": o segundo registro também deixa de aceitar
  await chega(c.cel, laudo(v, "Detector de tensão", []));
  assert.deepEqual(await recusaDe(anotar(novo.id, 1, "TESTE-4", "2027-04-04")), REFEITA);
  assert.deepEqual(await recusaDe(anotar(velho.id, 1, "TESTE-4", "2027-04-04")), REFEITA);
  assert.equal((await etiquetas()).length, 2);
});

test("só a mesma ferramenta, refeita na mesma vistoria da mesma empresa, tira a vez do registro", async () => {
  const v = novoId();
  const detector = laudo(v, "Detector de tensão", ["boa"]);
  const luva = laudo(v, "Luva isolante", ["boa"]);
  const tacografo = laudo(v, "tacografo", ["boa"], { nome: "Tacógrafo" });
  await chega(c.cel, [detector, luva, tacografo]);

  // 1. a equipe refez a luva: o detector e o tacógrafo continuam valendo
  const luvaNova = laudo(v, "Luva isolante", ["boa", "boa"]);
  await chega(c.cel, luvaNova);
  // 2. outra vistoria, com as mesmas ferramentas e o tacógrafo
  const outra = novoId();
  await chega(c.cel, [
    laudo(outra, "Detector de tensão", ["ruim"]),
    laudo(outra, "tacografo", ["ruim"], { nome: "Tacógrafo" }),
  ]);
  // 3. a equipe terminou: o fecho chega depois de tudo e não é ferramenta
  await chega(c.cel, laudo(v, "fecho", [], { nome: "Fecho", terminou: true }));
  // 4. a outra empresa manda o tacógrafo dela com o mesmo número de vistoria, que nasce no celular
  await db.query(
    `insert into public.cam_config (empresa_id, ativo) values ($1, true)
     on conflict (empresa_id) do update set ativo = true`,
    [c.e2]
  );
  const delas = laudo(v, "tacografo", ["ruim"], { nome: "Tacógrafo", caminhao_id: c.c9 });
  await chega(await liberar(db, c.deFora), delas);

  assert.deepEqual(await recusaDe(anotar(luva.id, 1, "TESTE-1", "2027-01-01")), REFEITA);
  for (const [r, numero] of [
    [detector, "TESTE-2"],
    [tacografo, "TESTE-3"],
    [luvaNova, "TESTE-4"],
  ]) {
    const lida = await anotar(r.id, 1, numero, "2027-02-02");
    assert.deepEqual([lida.numero, lida.lida, lida.resposta], [numero, true, "boa"]);
  }
  // e a outra empresa anota o dela, sem alcançar o da primeira
  const lida = await anotar(delas.id, 1, "TESTE-5", "2027-05-05", c.admin2);
  assert.deepEqual([lida.numero, lida.resposta, lida.lida_por], ["TESTE-5", "ruim", "Dino Dois"]);
  assert.deepEqual(await recusaDe(anotar(tacografo.id, 1, "x", null, c.admin2)), DE_OUTRA);
  const [minha] = (await lista()).filter((x) => x.id === v);
  assert.deepEqual([minha.ferramentas, minha.pecas, minha.lidas, minha.terminou], [3, 4, 3, true]);
});

test("aplicar a 0208 de novo, sozinha ou depois das outras, não muda nada", async () => {
  const v = novoId();
  const r = laudo(v, "Detector de tensão", ["boa", "sem"], { terminou: true });
  await chega(c.cel, r);
  await anotar(r.id, 1, "TESTE-1", "2027-01-09");
  await anotar(r.id, 2, "TESTE-2", "2027-01-10");
  const foto = async () => ({
    catalogo: await catalogo(),
    tabelas: [
      await todos(db, "select * from public.cam_laudo_item order by ordem"),
      await todos(db, "select * from public.cam_laudo_unidade order by laudo_id, n"),
      await todos(db, "select * from public.cam_laudo_etiqueta order by ordem"),
    ],
    lista: await rpc(db, c.ver, "cam_laudos", [c.e1]),
    inteira: await inteira(v),
  });
  const antes = await foto();
  assert.equal(antes.lista.feitas[0].lidas, 1);

  await reaplicar(db, [LAUDOS_AJUSTES]);
  await reaplicar(db, [LAUDOS_AJUSTES]);
  assert.deepEqual(await foto(), antes);
  await reaplicar(db); // todas, na ordem: a 0207 desfaz os acertos e a 0208, por último, refaz
  assert.deepEqual(await foto(), antes);
});

test("fora os acertos, as funções são as da 0207: mesmas permissões, mesmas respostas", async () => {
  const v = novoId();
  const detector = laudo(v, "Detector de tensão", ["boa", "ruim", "sem"]);
  const luva = laudo(v, "Luva isolante", ["boa", "boa"], { terminou: true });
  await chega(c.cel, [detector, luva, laudo(v, "tacografo", ["boa"], { nome: "Tacógrafo" })]);
  await anotar(detector.id, 1, "TESTE-1", "2027-01-09");
  await anotar(detector.id, 2, null, null);
  const ler = async () => ({
    catalogo: await catalogo(),
    lista: await rpc(db, c.ver, "cam_laudos", [c.e1]),
    inteira: await inteira(v, c.sst),
  });

  // 1. no catálogo: nasce a de dentro, a de anotar ganha os dois parâmetros, e nas outras só o texto mudou
  const nova = await ler();
  const velha = await comA0207(ler);
  assert.deepEqual(Object.keys(nova.catalogo), Object.keys(NO_CATALOGO));
  const { _cam_laudo_inteiro: _nasce, ...jaEram } = NO_CATALOGO;
  assert.deepEqual(Object.keys(velha.catalogo), Object.keys(jaEram));
  for (const nome of Object.keys(NO_CATALOGO))
    assert.deepEqual(semCorpo(nova.catalogo[nome]), NO_CATALOGO[nome], nome);
  for (const [nome, esta] of Object.entries(jaEram)) {
    const era = nome === "cam_laudo_anotar" ? { ...esta, parametros: DE_ANTES } : esta;
    assert.deepEqual(semCorpo(velha.catalogo[nome]), era, nome);
    assert.notEqual(nova.catalogo[nome].corpo, velha.catalogo[nome].corpo, nome);
  }

  // 2. sem nada escrito em peça sem etiqueta, a lista e a vistoria inteira saem iguais, com os mesmos campos, mais os
  //    três da conta do que se leu e o número da última leitura de cada unidade
  const semConta = ({ vencidas: _v, perto: _p, sem_data: _s, ...x }) => x;
  const semLeitura = ({ itens, ...x }) => ({
    ...x,
    itens: itens.map((i) => ({ ...i, unidades: i.unidades.map(({ leitura: _, ...u }) => u) })),
  });
  assert.deepEqual({ ...nova.lista, feitas: nova.lista.feitas.map(semConta) }, velha.lista);
  assert.deepEqual(semLeitura(semConta(nova.inteira)), velha.inteira);
  assert.deepEqual(Object.keys(nova.lista.feitas[0]).sort(), [
    "celular_de",
    "cpf_confere",
    "ferramentas",
    "fim",
    "id",
    "inicio",
    "lidas",
    "lugar",
    "nao_tem",
    "nome",
    "pecas",
    "perto",
    "placa",
    "por",
    "ruins",
    "sem_data",
    "sem_etiqueta",
    "terminou",
    "vencidas",
  ]);
  assert.deepEqual(
    [nova.lista.feitas[0].pecas, nova.lista.feitas[0].sem_etiqueta, nova.lista.feitas[0].lidas],
    [6, 1, 2]
  );

  // 3. anotar deixa a unidade igual, com os mesmos campos; a data fora do limite continua recusada
  const pedido = [luva.id, 1, " TESTE-2 ", "2027-02-02"];
  const pelaVelha = await comA0207(() => pedir(c.sst, pedido)); // a velha devolvia só a unidade
  const pelaNova = await anotar(...pedido);
  const semHora = ({ lida_em: _, leitura: _qual, ...u }) => u;
  assert.deepEqual(semHora(pelaNova), semHora(pelaVelha));
  assert.deepEqual(semHora(pelaNova), {
    n: 1,
    resposta: "boa",
    texto: null,
    tem_etiqueta: true,
    lida: true,
    numero: "TESTE-2",
    vence_em: "2027-02-02",
    lida_por: "Rita da Segurança",
  });
  for (const vence of ["1999-12-31", "2101-01-01"])
    assert.deepEqual(await recusaDe(anotar(luva.id, 2, "TESTE-2", vence)), [
      "P0001",
      "Confira o vencimento.",
      null,
      null,
    ]);

  // 4. com a peça sem etiqueta anotada, só a conta das lidas é outra
  await anotar(detector.id, 3, "TESTE-3", "2027-03-03");
  const depois = await ler();
  const depoisVelha = await comA0207(ler);
  const semLidas = ({ lidas: _, ...x }) => semConta(x);
  assert.deepEqual([depoisVelha.inteira.lidas, depois.inteira.lidas], [4, 3]);
  assert.deepEqual([depoisVelha.lista.feitas[0].lidas, depois.lista.feitas[0].lidas], [4, 3]);
  assert.deepEqual(depois.lista.feitas.map(semLidas), depoisVelha.lista.feitas.map(semLidas));
  assert.deepEqual(semLeitura(semLidas(depois.inteira)), semLidas(depoisVelha.inteira));
});

test("duas pessoas na mesma: a segunda só grava por cima da leitura que já viu", async () => {
  const v = novoId();
  const r = laudo(v, "Detector de tensão", ["boa", "boa"]);
  await chega(c.cel, r);
  const [primeira, segunda] = [
    [r.id, 1],
    [r.id, 2],
  ];
  const [doAdmin, outra, daRita] = [novoId(), novoId(), novoId()];
  assert.deepEqual(
    (await inteira(v)).itens[0].unidades.map((u) => u.leitura),
    [null, null]
  );
  // ninguém leu ainda: não há o que ver
  const admin = await gravar(primeira, ["TESTE-1", "2027-01-09"], doAdmin, [], c.admin);
  assert.equal(admin.gravou, true);
  assert.equal(aUnidade(admin, ...primeira).leitura, doAdmin);
  await gravar(segunda, ["TESTE-9", null], outra, [], c.admin);
  const antes = await etiquetas();

  // a Rita abriu a tela antes disso, e não viu a do Admin: nem trocar, nem apagar, e a resposta diz o que está lá
  const semVer = [
    ["não viu nenhuma", []],
    ["viu a da outra peça", [outra]],
    ["viu uma que não existe", [novoId()]],
    ["lista com um vazio", [null]],
  ];
  for (const [como, conhecidas] of semVer)
    for (const escrito of [
      ["TESTE-2", "2027-02-02"],
      ["TESTE-1", null], // só o número é o mesmo
      ["TESTE-1", "2027-02-02"],
      [null, null],
    ]) {
      const volta = await gravar(primeira, escrito, novoId(), conhecidas);
      assert.equal(volta.gravou, false, como);
      const u = aUnidade(volta, ...primeira);
      assert.deepEqual([u.leitura, u.numero, u.vence_em], [doAdmin, "TESTE-1", "2027-01-09"]);
    }
  assert.deepEqual(await etiquetas(), antes);

  // viu: agora grava. E quem só tinha visto a do Admin é que passa a não poder
  const rita = await gravar(primeira, ["TESTE-2", "2027-02-02"], daRita, [doAdmin]);
  assert.equal(rita.gravou, true);
  assert.equal(aUnidade(rita, ...primeira).leitura, daRita);
  const tarde = await gravar(primeira, [null, null], novoId(), [doAdmin], c.admin);
  assert.deepEqual([tarde.gravou, aUnidade(tarde, ...primeira).numero], [false, "TESTE-2"]);
  const viu = await gravar(primeira, [null, null], novoId(), [doAdmin, daRita], c.admin);
  assert.deepEqual([viu.gravou, aUnidade(viu, ...primeira).numero], [true, null]);
  assert.equal((await etiquetas()).length, 4);
});

test("a leitura igual à que já está lá não espera: não há o que perder", async () => {
  const v = novoId();
  const r = laudo(v, "Detector de tensão", ["boa", "boa"]);
  await chega(c.cel, r);
  await gravar([r.id, 1], ["LV 77", "2027-01-09"], novoId(), [], c.admin);
  await gravar([r.id, 2], [null, null], novoId(), [], c.admin); // não dá para ler
  // com os espaços como a pessoa digitou: o banco compara o que ele guarda
  const igual = await gravar([r.id, 1], [" LV  77 ", "2027-01-09"], novoId(), []);
  const vazia = await gravar([r.id, 2], ["  ", null], novoId(), []);
  assert.deepEqual([igual.gravou, vazia.gravou], [true, true]);
  assert.equal(aUnidade(vazia, r.id, 1).lida_por, "Rita da Segurança");
});

test("a resposta que se perdeu: a tela reconhece a que mandou, e o pedido atrasado não vale por cima", async () => {
  const v = novoId();
  const r = laudo(v, "Detector de tensão", ["boa"]);
  await chega(c.cel, r);
  const [mandada, corrigida] = [novoId(), novoId()];
  await gravar([r.id, 1], ["TESTE-1", null], mandada, []); // gravou, e a resposta não chegou
  const depois = await gravar([r.id, 1], ["TESTE-2", null], corrigida, [mandada]);
  assert.deepEqual([depois.gravou, aUnidade(depois, r.id, 1).numero], [true, "TESTE-2"]);
  // um pedido de antes, que ficou no caminho e só chega agora
  const atrasado = await gravar([r.id, 1], ["TESTE-3", null], novoId(), []);
  assert.deepEqual([atrasado.gravou, aUnidade(atrasado, r.id, 1).numero], [false, "TESTE-2"]);
  // o navegador mandou o mesmo pedido duas vezes: a segunda não muda nada, nem dá erro
  const antes = await etiquetas();
  const repetido = await gravar([r.id, 1], ["TESTE-2", null], corrigida, [mandada]);
  assert.deepEqual([repetido.gravou, aUnidade(repetido, r.id, 1).leitura], [true, corrigida]);
  assert.deepEqual(await etiquetas(), antes);
});

test("anotar devolve a vistoria inteira, como quem abre de novo, gravando ou não", async () => {
  const v = novoId();
  const r = laudo(v, "Detector de tensão", ["boa", "sem"]);
  const luva = laudo(v, "Luva isolante", ["ruim"], { terminou: true });
  await chega(c.cel, [r, luva]);
  for (const [conhecidas, gravou] of [
    [[], true],
    [[], false],
  ]) {
    const volta = await gravar(
      [r.id, 1],
      [gravou ? "TESTE-1" : "TESTE-2", null],
      novoId(),
      conhecidas
    );
    assert.deepEqual(volta, { ...(await inteira(v, c.sst)), gravou });
  }
  // a mesma vistoria em duas empresas, e o suporte, que passa pela trava: devolve a da empresa da peça
  await db.query(
    `insert into public.cam_config (empresa_id, ativo) values ($1, true)
     on conflict (empresa_id) do update set ativo = true`,
    [c.e2]
  );
  const delas = laudo(v, "tacografo", ["ruim"], { nome: "Tacógrafo", caminhao_id: c.c9 });
  await chega(await liberar(db, c.deFora), delas);
  const doSuporte = await gravar([delas.id, 1], ["TESTE-5", null], novoId(), [], dono);
  assert.deepEqual(
    doSuporte.itens.map((i) => i.laudo_id),
    [delas.id]
  );
});

test("sem login a recusa é uma só, exista ou não a unidade, mesmo que alguém abra a função para o anon", async () => {
  const r = laudo(novoId(), "Detector de tensão", ["boa"]);
  await chega(c.cel, r);
  await db.exec("grant execute on function public.cam_laudo_anotar to anon");
  // como o PostgREST chama quem não entrou: papel anon, e o JWT diz anon
  const semLogin = async (id, n) => {
    await db.query(`select set_config('request.jwt.claims', '{"role":"anon"}', false)`);
    await db.query("set role anon");
    try {
      return await recusaDe(db.query("select public.cam_laudo_anotar($1, $2, 'x', null)", [id, n]));
    } finally {
      await db.query("reset role");
      await servidor(db);
    }
  };
  const LOGIN = ["42501", "Acesso negado: login obrigatório", null, null];
  try {
    assert.deepEqual(await semLogin(r.id, 1), LOGIN, "a que existe");
    assert.deepEqual(await semLogin(r.id, 2), LOGIN, "número que o registro não tem");
    assert.deepEqual(await semLogin(novoId(), 1), LOGIN, "registro que não existe");
  } finally {
    await reaplicar(db, [LAUDOS_AJUSTES]); // fecha de novo
  }
  assert.deepEqual(await etiquetas(), []);
  // quem entrou e está sem empresa no token continua com a recusa de sempre, exista ou não
  const semEmpresa = quem("solto@um.test", null);
  for (const [id, n] of [
    [r.id, 1],
    [novoId(), 1],
  ])
    assert.deepEqual(await recusaDe(anotar(id, n, "x", null, semEmpresa)), DE_OUTRA);
});

test("quem executa: como a 0207 deixou, mesmo que alguém abra; anon não executa nada do campo", async () => {
  const nomes = Object.keys(NO_CATALOGO);
  await db.exec(`grant execute on function ${nomes.map((nome) => `public.${nome}`).join(", ")}
    to public, anon, authenticated`);
  const abertas = await catalogo();
  assert.deepEqual(
    Object.values(abertas).map((x) => [x.publico, x.anon, x.tela]),
    nomes.map(() => [true, true, true])
  );
  await reaplicar(db, [LAUDOS_AJUSTES]);
  const fechadas = await catalogo();
  for (const nome of nomes) assert.deepEqual(semCorpo(fechadas[nome]), NO_CATALOGO[nome], nome);

  const doCampo = await todos(
    db,
    `select p.proname as nome, has_function_privilege('anon', p.oid, 'execute') as anon,
            has_function_privilege('public', p.oid, 'execute') as publico
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and (p.proname like 'cam\\_%' or p.proname like '\\_cam\\_%')`
  );
  // a conta olhou mesmo as funções do campo, as da tela, as do servidor e as de dentro
  for (const nome of [
    "cam_laudo_anotar",
    "cam_laudos",
    "cam_receber",
    "_cam_laudo_json",
    "_cam_trava",
  ])
    assert.ok(
      doCampo.some((x) => x.nome === nome),
      nome
    );
  assert.deepEqual(
    doCampo.filter((x) => x.anon || x.publico),
    []
  );

  // e na prática: anon não anota, e a tela não chama a função de dentro
  const v = novoId();
  const r = laudo(v, "Detector de tensão", ["boa"]);
  await chega(c.cel, r);
  await db.query("set role anon");
  try {
    assert.deepEqual(
      await recusaDe(db.query("select public.cam_laudo_anotar($1, 1, 'x', null)", [r.id])),
      ["42501", "permission denied for function cam_laudo_anotar", null, null]
    );
  } finally {
    await db.query("reset role");
  }
  assert.deepEqual(await recusaDe(rpc(db, c.admin, "_cam_laudo_json", [c.e1, v])), [
    "42501",
    "permission denied for function _cam_laudo_json",
    null,
    null,
  ]);
  assert.deepEqual(await etiquetas(), []);
  assert.equal((await anotar(r.id, 1, "TESTE-1", "2027-01-09")).numero, "TESTE-1");
});
