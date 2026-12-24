// 0196, o escritório: a decisão do gestor, o conserto, quem pode o quê, o cadastro, os avisos com hora e o mês.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import {
  agora,
  cenario,
  checklist,
  cpf,
  entrar,
  enviar,
  equipe,
  ferramentas,
  fila,
  haDias,
  liberar,
  limparFila,
  linkDe,
  noPassado,
  novoBanco,
  novoId,
  problema,
  quem,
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
import { portalLocal } from "./portal-local.mjs";

const db = await novoBanco();
let c;
beforeEach(async () => {
  c = await cenario(db);
  await limparFila(db);
});
after(() => db.close());

const dia = (mais = 0) =>
  new Date(Date.now() - 3 * 3600e3 + mais * 86400e3).toISOString().slice(0, 10);
const br = (iso) => iso.slice(8, 10) + "/" + iso.slice(5, 7);
const decidir = (id, tipo, dados = {}, claims = c.gestor) =>
  rpc(db, claims, "cam_decidir", [id, tipo, dados]);
const consertar = (id, dados = {}, claims = c.gestor) =>
  rpc(db, claims, "cam_registrar_conserto", [
    id,
    {
      feito: "trocou a peça",
      pecas: "1 peça",
      quem_fez: "Oficina do Beto",
      dia: dia(),
      pode_voltar: true,
      ...dados,
    },
  ]);
const chega = async (item, extra = {}, caminhao = c.c1) => {
  const p = problema(caminhao, item, extra);
  const r = await enviar(db, c.cel, p);
  assert.deepEqual(r.registros, [{ id: p.id, ok: true }]);
  return p.id;
};

test("só o gestor e o substituto decidem: nem Admin, nem super admin, nem quem edita", async () => {
  const p = await chega("tacografo");
  const superAdmin = quem("dono@sigo.test", c.e1, { is_super_admin: true });
  for (const x of [c.admin, c.sst, c.ver, c.nada, superAdmin]) {
    await recusa(decidir(p, "programada", { data_limite: dia(5) }, x), /Só o gestor/);
    await recusa(consertar(p, {}, x), /Só o gestor/);
  }
  await recusa(decidir(p, "programada", { data_limite: dia(5) }, c.admin2), /outra empresa/);
  const r = await decidir(p, "programada", { data_limite: dia(5) }, c.substituto);
  assert.deepEqual(
    [r.situacao, r.data_limite, r.decidido_por],
    ["programada", dia(5), "Sara Substituta"]
  );
  // gestor desativado no SIGO deixa de decidir na hora
  await db.query(
    "update usuario_empresa set ativo = false where usuario_email = 'gestor@um.test' and empresa_id = $1",
    [c.e1]
  );
  await recusa(decidir(p, "adiamento", { data_limite: dia(10), motivo: "peça" }), /Só o gestor/);
});

test("ver pede a permissão da aba; gestor vê mesmo sem ela; outra empresa não vê nada", async () => {
  await db.query(
    "update usuario_empresa set permissoes = '{}' where empresa_id = $1 and usuario_email like 'gestor%'",
    [c.e1]
  );
  assert.equal((await rpc(db, c.gestor, "cam_painel", [c.e1])).eu_decido, true);
  assert.equal((await rpc(db, c.ver, "cam_painel", [c.e1])).eu_decido, false);
  const p = await chega("pneu_frente_motorista");
  const k = await checklist(db, c.c1);
  await enviar(db, c.cel, k);
  for (const [nome, args] of [
    ["cam_painel", [c.e1]],
    ["cam_irregular", [c.e1]],
    ["cam_problema_ver", [p]],
    ["cam_checklist_ver", [k.id]],
    ["cam_cadastro", [c.e1]],
    ["cam_relatorio_mes", [c.e1, dia()]],
  ]) {
    await rpc(db, c.ver, nome, args);
    await recusa(rpc(db, c.nada, nome, args), /permissão/);
    await recusa(rpc(db, c.admin2, nome, args), /outra empresa/);
  }
  for (const [nome, args] of [
    ["cam_salvar_ficha", [c.c1, { apelido: "X" }]],
    ["cam_salvar_pessoas", [c.c1, []]],
    ["cam_salvar_gestores", [c.e1, null, null]],
    ["cam_ligar", [c.e1, false, false]],
    ["cam_marcar_dia", [c.e1, dia(), false, null]],
    ["cam_cancelar_aparelho", [c.cel, "x"]],
    ["cam_testar_aviso", [c.e1]],
    ["cam_link_trocar", [c.e1]],
  ]) {
    await recusa(rpc(db, c.ver, nome, args), /permissão/);
    await recusa(rpc(db, c.admin2, nome, args), /outra empresa/);
  }
  // quem só vê não recebe a lista de pessoas da empresa
  const cad = await rpc(db, c.ver, "cam_cadastro", [c.e1]);
  assert.deepEqual(
    [cad.posso_editar, cad.funcionarios, cad.usuarios, cad.aparelhos, cad.link],
    [false, null, null, null, null]
  );
});

test("o que compromete a segurança só aceita corretiva; o conserto é que solta", async () => {
  const p = await chega("munck_oleo_mangueiras", { feito_em: agora(120) });
  await recusa(
    decidir(p, "programada", { data_limite: dia(5), motivo: "dá" }),
    /só vale corretiva/
  );
  await recusa(decidir(p, "corretiva", {}), /quem vai consertar/);
  let r = await decidir(p, "corretiva", { quem_conserta: "oficina" });
  assert.deepEqual([r.situacao, r.parado, r.quem_conserta], ["conserto", true, "oficina"]);
  await recusa(consertar(p), /pessoa capacitada e autorizada/);
  await recusa(consertar(p, { dia: dia(1) }), /Confira o dia/);
  await recusa(consertar(p, { dia: dia(-3) }), /Confira o dia/);
  await recusa(consertar(p, { feito: " " }), /o que foi feito/);
  await recusa(consertar(p, { pode_voltar: null }), /pode voltar/);
  await recusa(
    consertar(p, { capacitado: true, foto_ref: `inspecoes/${c.e2}/x.jpg` }),
    /Foto inválida/
  );
  await limparFila(db);
  r = await consertar(p, { pode_voltar: false });
  assert.deepEqual([r.situacao, r.parado], ["conserto", true]);
  assert.equal((await fila(db)).length, 0);
  r = await consertar(p, { capacitado: true, foto_ref: `inspecoes/${c.e1}/nota.jpg` });
  assert.deepEqual([r.situacao, r.parado, r.fechado_como], ["fechado", false, "conserto"]);
  const f = await fila(db);
  assert.equal(f.length, 3);
  assert.match(
    f[0].texto,
    /^Caminhão 1: liberado\.\nÓleo e mangueiras: consertado, registrado por Gil Gestor\./
  );
  await recusa(decidir(p, "corretiva", { quem_conserta: "equipe" }), /já foi resolvido/);
  const v = await rpc(db, c.ver, "cam_problema_ver", [p]);
  assert.deepEqual(
    v.historico.map((h) => h.tipo),
    ["corretiva", "conserto", "conserto"]
  );
});

test("dois defeitos: resolver um não solta o caminhão, e a mensagem diz o que falta", async () => {
  const a = await chega("pneu_frente_motorista");
  await chega("munck_sapatas");
  await limparFila(db);
  await consertar(a);
  assert.match(
    (await fila(db))[0].texto,
    /^Caminhão 1: um defeito resolvido\. Ainda parado: munck e cesto\./
  );
});

test("programada: de hoje a 30 dias; quem viu disse que não dá para usar, o gestor explica", async () => {
  const p = await chega("combustivel_oleo_agua");
  for (const d of [null, dia(-1), dia(31)]) {
    await recusa(decidir(p, "programada", { data_limite: d }), /Escolha uma data/);
  }
  const r = await decidir(p, "programada", { data_limite: dia(30) });
  assert.deepEqual([r.situacao, r.vencida, r.vence_amanha], ["programada", false, false]);
  await recusa(decidir(p, "programada", { data_limite: dia(3) }), /use o adiamento/);

  const q = await chega("limpador_buzina_re", { noite_ou_chuva: true }, c.c2);
  assert.equal((await situacao(db, q)).parado, true);
  await recusa(decidir(q, "programada", { data_limite: dia(3) }), /por que dá para usar/);
  await limparFila(db);
  const s = await decidir(q, "programada", {
    data_limite: dia(3),
    motivo: "não chove esta semana",
  });
  assert.equal(s.parado, false);
  assert.match(
    (await fila(db))[0].texto,
    new RegExp(`programado até ${br(dia(3))}, por Gil Gestor`)
  );
});

test("piorou depois de programado: volta para o gestor, e a data não pode passar da que já havia", async () => {
  const p = await chega("extintor_triangulo_macaco");
  await decidir(p, "programada", { data_limite: dia(10) });
  await noPassado(
    db,
    "update cam_decisao set quando = now() - interval '1 hour' where problema_id = $1",
    [p]
  );
  await enviar(db, c.cel, registro(p, "igual"));
  assert.equal((await situacao(db, p)).situacao, "programada");
  await enviar(db, c.cel, registro(p, "piorou", { da_para_usar: true }));
  let s = await situacao(db, p);
  assert.deepEqual(
    [s.situacao, s.parado, s.piorou, s.data_limite, s.avisos],
    ["decidir", false, true, dia(10), 3]
  );
  await recusa(decidir(p, "programada", { data_limite: dia(11) }), /não pode passar/);
  await decidir(p, "programada", { data_limite: dia(8) });
  await noPassado(
    db,
    "update cam_decisao set quando = quando - interval '1 hour' where problema_id = $1",
    [p]
  );
  await limparFila(db);
  await enviar(db, c.cel, registro(p, "piorou", { da_para_usar: false }));
  s = await situacao(db, p);
  assert.deepEqual([s.situacao, s.parado, s.exige_motivo], ["decidir", true, true]);
  assert.equal((await fila(db)).length, 3);
});

test("'piorou' feito sem internet, antes da decisão, mas que só chegou depois: não se perde", async () => {
  const p = await chega("tacografo", { feito_em: agora(180) });
  await decidir(p, "programada", { data_limite: dia(10) });
  await enviar(db, c.cel, registro(p, "piorou", { da_para_usar: false, feito_em: agora(60) }));
  const s = await situacao(db, p);
  assert.deepEqual([s.situacao, s.parado], ["decidir", true]);
});

test("adiar: uma vez só, até 15 dias, com motivo", async () => {
  const p = await chega("tacografo");
  await recusa(decidir(p, "adiamento", { data_limite: dia(5), motivo: "x" }), /Só se adia/);
  await decidir(p, "programada", { data_limite: dia(2) });
  await recusa(decidir(p, "adiamento", { data_limite: dia(18), motivo: "peça" }), /até 15 dias/);
  await recusa(decidir(p, "adiamento", { data_limite: dia(2), motivo: "peça" }), /até 15 dias/);
  await recusa(decidir(p, "adiamento", { data_limite: dia(9) }), /por que precisa adiar/);
  const r = await decidir(p, "adiamento", { data_limite: dia(17), motivo: "peça não chegou" });
  assert.deepEqual([r.data_limite, r.adiado], [dia(17), true]);
  await recusa(
    decidir(p, "adiamento", { data_limite: dia(19), motivo: "de novo" }),
    /só vale corretiva/
  );
  // passou da data: não para sozinho, fica vermelho
  await noPassado(db, "update cam_decisao set data_limite = $2 where problema_id = $1", [
    p,
    dia(-1),
  ]);
  const v = await rpc(db, c.ver, "cam_problema_ver", [p]);
  assert.deepEqual([v.vencida, v.parado, v.situacao], [true, false, "programada"]);
});

test("não é defeito: pede motivo e solta; se piorar depois, vira problema novo", async () => {
  const p = await chega("vazamento_chao", { feito_em: agora(60), texto: "Água no chão" });
  await recusa(decidir(p, "nao_defeito", {}), /por que não é defeito/);
  await decidir(p, "nao_defeito", { motivo: "água do ar-condicionado" });
  assert.equal((await situacao(db, p)).fechado_como, "nao_defeito");
  const x = registro(p, "piorou", { feito_em: agora(30) }); // feito antes da decisão, chegou depois
  await enviar(db, c.cel, x);
  assert.equal((await situacao(db, x.id)).parado, true);
});

test("dois celulares sem internet viram o mesmo defeito duas vezes: 'é o mesmo'", async () => {
  const a = await chega("pneu_frente_motorista", { texto: "Careca" });
  const b = await chega("pneu_frente_motorista", { texto: "Pneu ruim" });
  const v = await rpc(db, c.gestor, "cam_problema_ver", [b]);
  assert.deepEqual(
    v.iguais.map((x) => x.id),
    [a]
  );
  await recusa(decidir(b, "mesmo", { mesmo_que: b }), /Escolha outro/);
  const outroCaminhao = await chega("pneu_frente_motorista", {}, c.c2);
  await recusa(decidir(b, "mesmo", { mesmo_que: outroCaminhao }), /Escolha outro/);
  await limparFila(db);
  await decidir(b, "mesmo", { mesmo_que: a });
  assert.equal((await situacao(db, b)).fechado_como, "mesmo");
  const s = await situacao(db, a);
  assert.deepEqual([s.parado, s.avisos], [true, 2]);
  assert.match(
    (await fila(db))[0].texto,
    /um defeito resolvido\. Ainda parado: caminhão\.\nPneu da frente, lado do motorista: é o mesmo de outro aviso/
  );
  // "é o mesmo" não vale como conserto: o defeito visto de novo depois não chega "atrasado"
  const d = await chega("pneu_frente_motorista", { feito_em: agora(3) });
  assert.equal((await situacao(db, d)).parado, true);
});

test("juntar dois avisos nunca solta o caminhão", async () => {
  // o outro aviso não parava: era de "outra coisa", ou chegou atrasado
  const lata = await chega(null, { origem: "avulso", da_para_usar: true });
  await enviar(db, c.cel, await checklist(db, c.c1, { inicio: haDias(1) }));
  const velho = await chega("freio", { feito_em: haDias(3) });
  for (const alvo of [lata, velho]) {
    const freio = await chega("freio", { feito_em: agora(2) });
    assert.deepEqual(
      [(await situacao(db, alvo)).parado, (await situacao(db, freio)).parado],
      [false, true]
    );
    await decidir(freio, "mesmo", { mesmo_que: alvo });
    const s = await situacao(db, alvo);
    assert.deepEqual([s.situacao, s.parado], ["decidir", true]);
    await decidir(alvo, "nao_defeito", { motivo: "conferido" });
  }
});

test("a mesma ligação anotada em dois celulares: 'não liberei' vale para as duas, não para a próxima", async () => {
  const p = await chega("freio", { feito_em: agora(90) });
  await enviar(db, c.cel, [
    telefone(p, { feito_em: agora(60) }),
    telefone(p, { feito_em: agora(59) }),
  ]);
  const r = await decidir(p, "negou_telefone");
  assert.deepEqual([r.situacao, r.parado, r.tel_negada], ["decidir", true, true]);
  await enviar(db, c.cel, telefone(p, { feito_em: agora(58) })); // chegou depois da resposta: é outra pergunta
  assert.equal((await situacao(db, p)).situacao, "confirmar_telefone");
  // a do substituto é dele: o gestor negar a sua não a derruba
  const q = await chega("cintos", { feito_em: agora(90) });
  await enviar(db, c.cel, [
    telefone(q, { feito_em: agora(60) }),
    telefone(q, { feito_em: agora(50), quem: "substituto" }),
  ]);
  const s = await decidir(q, "negou_telefone");
  assert.deepEqual([s.situacao, s.telefone.quem], ["confirmar_telefone", "Sara Substituta"]);
});

test("telefone: só fecha com a confirmação; quem não liberou nega, e o caminhão volta a parar", async () => {
  const p = await chega("freio", { feito_em: agora(90) });
  await enviar(db, c.cel, telefone(p, { feito_em: agora(60) }));
  await recusa(decidir(p, "corretiva", { quem_conserta: "oficina" }), /Primeiro confirme/);
  await recusa(decidir(p, "negou_telefone", {}, c.substituto), /Só Gil Gestor/);
  await limparFila(db);
  const r = await decidir(p, "negou_telefone", { motivo: "ninguém me ligou" });
  assert.deepEqual([r.situacao, r.parado, r.tel_negada], ["decidir", true, true]);
  assert.match((await fila(db))[0].texto, /^Caminhão 1: parado\./);
  // liberou de verdade: o conserto registrado confirma, e o tempo parado termina na hora do telefone
  await enviar(db, c.cel, telefone(p, { feito_em: agora(20) }));
  await consertar(p);
  const s = await situacao(db, p);
  assert.deepEqual([s.situacao, s.fechado_como], ["fechado", "conserto"]);
  assert.ok(new Date(s.fechado_em) < new Date(Date.now() - 19 * 60e3));
  assert.ok(
    (
      await um(
        db,
        "select liberacao_id is not null as ok from cam_conserto where problema_id = $1",
        [p]
      )
    ).ok
  );
  // se quem foi citado saiu do cargo, o outro pode negar
  const q = await chega("cintos", { feito_em: agora(90) });
  await enviar(db, c.cel, telefone(q, { feito_em: agora(60) }));
  await rpc(db, c.sst, "cam_salvar_gestores", [
    c.e1,
    null,
    { email: "substituto@um.test", telefone: "31900000002" },
  ]);
  assert.equal((await decidir(q, "negou_telefone", {}, c.substituto)).parado, true);
});

test("liberação por telefone antiga, que chega depois da decisão, não desfaz a decisão", async () => {
  const p = await chega("pneu_frente_motorista", { feito_em: agora(200) });
  await decidir(p, "corretiva", { quem_conserta: "oficina" });
  await enviar(db, c.cel, telefone(p, { feito_em: agora(100) }));
  const s = await situacao(db, p);
  assert.deepEqual([s.situacao, s.parado], ["conserto", true]);
});

test("o painel diz desde quando o checklist está ligado", async () => {
  const desde = async (de, empresa) => (await rpc(db, de, "cam_painel", [empresa])).ligado_em;
  assert.equal(await desde(c.ver, c.e1), dia());
  await db.query("update cam_config set ligado_em = $2 where empresa_id = $1", [c.e1, dia(-9)]);
  await rpc(db, c.sst, "cam_ligar", [c.e1, false, false]);
  await rpc(db, c.sst, "cam_ligar", [c.e1, true, false]);
  assert.equal(await desde(c.ver, c.e1), dia(-9)); // desligar e ligar de novo não muda o começo
  assert.equal(await desde(c.admin2, c.e2), null);
});

test("ligar: recusa sem gestor ou sem caminhão, e diz o que falta sem travar", async () => {
  const sst = c.sst;
  await rpc(db, sst, "cam_salvar_gestores", [c.e1, null, null]);
  // já estava ligado: mexer só nos avisos continua valendo, mesmo faltando o gestor
  await rpc(db, sst, "cam_ligar", [c.e1, true, false]);
  await rpc(db, sst, "cam_ligar", [c.e1, false, false]);
  await recusa(rpc(db, sst, "cam_ligar", [c.e1, true, true]), /Antes de ligar: Escolha o gestor/);
  await rpc(db, sst, "cam_salvar_gestores", [
    c.e1,
    { email: "GESTOR@um.test ", telefone: "31900000001" },
    null,
  ]);
  await rpc(db, sst, "cam_ligar", [c.e1, true, true]);
  const f = (await rpc(db, sst, "cam_cadastro", [c.e1])).faltas;
  assert.deepEqual(f, [
    {
      grave: false,
      tipo: "sem_substituto",
      caminhao_id: null,
      texto: "Escolha o substituto do gestor, com telefone.",
    },
    {
      grave: false,
      tipo: "sem_encarregado",
      caminhao_id: c.c2,
      texto: "Caminhão 2: falta o encarregado.",
    },
    {
      grave: false,
      tipo: "sem_ferramentas",
      caminhao_id: null,
      texto: "Marque as ferramentas que são do caminhão.",
    },
  ]);
  await rpc(db, sst, "cam_cancelar_aparelho", [c.cel, "perdeu"]);
  assert.deepEqual(
    (await rpc(db, sst, "cam_cadastro", [c.e1])).faltas
      .filter((x) => x.tipo === "sem_celular")
      .map((x) => x.texto),
    [
      "Caminhão 1: ninguém da equipe entrou pelo celular ainda.",
      "Caminhão 2: ninguém da equipe entrou pelo celular ainda.",
    ]
  );
  const daAna = await liberar(db, c.ana); // qualquer pessoa da equipe serve
  await db.query("update caminhao set placa = ' ' where id = $1", [c.c2]);
  await db.query("update funcionario set cpf = 'sem ' || left(id::text, 8) where id = any ($1)", [
    [c.pedro, c.ana, c.novato],
  ]);
  assert.deepEqual(
    (await rpc(db, sst, "cam_cadastro", [c.e1])).faltas
      .filter((x) => ["sem_celular", "sem_cpf", "sem_placa"].includes(x.tipo))
      .map((x) => [x.tipo, x.caminhao_id, x.texto]),
    [
      [
        "sem_placa",
        c.c2,
        "Caminhão 2: falta a placa. É por ela que a pessoa abre o caminhão no celular.",
      ],
      ["sem_celular", c.c2, "Caminhão 2: ninguém da equipe entrou pelo celular ainda."],
      ["sem_cpf", null, "Sem CPF certo no cadastro de funcionários: Ana da Turma, Pedro Operador."],
    ]
  );
  // o celular serve a qualquer um: chegou checklist do caminhão, alguém já está usando
  await enviar(db, daAna, await checklist(db, c.c2));
  const { faltas } = await rpc(db, sst, "cam_cadastro", [c.e1]);
  assert.equal(
    faltas.some((x) => x.tipo === "sem_celular"),
    false
  );
  for (const x of [c.c1, c.c2])
    await rpc(db, sst, "cam_salvar_ficha", [x, { apelido: "x", no_checklist: false }]);
  await rpc(db, sst, "cam_ligar", [c.e1, false, false]); // desligar sempre pode
  await recusa(rpc(db, sst, "cam_ligar", [c.e1, true, true]), /pelo menos um caminhão/);
});

test("quem saiu da empresa não recebe aviso, some do celular e deixa a vaga aberta no cadastro", async () => {
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), true, null]);
  await ferramentas(db, c);
  await rpc(db, c.sst, "cam_salvar_pessoas", [c.c1, equipe(c, ["dirige", "eletricista"])]);
  const p = await chega("freio", { feito_em: agora(60) });
  await enviar(db, c.cel, telefone(p, { feito_em: agora(50) }));
  await db.query("update funcionario set ativo = false where id = any ($1)", [[c.ze, c.joao]]);
  await db.query(
    "update usuario_empresa set ativo = false where usuario_email = $1 and empresa_id = $2",
    ["gestor@um.test", c.e1]
  );
  await limparFila(db);
  const q = await chega("cintos");
  await srv(db, "cam_avisos_tarde");
  const f = await fila(db);
  assert.deepEqual([...new Set(f.map((x) => x.telefone))], ["31900000002"]);
  // a ligação citava quem saiu: a confirmação passa para quem ainda decide, que também pode negar
  assert.match(
    f.map((x) => x.texto).join("\n"),
    /Confirme a liberação por telefone\. Caminhão 1, freio/
  );
  assert.equal((await decidir(p, "negou_telefone", {}, c.substituto)).parado, true);

  const b = await srv(db, "cam_baixar", [c.cel]);
  assert.deepEqual([b.gestor, b.substituto.nome], [null, "Sara Substituta"]);
  assert.deepEqual(
    b.caminhoes[0].equipe.map((x) => x.nome),
    ["Ana da Turma", "Pedro Operador"]
  );
  const painel = await rpc(db, c.sst, "cam_painel", [c.e1]);
  assert.deepEqual([painel.gestor, painel.caminhoes[0].ferramentas.eletricistas], [null, []]);
  assert.equal((await rpc(db, c.sst, "cam_ferramentas", [c.e1])).eletricistas, 0);

  const k = await rpc(db, c.sst, "cam_cadastro", [c.e1]);
  assert.equal(k.gestor.nome, "Gil Gestor"); // a tela ainda mostra quem trocar
  const falta = (tipo) => k.faltas.filter((x) => x.tipo === tipo).map((x) => x.texto);
  assert.deepEqual(falta("sem_gestor"), [
    "O gestor marcado não tem mais acesso ao SIGO. Escolha outro, com telefone.",
  ]);
  assert.deepEqual(falta("sem_substituto"), []);
  assert.deepEqual(falta("sem_encarregado"), [
    "Caminhão 1: falta o encarregado.",
    "Caminhão 2: falta o encarregado.",
  ]);
  assert.deepEqual(falta("sem_dirige"), [
    "Caminhão 1: falta quem dirige.",
    "Caminhão 2: falta quem dirige.",
  ]);
  assert.equal((await rpc(db, c.sst, "cam_testar_aviso", [c.e1])).enviados, 1);
  assert.equal((await situacao(db, q)).parado, true);
});

test("trocar só o telefone do gestor não passa a ligação dele para outra pessoa", async () => {
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), true, null]);
  const p = await chega("freio", { feito_em: agora(60) });
  await enviar(db, c.cel, telefone(p, { feito_em: agora(50) }));
  await rpc(db, c.sst, "cam_salvar_gestores", [
    c.e1,
    { email: "gestor@um.test", telefone: "31900000009" },
    { email: "substituto@um.test", telefone: "31900000002" },
  ]);
  await limparFila(db);
  await srv(db, "cam_avisos_tarde");
  assert.deepEqual(
    (await fila(db)).map((x) => x.telefone),
    ["31900000009"]
  );
  await recusa(decidir(p, "negou_telefone", {}, c.substituto), /Só Gil Gestor/);
});

test("telefone do encarregado: dois números no mesmo campo não servem, e o cadastro diz", async () => {
  await db.query(
    "update funcionario set telefone = '31 90000-0003 / 31 90000-0004' where id = $1",
    [c.ze]
  );
  const k = await rpc(db, c.sst, "cam_cadastro", [c.e1]);
  assert.deepEqual(
    k.faltas.filter((x) => x.tipo === "encarregado_sem_telefone").map((x) => x.texto),
    [
      "Caminhão 1: o encarregado está sem um telefone que sirva no cadastro (um número só, com DDD).",
    ]
  );
  assert.equal(k.funcionarios.find((x) => x.id === c.ze).tem_telefone, false);
});

test("cadastro: gestor e substituto diferentes, usuários da empresa, telefone com DDD; pessoas da empresa", async () => {
  const g = { email: "gestor@um.test", telefone: "31900000001" };
  await recusa(rpc(db, c.sst, "cam_salvar_gestores", [c.e1, g, { ...g }]), /pessoas diferentes/);
  await recusa(
    rpc(db, c.sst, "cam_salvar_gestores", [c.e1, { ...g, telefone: "90000001" }, null]),
    /telefone do gestor/
  );
  await recusa(
    rpc(db, c.sst, "cam_salvar_gestores", [c.e1, { ...g, email: "admin@dois.test" }, null]),
    /usuário ativo/
  );
  // trocar um pelo outro numa vez só
  await rpc(db, c.sst, "cam_salvar_gestores", [
    c.e1,
    { email: "substituto@um.test", telefone: "31900000002" },
    g,
  ]);
  assert.equal((await rpc(db, c.sst, "cam_cadastro", [c.e1])).gestor.nome, "Sara Substituta");

  await recusa(
    rpc(db, c.sst, "cam_salvar_pessoas", [
      c.c1,
      [
        { funcionario_id: c.ze, papeis: ["encarregado"] },
        { funcionario_id: c.ana, papeis: ["encarregado"] },
      ],
    ]),
    /um encarregado só/
  );
  await recusa(
    rpc(db, c.sst, "cam_salvar_pessoas", [c.c1, [{ funcionario_id: c.ze, papeis: ["dono"] }]]),
    /Papel desconhecido/
  );
  await rpc(db, c.sst, "cam_salvar_pessoas", [
    c.c1,
    [
      { funcionario_id: c.deFora, papeis: ["dirige"] },
      { funcionario_id: c.ana, papeis: ["dirige", "encarregado"] },
    ],
  ]);
  const p = (await rpc(db, c.sst, "cam_cadastro", [c.e1])).caminhoes.find(
    (x) => x.id === c.c1
  ).pessoas;
  assert.deepEqual(p, [
    { funcionario_id: c.ana, nome: "Ana da Turma", papeis: ["dirige", "encarregado"] },
  ]);

  await recusa(rpc(db, c.sst, "cam_salvar_ficha", [c.c1, { apelido: " " }]), /nome curto/);
  await recusa(
    rpc(db, c.sst, "cam_salvar_ficha", [c.c1, { apelido: "A", sem_uso: true }]),
    /por que/
  );
  await recusa(rpc(db, c.sst, "cam_salvar_ficha", [c.c9, { apelido: "A" }]), /outra empresa/);
});

test("a entrada: um link só para a equipe, e o nome e o CPF de alguém do cadastro", async () => {
  const link = (await rpc(db, c.sst, "cam_cadastro", [c.e1])).link;
  assert.match(link, /^[0-9a-f]{32}$/);
  const pedro = { link, nome: "pedro", cpf: c.cpf.pedro };
  const r = await entrar(db, pedro, "segredo do Pedro");
  assert.deepEqual([r.ok, r.pessoa], [true, { id: c.pedro, nome: "Pedro Operador" }]);
  // o mesmo link vale para todos; no mesmo celular, fica no nome de quem entrou por último
  const ana = await entrar(db, { link, nome: "Ana Turma", cpf: c.cpf.ana }, "segredo do Pedro");
  assert.deepEqual([ana.id === r.id, ana.pessoa.nome], [true, "Ana da Turma"]);
  assert.equal((await entrar(db, pedro, "outro celular")).ok, true);

  const nega = async (com) => {
    const { ok, ...resto } = await entrar(db, { ...pedro, ...com });
    assert.equal(ok, false);
    return resto;
  };
  assert.deepEqual(await nega({ link: "0".repeat(32) }), { motivo: "nao_existe" });
  assert.deepEqual(await nega({ link: undefined }), { motivo: "nao_existe" });
  assert.deepEqual(await nega({ cpf: c.cpf.deFora }), { motivo: "nao_achei" }); // de outra empresa
  assert.deepEqual(await nega({ cpf: "123" }), { motivo: "nao_achei" });
  // nome que não é o do CPF: só o primeiro nome sai daqui, para a tela perguntar
  assert.deepEqual(await nega({ nome: "Tião" }), { motivo: "nome", nome: "Pedro" });
  assert.equal((await entrar(db, { ...pedro, nome: "Tião", sou_eu: true })).ok, true);
  // o CPF sozinho não abre: sem nome, nem quem responde "sou eu" entra
  for (const nome of [undefined, "", " P. ", "12"])
    for (const sou_eu of [false, true])
      assert.deepEqual(await nega({ nome, sou_eu }), { motivo: "nao_achei" }, nome);

  await db.query("update funcionario set ativo = false where id = $1", [c.pedro]);
  assert.deepEqual(await nega({}), { motivo: "pessoa_inativa" });
  await rpc(db, c.sst, "cam_ligar", [c.e1, false, false]);
  assert.deepEqual(await nega({}), { motivo: "desligado" });
  assert.equal((await rpc(db, c.sst, "cam_cadastro", [c.e1])).link, null);
  await recusa(rpc(db, c.sst, "cam_link_trocar", [c.e1]), /Ligue o checklist/);
});

test("pela função: 60 erros de CPF ou de nome por link em uma hora, e quem acerta não conta", async () => {
  const portal = portalLocal(db, { comLimite: true });
  const pedir = async (acao, campos) => {
    const body = JSON.stringify({ acao, celular: novoId(), ...campos });
    const r = await (await portal("http://localhost/", { method: "POST", body })).json();
    return r.success ? "ok" : (r.motivo ?? r.codigo);
  };
  const pedro = { link: await linkDe(db, c.e1), nome: "Pedro", cpf: c.cpf.pedro };
  const tentar = (com) => pedir("entrar", { ...pedro, ...com });
  const errar = (vezes) =>
    Promise.all(Array.from({ length: vezes }, () => tentar({ cpf: cpf(77), sou_eu: true })));
  const celular = novoId();
  assert.equal(await tentar({ celular }), "ok");
  assert.equal(await tentar({ nome: "Tião" }), "nome");
  assert.deepEqual(await errar(58), Array(58).fill("nao_achei"));
  for (let i = 0; i < 3; i++) assert.equal(await tentar(), "ok"); // só cabe mais um erro
  assert.deepEqual(await errar(4), ["nao_achei", "LIMITE", "LIMITE", "LIMITE"]); // nem de uma vez só
  // acabou para todos: se o CPF certo entrasse, a resposta diria qual é
  assert.equal(await tentar(), "LIMITE");

  // quem já entrou trabalha, e o link novo começa do zero
  assert.equal(await pedir("baixar", { celular }), "ok");
  const link = await rpc(db, c.sst, "cam_link_trocar", [c.e1]);
  assert.equal(await tentar({ link }), "ok");
});

test("a recusa diz quando o celular ainda vale em outra empresa", async () => {
  await rpc(db, c.admin2, "cam_salvar_ficha", [c.c9, { apelido: "Outro" }]);
  const dois = { email: "admin@dois.test", telefone: "31911112222" };
  await rpc(db, c.admin2, "cam_salvar_gestores", [c.e2, dois, null]);
  await rpc(db, c.admin2, "cam_ligar", [c.e2, true, false]);
  const la = { link: await linkDe(db, c.e2), nome: "De Fora", cpf: c.cpf.deFora };
  const pedro = { link: await linkDe(db, c.e1), nome: "Pedro", cpf: c.cpf.pedro };
  const nega = async (com, segredo) => {
    const { ok, ...resto } = await entrar(db, { ...pedro, ...com }, segredo);
    assert.equal(ok, false);
    return resto;
  };
  const { id } = await entrar(db, la, "de lá");
  const outra = true;
  assert.deepEqual(await nega({ cpf: c.cpf.deFora }, "de lá"), { motivo: "nao_achei", outra });
  assert.deepEqual(await nega({ nome: "" }, "de lá"), { motivo: "nao_achei", outra });
  assert.deepEqual(await nega({ nome: "Tião" }, "de lá"), { motivo: "nome", nome: "Pedro", outra });
  // nestes dois a página já sabe o que fazer: esquecer o link, ou pedir de novo com outro segredo
  assert.deepEqual(await nega({ link: "0".repeat(32) }, "de lá"), { motivo: "nao_existe" });
  assert.deepEqual(await nega({}, "de lá"), { motivo: "de_novo" });
  await db.query("update funcionario set ativo = false where id = $1", [c.pedro]);
  assert.deepEqual(await nega({}, "de lá"), { motivo: "pessoa_inativa", outra });
  await rpc(db, c.sst, "cam_ligar", [c.e1, false, false]);
  assert.deepEqual(await nega({}, "de lá"), { motivo: "desligado", outra });

  // celular novo, ou o desta empresa: não há outra
  assert.deepEqual(await nega({}, "nunca vi"), { motivo: "desligado" });
  const { resumo } = await um(db, "select resumo from cam_aparelho where id = $1", [c.cel]);
  const daqui = await srv(db, "cam_aparelho_liberar", [{ ...pedro, resumo }]);
  assert.deepEqual(daqui, { ok: false, motivo: "desligado" });

  // o de lá que não vale mais: parado há 60 dias, com a pessoa desligada ou cancelado
  const parado =
    "update cam_aparelho set ultimo_contato = now() - interval '61 days' where id = $1";
  await db.query(parado, [id]);
  assert.deepEqual(await nega({}, "de lá"), { motivo: "desligado" });
  await entrar(db, la, "de lá também");
  await db.query("update funcionario set ativo = false where id = $1", [c.deFora]);
  assert.deepEqual(await nega({}, "de lá também"), { motivo: "desligado" });
  await db.query("update funcionario set ativo = true where id = $1", [c.deFora]);
  const cel = await entrar(db, la, "outro de lá");
  assert.deepEqual(await nega({}, "outro de lá"), { motivo: "desligado", outra });
  await rpc(db, c.admin2, "cam_cancelar_aparelho", [cel.id, "perdeu"]);
  assert.deepEqual(await nega({}, "outro de lá"), { motivo: "desligado" });
});

test("trocar o link: o antigo para de valer na hora, e o celular que já entrou continua", async () => {
  const velho = await linkDe(db, c.e1);
  const novo = await rpc(db, c.sst, "cam_link_trocar", [c.e1]);
  assert.match(novo, /^[0-9a-f]{32}$/);
  assert.notEqual(novo, velho);
  const ana = { nome: "Ana", cpf: c.cpf.ana };
  assert.equal((await entrar(db, { ...ana, link: velho })).motivo, "nao_existe");
  assert.equal((await entrar(db, { ...ana, link: novo })).ok, true);
  assert.equal((await srv(db, "cam_baixar", [c.cel])).caminhoes.length, 2);
  // celular cancelado: a pessoa entra de novo, mas com outro segredo
  const cel = await entrar(db, { ...ana, link: novo }, "celular da Ana");
  await rpc(db, c.sst, "cam_cancelar_aparelho", [cel.id, "perdeu"]);
  assert.equal((await entrar(db, { ...ana, link: novo }, "celular da Ana")).motivo, "de_novo");
});

test("quem saiu e voltou tem dois cadastros com o mesmo CPF: vale o ativo", async () => {
  await db.query("update funcionario set ativo = false where id = $1", [c.pedro]);
  const { id } = await um(
    db,
    "insert into funcionario (empresa_id, nome_completo, cpf) values ($1, 'Pedro Operador', $2) returning id",
    [c.e1, c.cpf.pedro]
  );
  const r = await entrar(db, { link: await linkDe(db, c.e1), nome: "Pedro", cpf: c.cpf.pedro });
  assert.equal(r.pessoa.id, id);
  // o celular com a lista antiga manda o número do cadastro velho: é a mesma pessoa, e o CPF é dela
  const k = await checklist(db, c.c1, {
    feito_por: { id: c.pedro, nome: "Tião", cpf: c.cpf.pedro },
  });
  await enviar(db, c.cel, k);
  const v = await rpc(db, c.ver, "cam_checklist_ver", [k.id]);
  assert.deepEqual([v.feito_por_id, v.cpf_confere, v.cpf_de], [id, true, null]);
});

test("8 da manhã: falta o checklist ou falta o munck, uma mensagem por pessoa, sem repetir", async () => {
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), true, null]); // vale também se o teste rodar no fim de semana
  assert.equal(await srv(db, "cam_avisos_manha"), 2);
  let f = await fila(db);
  assert.deepEqual(f.map((x) => x.telefone).sort(), ["31900000001", "31900000003"]);
  const gestor = () => f.find((x) => x.telefone === "31900000001").texto;
  assert.match(
    gestor(),
    new RegExp(
      `^Caminhões, ${br(dia())}, 8h:\nCaminhão 1: checklist não chegou, pode estar sem internet\nCaminhão 2: checklist não chegou`
    )
  );
  assert.ok(!/Caminhão 2/.test(f.find((x) => x.telefone === "31900000003").texto));
  assert.equal(await srv(db, "cam_avisos_manha"), 0);

  await limparFila(db);
  await enviar(db, c.cel, [
    await checklist(db, c.c1, { opera_tambem: false }),
    await checklist(db, c.c2),
  ]);
  await srv(db, "cam_avisos_manha");
  f = await fila(db);
  assert.match(gestor(), /8h:\nCaminhão 1: munck e cesto sem conferir\n/);
  assert.ok(!/Caminhão 2/.test(gestor()));

  // com ferramentas na lista, continua uma linha por caminhão
  await limparFila(db);
  await ferramentas(db, c);
  await srv(db, "cam_avisos_manha");
  f = await fila(db);
  assert.match(
    gestor(),
    /8h:\nCaminhão 1: munck e cesto e ferramentas sem conferir\nCaminhão 2: ferramentas sem conferir\nEmpresa Um/
  );
  await db.query("update cam_ferramenta set ativo = false where empresa_id = $1", [c.e1]);

  await limparFila(db);
  await enviar(
    db,
    c.cel,
    await checklist(db, c.c1, { parte: "operador", km: null, feito_por: { id: c.pedro } })
  );
  assert.equal(await srv(db, "cam_avisos_manha"), 0);
});

test("8 da manhã: encarregado que também é o substituto recebe; muitos caminhões cabem até o fim da linha", async () => {
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), true, null]);
  await db.query("update funcionario set telefone = '31900000002' where id = $1", [c.ze]);
  await srv(db, "cam_avisos_manha");
  assert.deepEqual((await fila(db)).map((x) => x.telefone).sort(), ["31900000001", "31900000002"]);

  await limparFila(db);
  for (let i = 3; i <= 40; i++) {
    const { id } = await um(
      db,
      "insert into caminhao (empresa_id, placa, modelo) values ($1, $2, 'M') returning id",
      [c.e1, `X${i}`]
    );
    await rpc(db, c.sst, "cam_salvar_ficha", [id, { apelido: `Caminhão ${i}` }]);
  }
  await srv(db, "cam_avisos_manha");
  const { texto } = (await fila(db)).find((x) => x.telefone === "31900000001");
  const linhas = texto.split("\n");
  const [, resto] = linhas.at(-2).match(/^e mais (\d+) na lista\.$/);
  const caminhoes = linhas.slice(1, -2);
  assert.equal(caminhoes.length + Number(resto), 40);
  for (const l of caminhoes)
    assert.match(l, /^Caminhão \d+: checklist não chegou, pode estar sem internet$/);
  assert.ok(texto.length <= 1500);
});

test("8 da manhã: não cobra dia sem trabalho, caminhão parado, sem uso, nem empresa desligada", async () => {
  await ferramentas(db, c);
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), false, "feriado"]);
  assert.equal(await srv(db, "cam_avisos_manha"), 0);
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), true, null]);
  await chega("pneu_frente_motorista");
  await rpc(db, c.sst, "cam_salvar_ficha", [
    c.c2,
    { apelido: "Caminhão 2", sem_uso: true, sem_uso_motivo: "na oficina" },
  ]);
  await limparFila(db);
  assert.equal(await srv(db, "cam_avisos_manha"), 0);
  await rpc(db, c.sst, "cam_salvar_ficha", [c.c2, { apelido: "Caminhão 2" }]);
  await rpc(db, c.sst, "cam_ligar", [c.e1, true, false]); // ligado sem avisos
  assert.equal(await srv(db, "cam_avisos_manha"), 0);
  // começou e não terminou conta como não feito
  await rpc(db, c.sst, "cam_ligar", [c.e1, true, true]);
  await enviar(db, c.cel, await checklist(db, c.c2, { terminado: false, resposta: null }));
  assert.equal(await srv(db, "cam_avisos_manha"), 1);
});

test("feriado nacional não é dia de trabalho, a não ser que a empresa trabalhe nele", async () => {
  const trabalha = async (d) =>
    (await um(db, "select public._cam_dia_de_trabalho($1, $2) as t", [c.e1, d])).t;
  const santas = [
    "2024-03-29",
    "2025-04-18",
    "2026-04-03",
    "2027-03-26",
    "2028-04-14",
    "2030-04-19",
  ];
  for (const d of [...santas, "2026-11-20", "2026-12-25", "2027-01-01"])
    assert.equal(await trabalha(d), false, d);
  // a véspera de Natal, o Carnaval e o Corpus Christi não são feriado nacional
  for (const d of ["2026-12-24", "2027-02-09", "2027-05-27"])
    assert.equal(await trabalha(d), true, d);
  const natal = (vale) => rpc(db, c.sst, "cam_marcar_dia", [c.e1, "2030-12-25", vale, null]);
  await natal(true);
  assert.equal(await trabalha("2030-12-25"), true);
  await natal(null);
  assert.equal(await trabalha("2030-12-25"), false);
  const { feriados } = await rpc(db, c.sst, "cam_cadastro", [c.e1]);
  assert.ok(feriados.length >= 10 && feriados.every((d) => /^\d{4}(-\d\d){2}$/.test(d)), feriados);
});

test("fim da tarde: o gestor recebe o que espera por ele; o substituto, só a ligação que ele atendeu", async () => {
  await rpc(db, c.sst, "cam_marcar_dia", [c.e1, dia(), true, null]);
  assert.equal(await srv(db, "cam_avisos_tarde"), 0); // sem pendência, sem mensagem
  await chega("tacografo", { texto: "Não marca" });
  const venc = await chega("extintor_triangulo_macaco");
  const amanha = await chega("combustivel_oleo_agua");
  await decidir(venc, "programada", { data_limite: dia(1) });
  await decidir(amanha, "programada", { data_limite: dia(1) });
  await noPassado(db, "update cam_decisao set data_limite = $2 where problema_id = $1", [
    venc,
    dia(-2),
  ]);
  const tel = await chega("pneu_frente_motorista", { feito_em: agora(50) }, c.c2);
  await enviar(db, c.cel, telefone(tel, { quem: "substituto" }));
  const f = await ferramentas(db, c);
  await enviar(db, c.cel, [
    vistoria(c.c1, {
      [f.Cones]: { resposta: "falta", faltam: 3 },
      [f["Escada de extensão"]]: "falta",
    }),
    await checklist(db, c.c1, { feito_por: { id: c.novato } }),
    { id: novoId(), tipo: "sei_la", dados: {} },
  ]);
  await limparFila(db);
  assert.equal(await srv(db, "cam_avisos_tarde"), 2);
  const mandou = await fila(db);
  const g = mandou.find((x) => x.telefone === "31900000001").texto;
  for (const r of [
    /Falta decidir\. Caminhão 1, tacógrafo: Não marca/,
    new RegExp(`Passou da data \\(${br(dia(-2))}\\)`),
    /Vence amanhã\. Caminhão 1, combustível/,
    /Ferramentas, Caminhão 1: faltam 2\./,
    /sem estar na lista\. Caminhão 1, Novato/,
    /CPF digitado não confere\. Caminhão 1, Novato/,
    /1 registro\(s\) separado/,
    /ver=irregular/,
  ])
    assert.match(g, r);
  assert.ok(!/telefone/.test(g)); // quem confirma é o substituto
  const s = mandou.find((x) => x.telefone === "31900000002").texto;
  assert.match(s, /Confirme a liberação por telefone\. Caminhão 2/);
  assert.ok(!/Falta decidir/.test(s));
  assert.equal(await srv(db, "cam_avisos_tarde"), 0);
});

test("mensagem de teste: chega aos dois, no máximo uma a cada 5 minutos, mesmo com os avisos desligados", async () => {
  await rpc(db, c.sst, "cam_ligar", [c.e1, false, false]);
  assert.deepEqual(await rpc(db, c.sst, "cam_testar_aviso", [c.e1]), {
    enviados: 2,
    espera: false,
  });
  const repetida = await rpc(db, c.sst, "cam_testar_aviso", [c.e1]);
  assert.equal(repetida.espera, repetida.enviados === 0);
  assert.ok([0, 2].includes(repetida.enviados)); // 2 só se virou a janela de 5 minutos no meio
});

test("mês: dias, problemas e horas parado sem contar em dobro dois defeitos ao mesmo tempo", async () => {
  const hoje0 = new Date(haDias(0, 0)).getTime();
  const horas = Math.min(3, (Date.now() - hoje0) / 3600e3 - 0.2); // cabe no dia de hoje, a qualquer hora
  const a = await chega("pneu_frente_motorista", { feito_em: agora(horas * 60) });
  const b = await chega("freio", { feito_em: agora(horas * 60) });
  await enviar(db, c.cel, await checklist(db, c.c1));
  const r = await rpc(db, c.ver, "cam_relatorio_mes", [c.e1, dia()]);
  const x = r.caminhoes.find((y) => y.id === c.c1);
  assert.ok(
    Math.abs(x.horas_parado.caminhao - horas) < 0.2,
    `${x.horas_parado.caminhao} h para ${horas} h`
  );
  assert.deepEqual([x.feitos, x.problemas, x.rodou], [1, 2, 0]);
  assert.deepEqual(
    r.pessoas.map((p) => [p.nome, p.feitos, p.minutos, p.problemas]),
    [["João Motorista", 1, 5, 2]]
  );
  await consertar(a);
  await consertar(b);
  assert.equal(
    (await rpc(db, c.ver, "cam_relatorio_mes", [c.e1, dia()])).caminhoes[0].horas_parado.munck,
    undefined
  );
});

test("mês: KM digitada errada não entra na média", async () => {
  const dia = (n, km) =>
    checklist(db, c.c1, {
      inicio: agora(n),
      km,
      km_confirmada: true,
      abastecimento: { litros: 60, encheu: true },
    });
  await enviar(db, c.cel, [
    await dia(500, 10000),
    await dia(400, 10300),
    await dia(300, 106000), // um algarismo a mais
    await dia(200, 10600),
    await dia(100, 10900),
  ]);
  const mes = await rpc(db, c.ver, "cam_relatorio_mes", [c.e1, agora(100).slice(0, 10)]);
  const c1 = mes.caminhoes.find((x) => x.id === c.c1);
  assert.equal(c1.media, 5);
  assert.ok(c1.abastecimentos.some((a) => a.media > 1000)); // continua na lista, para o escritório acertar
});

test("fotos: bucket privado; só lê quem é da empresa e tem a permissão; ninguém envia, troca ou apaga", async () => {
  const b = await um(
    db,
    "select public, file_size_limit::int as tam from storage.buckets where id = 'campo-arquivos'"
  );
  assert.deepEqual(b, { public: false, tam: 2097152 });
  await db.query("insert into storage.objects (bucket_id, name) values ('campo-arquivos', $1)", [
    `${c.e1}/2026/12/a.jpg`,
  ]);
  const como = async (claims, sql) => {
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)]);
    await db.query("set role authenticated");
    try {
      return (await db.query(sql, sql.includes("$1") ? [`${c.e1}/2026/12/b.jpg`] : [])).rows;
    } finally {
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims', '', false)");
    }
  };
  const ler = `select 1 from storage.objects where bucket_id = 'campo-arquivos' and name like '${c.e1}%'`;
  assert.equal((await como(c.ver, ler)).length, 1);
  assert.equal((await como(c.nada, ler)).length, 0);
  assert.equal((await como(c.admin2, ler)).length, 0);
  await recusa(
    como(
      c.admin,
      "insert into storage.objects (bucket_id, name) values ('campo-arquivos', $1) returning 1"
    ),
    /row-level security/
  );
  assert.equal(
    (
      await como(
        c.admin,
        "update storage.objects set name = 'x' where bucket_id = 'campo-arquivos' returning 1"
      )
    ).length,
    0
  );
  assert.equal(
    (
      await como(
        c.admin,
        "delete from storage.objects where bucket_id = 'campo-arquivos' returning 1"
      )
    ).length,
    0
  );
});

test("tarefas agendadas: três, e a empresa com erro não derruba a outra", async () => {
  const j = await todos(db, "select jobname, schedule from cron.job order by 1");
  assert.deepEqual(j, [
    { jobname: "cam_avisos_manha", schedule: "2 11 * * *" },
    { jobname: "cam_avisos_tarde", schedule: "10 20 * * *" },
    { jobname: "cam_controles", schedule: "30 9 * * *" },
  ]);
  await recusa(rpc(db, c.admin, "cam_avisos_manha"), /permission denied/);

  await rpc(db, c.admin2, "cam_salvar_ficha", [c.c9, { apelido: "Outro" }]);
  await rpc(db, c.admin2, "cam_salvar_gestores", [
    c.e2,
    { email: "admin@dois.test", telefone: "31911112222" },
    null,
  ]);
  await rpc(db, c.admin2, "cam_ligar", [c.e2, true, true]);
  for (const x of [c.sst, c.admin2])
    await rpc(db, x, "cam_marcar_dia", [x.app_metadata.empresa_id, dia(), true, null]);
  await db.exec(`
    alter function public._cam_avisos_manha_empresa(uuid) rename to _cam_original;
    create function public._cam_avisos_manha_empresa(p uuid) returns integer language plpgsql as $$
    begin
      if p = '${c.e1}' then raise exception 'erro de teste'; end if;
      return public._cam_original(p);
    end $$;`);
  assert.equal(await srv(db, "cam_avisos_manha"), 1);
  assert.deepEqual(
    (await fila(db)).map((x) => x.telefone),
    ["31911112222"]
  );
  await rpc(db, c.admin2, "cam_ligar", [c.e2, false, false]);
  await recusa(srv(db, "cam_avisos_manha"), /falhou em todas as 1 empresas.*erro de teste/);
});
