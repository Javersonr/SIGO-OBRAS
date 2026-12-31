// 0196, o que chega do celular: checklist, problema, "piorou", telefone, fotos e KM. As ferramentas: t0196-ferramentas.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { cpfCerto, mesmoNome } from "../../../apps/web/src/campo/nucleo/pessoa.js";
import {
  agora,
  cenario,
  checklist,
  cpf,
  entrar,
  enviar,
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
  reaplicar,
  recusa,
  registro,
  rpc,
  sha,
  situacao,
  srv,
  telefone,
  todos,
  um,
  vistoria,
} from "./banco.mjs";

const db = await novoBanco();
await reaplicar(db); // aplicar de novo não pode quebrar
let c;
beforeEach(async () => {
  c = await cenario(db);
  await limparFila(db);
});
after(() => db.close());

const verProblema = (id) => rpc(db, c.gestor, "cam_problema_ver", [id]);
const irregular = () => rpc(db, c.gestor, "cam_irregular", [c.e1]);
const textoPara = async (fone) => (await fila(db)).find((x) => x.telefone === fone)?.texto;

test("tabelas fechadas para a API, com RLS; função do servidor recusa usuário", async () => {
  const t = await todos(
    db,
    `select c.relname, c.relrowsecurity as rls,
            has_table_privilege('authenticated', c.oid, 'select,insert,update,delete') as aberta,
            has_table_privilege('anon', c.oid, 'select,insert,update,delete') as aberta_anon
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'cam\\_%'`
  );
  assert.equal(t.length, 36); // 25 da 0196, 5 da 0199, 3 da 0207 e 3 da 0211
  for (const x of t)
    assert.deepEqual([x.rls, x.aberta, x.aberta_anon], [true, false, false], x.relname);

  const f = await todos(
    db,
    `select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
            has_function_privilege('authenticated', p.oid, 'execute') as usuario
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and (p.proname like 'cam\\_%' or p.proname like '\\_cam\\_%')`
  );
  assert.deepEqual(
    f.filter((x) => x.anon),
    []
  );
  assert.deepEqual(
    f
      .filter((x) => x.usuario)
      .map((x) => x.proname)
      .sort(),
    [
      "cam_abastecimento_acertar",
      "cam_cadastro",
      "cam_cancelar_aparelho",
      "cam_checklist_ver",
      "cam_decidir",
      "cam_documento_lancar",
      "cam_documento_registrar",
      "cam_documentos",
      "cam_envio_decidir",
      "cam_equipamento_salvar",
      "cam_equipe_salvar",
      "cam_ferramenta_resolver",
      "cam_ferramentas",
      "cam_ferramentas_do_sigo",
      "cam_ferramentas_regra",
      "cam_ferramentas_salvar",
      "cam_guia_ver",
      "cam_guias",
      "cam_guias_ligar",
      "cam_irregular",
      "cam_laudo_anotar",
      "cam_laudo_ver",
      "cam_laudos",
      "cam_ligar",
      "cam_link_trocar",
      "cam_manutencao_anexar",
      "cam_manutencao_cancelar",
      "cam_manutencao_enviar",
      "cam_manutencao_laudos",
      "cam_manutencao_voltou",
      "cam_manutencoes",
      "cam_marcar_dia",
      "cam_painel",
      "cam_pode_ver_arquivos",
      "cam_problema_ver",
      "cam_registrar_conserto",
      "cam_relatorio_mes",
      "cam_salvar_ficha",
      "cam_salvar_gestores",
      "cam_salvar_pessoas",
      "cam_testar_aviso",
      "cam_vistoria_ver",
    ]
  );
  await recusa(rpc(db, c.admin, "cam_receber", [c.cel, 0, []]), /permission denied/);
});

test("o modelo: 26 itens, todos com dica curta e defeito pronto; os que impedem só aceitam corretiva", async () => {
  const m = await um(db, "select itens from public.cam_checklist_modelo where versao = 1");
  assert.equal(m.itens.length, 26);
  assert.equal(new Set(m.itens.map((i) => i.chave)).size, 26);
  for (const i of m.itens) {
    assert.ok(i.dica.length > 10 && i.dica.length <= 56, i.dica);
    assert.ok(i.defeitos.length >= 2 && i.defeitos.length <= 6, i.chave);
    for (const d of i.defeitos) assert.ok(d.split(" ").length <= 5, `${i.chave}: ${d}`);
    assert.ok(i.nome.length <= 34, i.nome);
    if (i.para) assert.equal(i.so_corretiva, true, i.chave);
  }
  assert.deepEqual(
    m.itens.filter((i) => i.para && i.area === "caminhao").map((i) => i.chave),
    [
      "pneu_frente_motorista",
      "lado_motorista",
      "pneus_tras_motorista",
      "luz_freio_setas",
      "pneus_tras_passageiro",
      "lado_passageiro",
      "pneu_frente_passageiro",
      "vazamento_chao",
      "braco_recolhido",
      "cintos",
      "freio",
      "direcao_vidro_espelho",
    ]
  );
  assert.equal(m.itens.filter((i) => i.area === "munck").length, 6);
  assert.deepEqual(
    m.itens.filter((i) => i.area === "escada").map((i) => [i.chave, i.para, i.quando]),
    [["escada_caminhao", true, "escada"]]
  );
  assert.deepEqual(
    m.itens.filter((i) => i.pergunta).map((i) => i.chave),
    ["farois_lanternas", "limpador_buzina_re"]
  );
  // as fotos que o dono pediu saem no toque da resposta: frente, lados, traseira, munck, pneus, estepe, cintos, banheiro
  const comFoto = m.itens.filter((i) => i.foto);
  assert.equal(comFoto.length, 20);
  assert.ok(comFoto.every((i) => i.foto === true));
  assert.ok(m.itens.filter((i) => i.grupo !== "cabine").every((i) => i.foto));
  assert.deepEqual(
    comFoto.filter((i) => i.grupo === "cabine").map((i) => i.chave),
    ["cintos"]
  );
});

test("o celular baixa só o que é da empresa dele, sem CPF", async () => {
  const b = await srv(db, "cam_baixar", [c.cel]);
  assert.deepEqual(
    b.caminhoes.map((x) => x.apelido),
    ["Caminhão 1", "Caminhão 2"]
  );
  assert.deepEqual(
    b.caminhoes[0].equipe.map((x) => [x.nome, x.papeis]),
    [
      ["Ana da Turma", ["turma"]],
      ["João Motorista", ["dirige"]],
      ["Pedro Operador", ["opera", "turma"]],
      ["Zé Encarregado", ["encarregado"]],
    ]
  );
  // para reconhecer a equipe sem internet: 3 letras do resumo, e a mesma conta da página
  const [, joao, pedro] = b.caminhoes[0].equipe;
  assert.equal(joao.confere, sha(`${c.joao}:${c.cpf.joao}`).slice(0, 3));
  assert.equal(pedro.confere, sha(`${c.pedro}:${c.cpf.pedro}`).slice(0, 3));
  assert.ok(!JSON.stringify(b).includes(c.cpf.joao.slice(0, 9)));
  assert.equal(b.gestor.nome, "Gil Gestor");
  assert.equal(b.gestor.telefone, "31900000001");
  assert.equal(b.modelo.versao, 1);
  assert.ok(!/cpf|gestor@um/i.test(JSON.stringify(b)));
  await rpc(db, c.sst, "cam_ligar", [c.e1, false, false]);
  assert.equal((await srv(db, "cam_baixar", [c.cel])).desligado, true);
});

test("checklist todo bom: entra uma vez só, atualiza a KM e aparece no painel", async () => {
  const k = await checklist(db, c.c1);
  const r1 = await enviar(db, c.cel, k);
  assert.deepEqual(r1.registros, [{ id: k.id, ok: true }]);
  const r2 = await enviar(db, c.cel, k);
  assert.deepEqual(r2.registros, [{ id: k.id, ok: true, repetido: true }]);
  assert.equal(
    (await um(db, "select count(*)::int as n from cam_checklist where caminhao_id = $1", [c.c1])).n,
    1
  );
  assert.equal(
    Number((await um(db, "select km_atual from caminhao where id = $1", [c.c1])).km_atual),
    1010
  );
  assert.equal((await fila(db)).length, 0);

  const p = await rpc(db, c.ver, "cam_painel", [c.e1]);
  const x = p.caminhoes.find((y) => y.id === c.c1).checklists[0];
  assert.deepEqual(
    [x.por, x.resposta, x.opera_tambem, x.fora_da_lista, x.terminado],
    ["João Motorista", "pode_sair", true, false, true]
  );
  const d = await rpc(db, c.ver, "cam_checklist_ver", [k.id]);
  assert.equal(d.itens.length, 26);
  assert.equal(
    d.itens[1].pergunta,
    "Pneu da frente, lado do motorista: cheio, sem corte, porcas firmes"
  );
  assert.equal(d.itens[25].chave, "munck_aterramento");
  assert.equal(d.abastecimento, null);
});

test("o mesmo número vindo do celular de outra empresa é recusado e não vaza nada", async () => {
  const k = await checklist(db, c.c1);
  await enviar(db, c.cel, k);
  await rpc(db, c.admin2, "cam_salvar_ficha", [c.c9, { apelido: "Outro" }]);
  await rpc(db, c.admin2, "cam_salvar_gestores", [
    c.e2,
    { email: "admin@dois.test", telefone: "31911112222" },
    null,
  ]);
  await rpc(db, c.admin2, "cam_ligar", [c.e2, true, false]);
  const outro = await liberar(db, c.deFora);
  const r = await enviar(db, outro, k);
  assert.deepEqual(r.registros, [{ id: k.id, ok: false, motivo: "numero_repetido" }]);
  // e caminhão de outra empresa não entra: fica separado
  const r2 = await enviar(db, outro, problema(c.c1, "pneu_frente_motorista"));
  assert.equal(r2.registros[0].separado, "nao_entendido");
  assert.equal(
    (await um(db, "select count(*)::int as n from cam_problema where caminhao_id = $1", [c.c1])).n,
    0
  );
});

test("defeito que impede: para o caminhão e avisa gestor, substituto e encarregado, uma vez cada", async () => {
  const p = problema(c.c1, "pneu_frente_motorista", { texto: "Careca" });
  const r = await enviar(db, c.cel, p);
  assert.deepEqual(r.avisos[p.id].para.sort(), ["encarregado", "gestor", "substituto"]);
  assert.equal(r.caminhoes[0].parado.caminhao, true);
  assert.equal(r.caminhoes[0].problemas[0].situacao, "decidir");
  const f = await fila(db);
  assert.deepEqual(f.map((x) => x.telefone).sort(), ["31900000001", "31900000002", "31900000003"]);
  const gestor = f.find((x) => x.telefone === "31900000001").texto;
  assert.match(
    gestor,
    /^Caminhão 1: parado\.\nPneu da frente, lado do motorista: Careca\. Visto por João Motorista, hoje às \d+:\d\d\.\nToque para decidir: https:/
  );
  const ze = f.find((x) => x.telefone === "31900000003");
  assert.ok(!/Toque para decidir/.test(ze.texto));
  assert.equal(ze.usuario_email, `funcionario:${c.ze}`);
  assert.ok(
    f.every((x) => x.texto.length <= 1500 && x.texto.endsWith("Empresa Um, pelo SIGO Obras"))
  );
  assert.equal((await um(db, "select count(*)::int as n from net.chamada")).n > 0, true);
  // chegou de novo: não avisa de novo
  await enviar(db, c.cel, p);
  assert.equal((await fila(db)).length, 3);
});

test("defeito do munck para só o munck; o que não impede não para nada nem avisa na hora", async () => {
  const m = problema(c.c1, "munck_oleo_mangueiras", { texto: "Vazando" });
  const e = problema(c.c1, "extintor_triangulo_macaco", { texto: "Extintor vencido ou vazio" });
  const r = await enviar(db, c.cel, [m, e]);
  assert.deepEqual(r.caminhoes[0].parado, {
    caminhao: false,
    munck: true,
    escada: false,
    cesto: false,
    escada_mao: false,
  });
  assert.deepEqual(Object.keys(r.avisos), [m.id]);
  assert.match((await fila(db))[0].texto, /^Caminhão 1: munck e cesto parados\./);
  assert.equal((await situacao(db, e.id)).situacao, "decidir");
});

test("farol queimado só impede se vai rodar de noite ou na chuva", async () => {
  const dia = problema(c.c1, "farois_lanternas", { noite_ou_chuva: false });
  const noite = problema(c.c2, "farois_lanternas", { noite_ou_chuva: true });
  const r = await enviar(db, c.cel, [dia, noite]);
  assert.equal((await situacao(db, dia.id)).parado, false);
  const s = await situacao(db, noite.id);
  assert.deepEqual([s.parado, s.exige_motivo], [true, true]);
  assert.deepEqual(Object.keys(r.avisos), [noite.id]);
});

test("outra coisa: foto, áudio e 'dá para rodar?'", async () => {
  const a = problema(c.c1, null, {
    origem: "avulso",
    texto: null,
    da_para_usar: false,
    arquivos: [
      { id: novoId(), ponto: "dano", n: 1, sha256: sha("foto") },
      { id: novoId(), ponto: "audio", n: 1, sha256: sha("voz") },
    ],
  });
  const b = problema(c.c1, null, { origem: "foto_dano", texto: "", da_para_usar: true });
  await enviar(db, c.cel, [a, b]);
  const pa = await um(db, "select titulo, texto, area, para from cam_problema where id = $1", [
    a.id,
  ]);
  assert.deepEqual(pa, {
    titulo: "Outra coisa",
    texto: "Falou no áudio",
    area: "caminhao",
    para: true,
  });
  const pb = await um(db, "select texto, para from cam_problema where id = $1", [b.id]);
  assert.deepEqual(pb, { texto: "Sem descrição", para: false });
  const arq = (await rpc(db, c.gestor, "cam_problema_ver", [a.id])).arquivos;
  assert.deepEqual(
    arq.map((x) => [x.ponto, x.ref]),
    [
      ["audio", null],
      ["dano", null],
    ]
  );
});

test("o problema viaja antes do checklist; se vier depois ou não vier, nada se perde nem dobra", async () => {
  const p = problema(c.c1, "freio", { texto: "Não segura" });
  const k = await checklist(
    db,
    c.c1,
    { resposta: "nao_saia" },
    {
      freio: { resposta: "problema", problema_id: p.id, texto: "Não segura" },
    }
  );
  // checklist primeiro
  await enviar(db, c.cel, k);
  assert.equal(
    (await um(db, "select texto from cam_problema where id = $1", [p.id])).texto,
    "Não segura"
  );
  p.dados.arquivos = [{ id: novoId(), ponto: "dano", n: 1, sha256: sha("f") }];
  const r = await enviar(db, c.cel, p);
  assert.deepEqual(r.registros, [{ id: p.id, ok: true }]);
  assert.equal(
    (await um(db, "select count(*)::int as n from cam_problema where caminhao_id = $1", [c.c1])).n,
    1
  );
  assert.equal(
    (await um(db, "select count(*)::int as n from cam_arquivo where registro_id = $1", [p.id])).n,
    1
  );
  assert.equal((await fila(db)).length, 3);
});

test("um registro que não dá para entender fica separado, e os outros do mesmo envio entram", async () => {
  const ruim = problema(c.c1, "item_que_nao_existe", {
    arquivos: [{ id: novoId(), ponto: "dano", n: 1, sha256: sha("x") }],
  });
  const data = problema(c.c1, "pneu_frente_motorista", { feito_em: "ontem de manhã" });
  const tipo = { id: novoId(), tipo: "invencao", dados: { caminhao_id: c.c1 } };
  const semNumero = { id: "abc", tipo: "problema", dados: {} };
  const bom = problema(c.c1, "cintos");
  const r = await enviar(db, c.cel, [ruim, data, tipo, semNumero, bom]);
  assert.deepEqual(
    r.registros.map((x) => [x.ok, x.separado ?? x.motivo ?? null]),
    [
      [true, "nao_entendido"],
      [true, "nao_entendido"],
      [true, "nao_entendido"],
      [false, "sem_numero"],
      [true, null],
    ]
  );
  const s = (await rpc(db, c.gestor, "cam_irregular", [c.e1])).separados;
  assert.equal(s.length, 3);
  assert.match(s[0].erro, /item desconhecido/);
  assert.equal(s[0].arquivos.length, 1);
  assert.equal(s[0].celular_de, "João Motorista");
});

test("data sem fim e número que não é número ficam separados, e não estragam a tela de ninguém", async () => {
  const f = await ferramentas(db, c);
  const infinito = vistoria(c.c1, { [f.Cones]: "quebrada" });
  Object.assign(infinito.dados, { inicio: "-infinity", fim: null });
  const nan = (campo) => checklist(db, c.c1, campo);
  const r = await enviar(db, c.cel, [
    infinito,
    problema(c.c1, "freio", { feito_em: "-infinity" }),
    problema(c.c1, "freio", { km: "NaN" }),
    await nan({ km: "NaN" }),
    await nan({ abastecimento: { litros: "NaN", encheu: true } }),
    await nan({ abastecimento: { litros: 10, encheu: true, media: "NaN" } }),
  ]);
  assert.deepEqual([...new Set(r.registros.map((x) => x.separado))], ["nao_entendido"]);
  assert.equal((await irregular()).separados.length, 6);
  assert.equal(
    Number((await um(db, "select km_atual from caminhao where id = $1", [c.c1])).km_atual),
    1000
  );
});

test("foto com a hora errada entra sem a hora, e não segura os outros registros", async () => {
  const foto = (tirada_em) => [
    { id: novoId(), ponto: "dano", n: 1, sha256: sha(tirada_em), tirada_em },
  ];
  const bom = problema(c.c1, "freio", { arquivos: foto("lixo") });
  const ruim = problema(c.c1, "item_que_nao_existe", { arquivos: foto("infinity") });
  const r = await enviar(db, c.cel, [bom, ruim]);
  assert.deepEqual(
    r.registros.map((x) => x.separado ?? null),
    [null, "nao_entendido"]
  );
  assert.deepEqual(
    (
      await todos(db, "select tirada_em, motivo from cam_arquivo where empresa_id = $1", [c.e1])
    ).map((x) => [x.tirada_em, x.motivo]),
    [
      [null, null],
      [null, null],
    ]
  );
});

test("a lista de registros tem de ser uma lista, e curta", async () => {
  await recusa(srv(db, "cam_receber", [c.cel, 0, { a: 1 }]), /lista de registros/);
  await recusa(
    srv(db, "cam_receber", [c.cel, 0, Array.from({ length: 101 }, () => ({}))]),
    /lista de registros/
  );
  await recusa(srv(db, "cam_receber", [novoId(), 0, []]), /celular não encontrado/);
});

test("celular cancelado: o que foi feito antes entra; o de depois espera o gestor", async () => {
  await rpc(db, c.sst, "cam_cancelar_aparelho", [c.cel, "perdeu o celular"]);
  const antes = problema(c.c1, "pneu_frente_motorista", { feito_em: agora(60) });
  await noPassado(
    db,
    "update cam_aparelho set cancelado_em = now() - interval '30 minutes' where id = $1",
    [c.cel]
  );
  const depois = problema(c.c1, "freio", { feito_em: agora(10) });
  const r = await enviar(db, c.cel, [antes, depois]);
  assert.deepEqual(
    r.registros.map((x) => x.separado ?? null),
    [null, "celular_cancelado"]
  );
  assert.equal(
    (await um(db, "select count(*)::int as n from cam_problema where id = $1", [depois.id])).n,
    0
  );
  await recusa(rpc(db, c.admin, "cam_envio_decidir", [depois.id, true, null]), /Só o gestor/);
  await rpc(db, c.gestor, "cam_envio_decidir", [depois.id, true, "era ele mesmo"]);
  assert.equal((await situacao(db, depois.id)).parado, true);
  await recusa(rpc(db, c.gestor, "cam_envio_decidir", [depois.id, false, null]), /já foi decidido/);
  assert.equal((await rpc(db, c.gestor, "cam_irregular", [c.e1])).separados.length, 0);
});

test("celular cancelado não solta caminhão, seja qual for a hora que ele diga: espera o gestor", async () => {
  const p = problema(c.c1, "freio", { feito_em: agora(60) });
  await enviar(db, c.cel, p);
  await rpc(db, c.sst, "cam_cancelar_aparelho", [c.cel, "roubaram"]);
  await limparFila(db);
  const t = telefone(p.id, { feito_em: agora(30) }); // antes do cancelamento, pelo relógio dele
  assert.equal((await enviar(db, c.cel, t)).registros[0].separado, "celular_cancelado");
  assert.equal((await situacao(db, p.id)).parado, true);
  assert.equal((await fila(db)).length, 0);
  await rpc(db, c.gestor, "cam_envio_decidir", [t.id, true, "eu liberei"]);
  assert.equal((await situacao(db, p.id)).situacao, "confirmar_telefone");
});

test("pessoa desligada: o celular cai desde o desligamento, e o de depois espera o gestor", async () => {
  await noPassado(
    db,
    "update cam_aparelho set created_at = now() - interval '9 days' where id = $1",
    [c.cel]
  );
  const { resumo } = await um(db, "select resumo from cam_aparelho where id = $1", [c.cel]);
  assert.deepEqual((await srv(db, "cam_aparelho_ver", [resumo])).caiu, null);
  await db.query("update funcionario set ativo = false, deleted_at = $2 where id = $1", [
    c.joao,
    haDias(2, 12),
  ]);
  assert.equal((await srv(db, "cam_aparelho_ver", [resumo])).caiu, "cancelado");
  const antes = problema(c.c1, "pneu_frente_motorista", { feito_em: haDias(3) });
  const depois = problema(c.c1, "freio", { feito_em: haDias(1) });
  const r = await enviar(db, c.cel, [antes, depois]);
  assert.deepEqual(
    r.registros.map((x) => x.separado ?? null),
    [null, "celular_cancelado"]
  );
  const s = (await rpc(db, c.gestor, "cam_irregular", [c.e1])).separados;
  assert.deepEqual(
    s.map((x) => [x.id, x.cancelado_motivo]),
    [[depois.id, "Pessoa desligada"]]
  );
  assert.equal(await srv(db, "cam_aparelho_ver", [sha("nunca vi")]), null);
});

test("60 dias sem contato: pede um código novo; o que ele guardou ainda entra; contato não o revive", async () => {
  const caiu = async () => {
    const { resumo } = await um(db, "select resumo from cam_aparelho where id = $1", [c.cel]);
    return (await srv(db, "cam_aparelho_ver", [resumo])).caiu;
  };
  await noPassado(
    db,
    "update cam_aparelho set ultimo_contato = now() - interval '35 days' where id = $1",
    [c.cel]
  );
  assert.equal(await caiu(), null); // voltou das férias
  await srv(db, "cam_aparelho_contato", [c.cel, 4, "v2"]);
  await noPassado(
    db,
    "update cam_aparelho set ultimo_contato = now() - interval '61 days' where id = $1",
    [c.cel]
  );
  await srv(db, "cam_aparelho_contato", [c.cel, 4, "v2"]);
  assert.equal(await caiu(), "vencido");
  const p = problema(c.c1, "pneu_frente_motorista");
  assert.deepEqual((await enviar(db, c.cel, p)).registros, [{ id: p.id, ok: true }]);
});

test("60 dias sem contato: a pessoa entra de novo, com outro segredo", async () => {
  const pedro = { link: await linkDe(db, c.e1), nome: "PEDRO", cpf: c.cpf.pedro };
  const segredo = novoId();
  const { id } = await entrar(db, pedro, segredo);
  assert.equal((await entrar(db, pedro, segredo)).id, id); // a resposta se perdeu: repete e recebe a mesma
  await noPassado(
    db,
    "update cam_aparelho set ultimo_contato = now() - interval '61 days' where id = $1",
    [id]
  );
  assert.deepEqual(await entrar(db, pedro, segredo), { ok: false, motivo: "de_novo" });
  const novo = await entrar(db, pedro);
  assert.deepEqual([novo.ok, novo.id !== id], [true, true]);
});

test("relógio do celular errado: a hora é corrigida e nunca passa de agora", async () => {
  // celular 3 h adiantado: o servidor mede -10800 s
  const p = problema(c.c1, "pneu_frente_motorista", {
    feito_em: new Date(Date.now() + 3 * 3600e3 - 600e3).toISOString(),
  });
  await enviar(db, c.cel, p, -10800);
  const x = await um(
    db,
    "select extract(epoch from now() - visto_em)::int as s from cam_problema where id = $1",
    [p.id]
  );
  assert.ok(x.s >= 595 && x.s <= 630, `ficou há ${x.s} s`);
  // sem medida confiável (diferença pequena), a hora no futuro vira agora
  const q = problema(c.c1, "freio", { feito_em: new Date(Date.now() + 90e3).toISOString() });
  await enviar(db, c.cel, q, 30);
  assert.equal(
    (await um(db, "select visto_em <= now() as ok from cam_problema where id = $1", [q.id])).ok,
    true
  );
});

test("quem fez: o CPF decide junto com o id ou o nome; sozinho, vale o que a pessoa disse", async () => {
  await db.query("update funcionario set cpf = '123' where id = $1", [c.ze]);
  const ninguem = cpf(77);
  const casos = [
    // [o que o celular mandou, quem ficou, está no cadastro, o CPF confere, ele é de outra pessoa]
    [{ id: c.joao, nome: "JOAO", cpf: c.cpf.joao }, "João Motorista", true, true, null],
    [{ id: c.pedro, nome: "Tião", cpf: c.cpf.pedro }, "Pedro Operador", true, true, null],
    // o celular não reconheceu (lista antiga, sem internet): o banco acha pelo CPF e pelo nome
    [{ id: null, nome: "novato", cpf: c.cpf.novato }, "Novato", true, true, null],
    // "Você é Pedro?" NÃO: fica o nome digitado, e o escritório vê de quem é o CPF
    [
      { id: null, nome: "Carlos Souza", cpf: c.cpf.pedro },
      "Carlos Souza",
      false,
      false,
      "Pedro Operador",
    ],
    [{ id: c.ana, nome: "Ana", cpf: c.cpf.pedro }, "Ana da Turma", true, false, "Pedro Operador"],
    [
      { id: c.deFora, nome: "De Fora", cpf: c.cpf.pedro },
      "De Fora",
      false,
      false,
      "Pedro Operador",
    ],
    // a pessoa da lista, com o CPF de ninguém
    [{ id: c.pedro, nome: "Pedro", cpf: ninguem }, "Pedro Operador", true, false, null],
    // cadastro sem CPF que sirva: não dá para conferir
    [{ id: c.ze, nome: "Zé", cpf: ninguem }, "Zé Encarregado", true, null, null],
    // ninguém: fica o nome digitado. O CPF de outra empresa não é de ninguém nesta
    [{ id: null, nome: "Motorista novo", cpf: ninguem }, "Motorista novo", false, false, null],
    [{ id: c.deFora, nome: "Nome escrito", cpf: c.cpf.deFora }, "Nome escrito", false, false, null],
  ];
  const registros = [];
  for (const [feito_por] of casos) registros.push(await checklist(db, c.c1, { feito_por }));
  const r = await enviar(db, c.cel, registros);
  assert.ok(r.registros.every((x) => x.ok && !x.separado));
  const l = await todos(
    db,
    `select k.feito_por_nome as nome, k.feito_por_id is not null as tem, k.cpf_confere as confere,
            k.celular_de_nome as cel, k.fora_da_lista as fora from cam_checklist k where k.empresa_id = $1 order by k.ordem`,
    [c.e1]
  );
  const deQuem = [];
  for (const { id } of registros)
    deQuem.push((await rpc(db, c.ver, "cam_checklist_ver", [id])).cpf_de);
  assert.deepEqual(
    l.map((x, i) => [x.nome, x.tem, x.confere, deQuem[i]]),
    casos.map(([, ...x]) => x)
  );
  assert.deepEqual(
    l.map((x) => x.cel),
    [null, ...Array(9).fill("João Motorista")]
  );
  assert.deepEqual(
    l.map((x) => x.fora),
    // só o João dirige o Caminhão 1; o encarregado dele também confere (0199)
    casos.map(([, nome]) => !["João Motorista", "Zé Encarregado"].includes(nome))
  );
  // o CPF digitado não ficou em tabela nenhuma
  const { achou } = await um(
    db,
    `select count(*)::int as achou from cam_envio e where e.empresa_id = $1 and (e.dados::text like any ($2) or e.dados::text like '%"cpf"%')`,
    [c.e1, [...Object.values(c.cpf), ninguem].map((x) => `%${x}%`)]
  );
  assert.equal(achou, 0);
  // e o escritório vê
  const painel = (await rpc(db, c.ver, "cam_painel", [c.e1])).caminhoes[0].checklists;
  const confere = Object.fromEntries(painel.map((x) => [x.id, x.cpf_confere]));
  assert.deepEqual(
    registros.map((x) => confere[x.id]),
    casos.map(([, , , x]) => x)
  );
  // o celular não fica sabendo de quem é o CPF
  const base = await srv(db, "cam_baixar", [c.cel]);
  const caminhao = await srv(db, "cam_situacao_caminhao", [c.cel, c.c1]);
  assert.ok(!JSON.stringify([r, base, caminhao]).includes("cpf_de"));
});

test("nome e CPF digitados de qualquer jeito: o banco e a página fazem a mesma conta", async () => {
  const nomes = [
    ["JOAO", "João da Silva"],
    ["joão silva", "Silva, João"],
    ["Jo", "João"],
    ["Zé", "José Carlos"],
    ["ze", "Zé Encarregado"],
    ["da", "João da Silva"],
    ["De Paula", "Ana de Paula"],
    ["PAU", "Ana de Paula"],
    ["", "Ana"],
    ["  ", ""],
    ["Conceição", "Maria da CONCEICAO"],
    ["Antônio-Marcos", "marcos antonio"],
    ["Li", "Li Wei"],
    ["7", "Ana 7"],
  ];
  for (const [a, b] of nomes)
    assert.equal(
      (await um(db, "select public._cam_mesmo_nome($1, $2) as r", [a, b])).r,
      mesmoNome(a, b),
      `${a} x ${b}`
    );
  const certo = cpf(9);
  const cpfs = [certo, certo.slice(1), certo.slice(2), `${certo}0`, "11111111111", "", "abc", null];
  cpfs.push(
    certo.replace(/(...)(...)(...)(..)/, "$1.$2.$3-$4"),
    certo.slice(0, 10) + ((+certo[10] + 1) % 10)
  );
  for (const x of cpfs)
    assert.equal((await um(db, "select public._cam_cpf($1) as r", [x])).r, cpfCerto(x), String(x));
});

test("apareceu de novo: antes de fechar, soma aviso; depois de fechado, vira problema novo ligado ao antigo", async () => {
  const p = problema(c.c1, "tacografo", { texto: "Não marca" });
  await enviar(db, c.cel, p);
  await enviar(db, c.cel, registro(p.id, "de_novo", { texto: "Sem disco ou fita" }));
  assert.equal((await situacao(db, p.id)).avisos, 2);
  await rpc(db, c.gestor, "cam_registrar_conserto", [
    p.id,
    { feito: "trocou o disco", quem_fez: "Oficina", dia: hoje(), pode_voltar: true },
  ]);
  await noPassado(
    db,
    "update cam_conserto set created_at = now() - interval '2 hours' where problema_id = $1",
    [p.id]
  );
  const velho = registro(p.id, "de_novo", { feito_em: agora(180) });
  const novo = registro(p.id, "de_novo", { feito_em: agora(5) });
  await enviar(db, c.cel, [velho, novo]);
  assert.equal((await situacao(db, p.id)).situacao, "fechado");
  const n = await todos(
    db,
    "select id, origem, repetido_de, texto from cam_problema where caminhao_id = $1 and id <> $2",
    [c.c1, p.id]
  );
  assert.deepEqual(n, [{ id: novo.id, origem: "repetido", repetido_de: p.id, texto: "Não marca" }]);
});

test("chegou atrasado e já estava resolvido: não para o caminhão nem avisa na hora", async () => {
  const novo = await checklist(db, c.c1, { inicio: agora(30) });
  await enviar(db, c.cel, novo);
  const velho = problema(c.c1, "pneu_frente_motorista", { feito_em: haDias(2) });
  const r = await enviar(db, c.cel, velho);
  const s = await situacao(db, velho.id);
  assert.deepEqual([s.parado, s.situacao], [false, "decidir"]);
  assert.deepEqual(r.avisos, {});
  assert.equal((await verProblema(velho.id)).atrasado, true);
  // o "dano" livre não tem item para comparar: continua valendo
  const dano = problema(c.c1, null, { origem: "avulso", da_para_usar: false, feito_em: haDias(2) });
  await enviar(db, c.cel, dano);
  assert.equal((await situacao(db, dano.id)).parado, true);
});

test("o que chegou atrasado para, se alguém o vê ruim de novo depois de ele ter aparecido bom", async () => {
  await enviar(db, c.cel, await checklist(db, c.c1, { inicio: haDias(1) }));
  const freio = problema(c.c1, "freio", { feito_em: haDias(3) });
  await enviar(db, c.cel, [freio, registro(freio.id, "de_novo", { feito_em: haDias(2) })]);
  assert.equal((await situacao(db, freio.id)).parado, false); // notícia velha: o item apareceu bom ontem
  await limparFila(db);
  const r = await enviar(db, c.cel, registro(freio.id, "de_novo", { feito_em: agora(5) }));
  assert.equal(r.caminhoes[0].parado.caminhao, true);
  assert.match(await textoPara("31900000001"), /^Caminhão 1: parado\.\nFreio/);

  // o que não impede a saída continua sem parar, por mais que apareça
  const tacografo = problema(c.c1, "tacografo", { feito_em: haDias(3) });
  await enviar(db, c.cel, [tacografo, registro(tacografo.id, "de_novo")]);
  assert.equal((await situacao(db, tacografo.id)).parado, false);
});

test("voltou depois do conserto: quem só conhece o aviso antigo, sem internet, fala do novo", async () => {
  const velho = problema(c.c1, "freio", { feito_em: haDias(4) });
  await enviar(db, c.cel, velho);
  await noPassado(
    db,
    `insert into cam_conserto (empresa_id, problema_id, feito, pecas, dia, quem_fez, pode_voltar, por_papel, por_nome,
       por_email, created_at) values ($1,$2,'x','x',$3,'x',true,'gestor','x','x',$4)`,
    [c.e1, velho.id, haDias(3).slice(0, 10), haDias(3, 9)]
  );
  const voltou = registro(velho.id, "de_novo", { feito_em: agora(60) });
  const outra = registro(velho.id, "de_novo", { feito_em: agora(50) });
  const ligou = telefone(velho.id, { feito_em: agora(40) });
  const r = await enviar(db, c.cel, [voltou, outra]);
  assert.deepEqual(
    r.caminhoes[0].problemas.map((p) => [p.id, p.avisos, p.parado]),
    [[voltou.id, 2, true]]
  );
  const s = (await enviar(db, c.cel, ligou)).caminhoes[0];
  assert.deepEqual([s.parado.caminhao, s.problemas[0].situacao], [false, "confirmar_telefone"]);
  // dada antes de o defeito voltar, a ligação é do aviso antigo e não solta o novo
  const antes = problema(c.c1, "cintos", { feito_em: haDias(4) });
  await enviar(db, c.cel, antes);
  await rpc(db, c.gestor, "cam_decidir", [antes.id, "nao_defeito", { motivo: "era sujeira" }]);
  const cinto = registro(antes.id, "de_novo", { feito_em: agora(0) });
  await enviar(db, c.cel, [cinto, telefone(antes.id, { feito_em: agora(30) })]);
  assert.equal((await situacao(db, cinto.id)).parado, true);
});

test("voltou depois do conserto, mas chegou depois de outro dia já ter aparecido bom: não para", async () => {
  const velho = problema(c.c1, "freio", { feito_em: haDias(6) });
  await enviar(db, c.cel, velho);
  await noPassado(
    db,
    `insert into cam_conserto (empresa_id, problema_id, feito, pecas, dia, quem_fez, pode_voltar, por_papel, por_nome,
       por_email, created_at) values ($1,$2,'x','x',$3,'x',true,'gestor','x','x',$4)`,
    [c.e1, velho.id, haDias(5).slice(0, 10), haDias(5, 9)]
  );
  await enviar(db, c.cel, await checklist(db, c.c1, { inicio: haDias(1) }));
  const voltou = registro(velho.id, "de_novo", { feito_em: haDias(3) });
  await enviar(db, c.cel, voltou);
  const s = await situacao(db, voltou.id);
  assert.deepEqual([s.situacao, s.parado], ["decidir", false]);
  assert.equal((await verProblema(voltou.id)).atrasado, true);
});

test("checklist atrasado não volta a KM; KM menor só com a pessoa confirmando", async () => {
  const km = async () =>
    Number((await um(db, "select km_atual from caminhao where id = $1", [c.c1])).km_atual);
  await enviar(db, c.cel, await checklist(db, c.c1, { km: 1200 }));
  await enviar(db, c.cel, await checklist(db, c.c1, { km: 1100, inicio: haDias(1) }));
  assert.equal(await km(), 1200);
  await enviar(db, c.cel, await checklist(db, c.c1, { km: 1150, inicio: agora(10) }));
  assert.equal(await km(), 1200);
  await enviar(
    db,
    c.cel,
    await checklist(db, c.c1, { km: 1150, inicio: agora(5), km_confirmada: true })
  );
  assert.equal(await km(), 1150);
});

test("abasteceu: a média sai de tanque cheio a tanque cheio, e o celular recebe a conta pronta", async () => {
  const foto = (nome) => ({ id: novoId(), ponto: "comprovante", n: 1, sha256: sha(nome) });
  const dia = (n, km, abastecimento, extra = {}) =>
    checklist(db, c.c1, { inicio: haDias(n), km, abastecimento, ...extra });
  const naBase = async () => (await srv(db, "cam_baixar", [c.cel])).caminhoes[0].abastecimento;
  assert.deepEqual(await naBase(), { km: null, litros: 0, media: null });

  await enviar(db, c.cel, await dia(9, 10000, { litros: 80, encheu: true }));
  assert.deepEqual(await naBase(), { km: 10000, litros: 0, media: null });
  await enviar(db, c.cel, await dia(7, 10150, { litros: 40, encheu: false }));
  assert.deepEqual(await naBase(), { km: 10000, litros: 40, media: null });
  const cheio = await dia(
    5,
    10400,
    { litros: 60, encheu: true, media: 4 },
    { arquivos: [foto("nota-5")] }
  );
  await enviar(db, c.cel, cheio);
  assert.deepEqual(await naBase(), { km: 10400, litros: 0, media: 4 }); // 400 km com 40 + 60 litros

  // não deu para ver os litros: sem média agora nem na próxima vez que encher
  const semLitros = await dia(3, 10500, { litros_motivo: "Não conseguiu ver", encheu: false });
  await enviar(db, c.cel, semLitros);
  assert.deepEqual(await naBase(), { km: 10400, litros: null, media: 4 });
  await enviar(db, c.cel, await dia(1, 10800, { litros: 70, encheu: true }));
  const mes = async () => {
    const r = await rpc(db, c.ver, "cam_relatorio_mes", [c.e1, haDias(1).slice(0, 10)]);
    return r.caminhoes.find((x) => x.id === c.c1);
  };
  const ver = async (k) => (await rpc(db, c.ver, "cam_checklist_ver", [k.id])).abastecimento;
  assert.equal((await naBase()).media, 4);

  const visto = await ver(cheio);
  assert.deepEqual(
    [visto.litros, visto.rodou, visto.gastou, visto.media, visto.media_dita, visto.encheu],
    [60, 400, 100, 4, 4, true]
  );
  assert.equal(visto.arquivos.length, 1);
  assert.equal(visto.litros_ia, null);
  await srv(db, "cam_leitura_gravar", [
    c.e1,
    sha("nota-5"),
    "litros",
    60.42,
    "alta",
    null,
    "modelo",
    800,
  ]);
  assert.equal((await ver(cheio)).litros_ia, 60.42);

  // o escritório lê o comprovante e acerta: a média de quem encheu depois aparece
  const falta = await ver(semLitros);
  assert.deepEqual(
    [falta.litros, falta.media, falta.litros_motivo],
    [null, null, "Não conseguiu ver"]
  );
  await recusa(
    rpc(db, c.ver, "cam_abastecimento_acertar", [falta.id, 10500, 30, false]),
    /permissão/
  );
  await recusa(
    rpc(db, c.admin2, "cam_abastecimento_acertar", [falta.id, 10500, 30, false]),
    /outra empresa/
  );
  await recusa(rpc(db, c.sst, "cam_abastecimento_acertar", [falta.id, 10500, 0, false]), /litros/);
  await recusa(rpc(db, c.sst, "cam_abastecimento_acertar", [falta.id, null, 30, false]), /KM/);
  const certo = await rpc(db, c.sst, "cam_abastecimento_acertar", [falta.id, 10500, 30, false]);
  assert.deepEqual([certo.litros, certo.acertado_por], [30, "Rita da Segurança"]);
  assert.deepEqual(await naBase(), { km: 10800, litros: 0, media: 4 }); // 400 km com 30 + 70 litros
  const doMes = await mes();
  assert.ok(doMes.litros > 0 && doMes.media === 4, JSON.stringify([doMes.litros, doMes.media]));
  assert.equal(doMes.abastecimentos.at(-1).media, 4);
});

test("abasteceu sem internet: o checklist que chega depois do seguinte refaz a conta", async () => {
  const dia = (n, km, abastecimento) =>
    checklist(db, c.c1, { inicio: haDias(n), km, abastecimento });
  const base = async () => (await srv(db, "cam_baixar", [c.cel])).caminhoes[0].abastecimento;
  await enviar(db, c.cel, await dia(6, 5000, { litros: 50, encheu: true }));
  await enviar(db, c.cel, await dia(2, 5600, { litros: 100, encheu: true }));
  assert.equal((await base()).media, 6);
  await enviar(db, c.cel, await dia(4, 5200, { litros: 50, encheu: false })); // o de dois dias antes chegou agora
  assert.equal((await base()).media, 4);
  // KM que não andou, ou sem KM: guarda o abastecimento, sem inventar média
  await enviar(db, c.cel, await dia(1, 5600, { litros: 10, encheu: true }));
  assert.deepEqual(await base(), { km: 5600, litros: 0, media: 4 });
  await enviar(db, c.cel, await dia(0, null, { litros: 10, encheu: true }));
  assert.deepEqual(await base(), { km: 5600, litros: 10, media: 4 });
  const p = (await rpc(db, c.ver, "cam_painel", [c.e1])).caminhoes[0];
  assert.deepEqual(
    p.abastecimentos.map((a) => [a.litros, a.km, a.media]),
    [[10, null, null]]
  );
});

test("feito sem internet: vale o que o celular disse e, no Wi-Fi sem internet, a demora para chegar", async () => {
  const semInternet = async (extra) => {
    const k = await checklist(db, c.c1, extra);
    await enviar(db, c.cel, k);
    return (await um(db, "select sem_internet from cam_checklist where id = $1", [k.id]))
      .sem_internet;
  };
  assert.equal(await semInternet({ inicio: agora(20), fim: agora(2) }), false);
  assert.equal(await semInternet({ inicio: agora(90), fim: agora(60) }), true);
  assert.equal(await semInternet({ inicio: agora(9), fim: agora(1), sem_internet: true }), true);
  // fechado pela metade no dia seguinte: não terminou, e a demora não diz nada
  assert.equal(await semInternet({ inicio: haDias(1), fim: null, terminado: false }), false);
});

test("rodou parado: a KM do checklist seguinte denuncia, uma vez só", async () => {
  const p = problema(c.c1, "freio", { feito_em: haDias(1), km: 1000 });
  await enviar(db, c.cel, p);
  await enviar(db, c.cel, registro(p.id, "km", { km: 1000.5, feito_em: haDias(1, 8) }));
  const perto = await checklist(db, c.c1, { km: 1001, inicio: haDias(1, 9) });
  await enviar(db, c.cel, perto);
  assert.equal((await rpc(db, c.gestor, "cam_problema_ver", [p.id])).rodou, null); // 0,5 km: manobra no pátio
  await enviar(db, c.cel, await checklist(db, c.c1, { km: 1042, inicio: agora(30) }));
  await enviar(db, c.cel, await checklist(db, c.c1, { km: 1080, inicio: agora(10) }));
  const v = await rpc(db, c.gestor, "cam_problema_ver", [p.id]);
  assert.equal(v.rodou.texto, "Rodou 42 km sem liberação");
  assert.equal(v.historico.filter((h) => h.tipo === "rodou").length, 1);
});

test("rodou parado: a ligação que chega depois, dada antes de sair, desfaz a marca; negada, ela volta", async () => {
  const p = problema(c.c1, "freio", { feito_em: haDias(1), km: 1000 });
  await enviar(db, c.cel, [p, await checklist(db, c.c1, { km: 1100, inicio: agora(60) })]);
  const marca = async () => {
    const v = await verProblema(p.id);
    const mes = await rpc(db, c.ver, "cam_relatorio_mes", [c.e1, hoje()]);
    return [
      v.rodou?.texto ?? null,
      v.historico.filter((h) => h.tipo === "rodou").length,
      mes.caminhoes.find((x) => x.id === c.c1).rodou,
    ];
  };
  assert.deepEqual(await marca(), ["Rodou 100 km sem liberação", 1, 1]);
  await enviar(db, c.cel, telefone(p.id, { feito_em: haDias(1, 9) }));
  assert.deepEqual(await marca(), [null, 0, 0]);
  await rpc(db, c.gestor, "cam_decidir", [p.id, "negou_telefone", {}]);
  assert.deepEqual(await marca(), ["Rodou 100 km sem liberação", 1, 1]);
});

test("parou no meio do dia sem KM: a KM da manhã não acusa ninguém de rodar parado", async () => {
  await enviar(
    db,
    c.cel,
    await checklist(db, c.c1, { km: 1000, inicio: haDias(1, 7), fim: haDias(1, 7.2) })
  );
  const p = problema(c.c1, "freio", { origem: "avulso", feito_em: haDias(1, 15) });
  await enviar(db, c.cel, p);
  await enviar(db, c.cel, await checklist(db, c.c1, { km: 1090, inicio: agora(10) }));
  assert.equal((await rpc(db, c.gestor, "cam_problema_ver", [p.id])).rodou, null);
});

test("munck parado não é 'rodou sem liberação'", async () => {
  const p = problema(c.c1, "munck_sapatas", { feito_em: haDias(1), km: 1000 });
  await enviar(db, c.cel, [p, await checklist(db, c.c1, { km: 1200, resposta: "sem_munck" })]);
  assert.equal(
    (
      await um(db, "select count(*)::int as n from cam_problema_registro where problema_id = $1", [
        p.id,
      ])
    ).n,
    0
  );
});

test("consertou na hora: o item fica bom e o gestor vê a troca com a foto", async () => {
  const k = await checklist(
    db,
    c.c1,
    { arquivos: [{ id: novoId(), ponto: "item:luz_freio_setas", n: 1, sha256: sha("lampada") }] },
    { luz_freio_setas: { resposta: "ok", trocou: true, texto: "Luz de freio apagada" } }
  );
  const r = await enviar(db, c.cel, k);
  assert.equal(r.caminhoes[0].parado.caminhao, false);
  const t = (await rpc(db, c.gestor, "cam_irregular", [c.e1])).trocados;
  assert.equal(t.length, 1);
  assert.deepEqual(
    [t[0].pergunta, t[0].texto, t[0].arquivos.length],
    ["Luz de freio e setas", "Luz de freio apagada", 1]
  );
});

test("a escada do caminhão com defeito para só a escada, e avisa", async () => {
  const k = await checklist(
    db,
    c.c1,
    {},
    { escada_caminhao: { resposta: "problema", texto: "Não trava" } }
  );
  const r = await enviar(db, c.cel, k);
  assert.deepEqual(r.caminhoes[0].parado, {
    caminhao: false,
    munck: false,
    escada: true,
    cesto: false,
    escada_mao: false,
  });
  assert.match((await fila(db))[0].texto, /^Caminhão 1: escada do caminhão parada/);
});

test("foto: a linha vem com o registro, o arquivo depois; repetida é apontada; a KM lida pela IA aparece", async () => {
  const [f1, f2, f3] = [novoId(), novoId(), novoId()];
  const k = await checklist(db, c.c1, {
    km: 1010,
    arquivos: [
      { id: f1, ponto: "km", n: 1, sha256: sha("painel"), tirada_em: agora(2) },
      { id: f2, ponto: "farois_lanternas", n: 1, sha256: sha("frente") },
      { id: f3, ponto: "banheiro", n: 1, motivo: "Está trancado" },
      { id: "xx", ponto: "farois_lanternas" },
    ],
  });
  const lida = [c.e1, sha("painel"), "km", 1070, "alta", null, "modelo", 900];
  await srv(db, "cam_leitura_gravar", lida);
  assert.equal((await srv(db, "cam_leitura_ver", [c.e1, sha("painel"), "km"])).numero, 1070);
  assert.equal(await srv(db, "cam_leitura_ver", [c.e1, sha("painel"), "litros"]), null);
  await enviar(db, c.cel, k);
  const v = await srv(db, "cam_arquivo_ver", [c.cel, f1]);
  assert.deepEqual([v.empresa_id, v.sha256, v.chegou, v.ponto], [c.e1, sha("painel"), false, "km"]);
  const ref = `campo-arquivos/${c.e1}/2026/12/${f1}-a.jpg`;
  await srv(db, "cam_arquivo_chegou", [f1, ref, "image/jpeg", 1234, sha("painel")]);
  await srv(db, "cam_arquivo_chegou", [f1, ref, "image/jpeg", 1234, sha("painel")]); // de novo: não quebra
  assert.equal((await srv(db, "cam_arquivo_ver", [c.cel, f1])).chegou, true);
  let x = (await rpc(db, c.ver, "cam_painel", [c.e1])).caminhoes[0].checklists[0];
  assert.deepEqual([x.fotos, x.fotos_chegaram, x.fotos_sem, x.km, x.km_ia], [2, 1, 1, 1010, 1070]);
  // no dia seguinte, a mesma foto
  const f4 = novoId();
  await enviar(
    db,
    c.cel,
    await checklist(db, c.c1, {
      arquivos: [{ id: f4, ponto: "farois_lanternas", n: 1, sha256: sha("painel") }],
    })
  );
  await srv(db, "cam_arquivo_chegou", [
    f4,
    `campo-arquivos/${c.e1}/2026/12/${f4}-a.jpg`,
    "image/jpeg",
    1234,
    sha("painel"),
  ]);
  assert.equal(
    (await um(db, "select repetida_de from cam_arquivo_chegada where arquivo_id = $1", [f4]))
      .repetida_de,
    f1
  );
  await recusa(
    srv(db, "cam_arquivo_chegou", [
      f2,
      `campo-arquivos/${c.e2}/2026/12/${f2}.jpg`,
      "image/jpeg",
      1,
      sha("frente"),
    ]),
    /cam_arquivo_chegada_ref_chk/
  );
});

test("checklist: a foto do RUIM vem do defeito que nasceu nele; a do que já estava avisado, não", async () => {
  const foto = (ponto, n = 1) => ({ id: novoId(), ponto, n, sha256: sha(novoId()) });
  const arquivos = [foto("dano"), foto("dano", 2), foto("audio")];
  const novo = problema(c.c1, "farois_lanternas", { arquivos, feito_em: agora(18) });
  const semFoto = problema(c.c1, "banheiro", {
    arquivos: [{ id: novoId(), ponto: "dano", n: 1, motivo: "Está escuro" }],
    feito_em: agora(17),
  });
  const antigo = problema(c.c1, "estepe", { arquivos: [foto("dano")], feito_em: haDias(1) });
  const ruim = (p) => ({ resposta: "problema", problema_id: p.id });
  const respostas = {
    farois_lanternas: ruim(novo),
    banheiro: ruim(semFoto),
    estepe: ruim(antigo),
  };
  const k = await checklist(db, c.c1, { arquivos: [foto("km"), foto("item:cintos")] }, respostas);
  await enviar(db, c.cel, [antigo, novo, semFoto]);
  await enviar(db, c.cel, k);
  const pontos = async (id) =>
    (await rpc(db, c.ver, "cam_checklist_ver", [id])).arquivos.map((a) => [a.ponto, a.n, a.motivo]);
  assert.deepEqual(await pontos(k.id), [
    ["item:cintos", 1, null], // consertado na hora: não é foto de defeito
    ["km", 1, null],
    ["banheiro", 1, "Está escuro"],
    ["audio:farois_lanternas", 1, null],
    ["farois_lanternas", 1, null],
    ["dano:farois_lanternas", 2, null],
  ]);

  // mais tarde, no mesmo celular ou no de outra pessoa, "é este mesmo": as fotos continuam sendo as do primeiro
  for (const [cel, inicio] of [
    [c.cel, agora(10)],
    [await liberar(db, c.pedro), agora(19)],
  ]) {
    const outro = await checklist(db, c.c1, { inicio, arquivos: [foto("km")] }, respostas);
    await enviar(db, cel, outro);
    assert.deepEqual(await pontos(outro.id), [["km", 1, null]]);
  }

  // o relógio um minuto e meio adiantado não é corrigido, e o defeito, que chega na hora, fica com a hora da chegada
  const [comecou, viu] = [agora(-1), agora(-1.5)];
  const adiantado = problema(c.c1, "cintos", { arquivos: [foto("dano")], feito_em: viu });
  await enviar(db, c.cel, adiantado);
  const dele = await checklist(db, c.c1, { inicio: comecou }, { cintos: ruim(adiantado) });
  await enviar(db, c.cel, dele);
  assert.deepEqual(await pontos(dele.id), [["cintos", 1, null]]);
});

test("o que veio do campo não muda nem some", async () => {
  const p = problema(c.c1, "pneu_frente_motorista");
  await enviar(db, c.cel, [p, await checklist(db, c.c1)]);
  await recusa(
    db.query("update cam_problema set texto = 'nada' where id = $1", [p.id]),
    /não pode ser alterado/
  );
  await recusa(
    db.query("delete from cam_checklist_item where empresa_id = $1", [c.e1]),
    /não pode ser apagado/
  );
  await recusa(db.query("truncate cam_envio cascade"), /não pode ser esvaziado/);
});

test("telefone: libera na hora, vale o horário da ligação e pede confirmação", async () => {
  const p = problema(c.c1, "luz_freio_setas", { feito_em: agora(60) });
  await enviar(db, c.cel, p);
  await limparFila(db);
  const t = telefone(p.id, { feito_em: agora(40), texto: "trocaram a lâmpada" });
  const r = await enviar(db, c.cel, t);
  assert.equal(r.caminhoes[0].parado.caminhao, false);
  assert.equal(r.caminhoes[0].problemas[0].situacao, "confirmar_telefone");
  assert.equal(r.caminhoes[0].problemas[0].telefone.quem, "Gil Gestor");
  assert.ok(!/@/.test(JSON.stringify([r, await srv(db, "cam_baixar", [c.cel])]))); // e-mail não vai ao celular
  const f = await fila(db);
  assert.equal(f.length, 3);
  assert.match(
    f.find((x) => x.telefone === "31900000001").texto,
    /liberado por telefone por Gil Gestor, anotado por João Motorista\. Falta confirmar\.\nConfirme: https:/
  );
  const s = await situacao(db, p.id);
  assert.equal(s.paradas.length, 1);
  // sem dizer quem liberou, ou com "pode ir assim mesmo", não vale
  for (const extra of [{ quem: null }, { disse: "pode_ir" }]) {
    assert.equal(
      (await enviar(db, c.cel, telefone(p.id, extra))).registros[0].separado,
      "nao_entendido"
    );
  }
});

test("muitos defeitos de uma vez: a mensagem diz quantos faltam e leva o link inteiro", async () => {
  const chaves = [
    "freio",
    "cintos",
    "pneu_frente_motorista",
    "luz_freio_setas",
    "farol",
    "tacografo",
  ];
  const muitos = [...chaves, ...chaves].map((item, i) =>
    problema(c.c1, i < 6 ? item : null, {
      texto: "x".repeat(140),
      da_para_usar: false,
      origem: i < 6 ? "checklist" : "avulso",
    })
  );
  await enviar(db, c.cel, muitos);
  const inteiro = new RegExp(
    `e mais \\d+ na lista\\.\\nToque para decidir: https://\\S+empresa=${c.e1}\\nEmpresa Um, pelo SIGO Obras$`
  );
  assert.match(await textoPara("31900000001"), inteiro);
  assert.match(await textoPara("31900000003"), /na lista\.\nO gestor também recebeu este aviso\./);
  await limparFila(db);
  await enviar(
    db,
    c.cel,
    muitos.map((p) => telefone(p.id))
  );
  assert.match(
    await textoPara("31900000001"),
    /^Caminhão 1: liberado\.[^]+e mais \d+ na lista\.\nConfirme: https:\/\/\S+empresa=\S+\nEmpresa Um/
  );
});

test("endereço escrito no campo chega desmontado na mensagem; só o nosso abre", async () => {
  const p = problema(c.c1, "freio", {
    texto: "Veja em https://site-falso.example/entrar ou www.falso.com.br. Pneu.Dianteiro 3.4 bar",
    feito_por: { nome: "Entre em falso.link/x" },
  });
  await enviar(db, c.cel, p);
  const t = await textoPara("31900000001");
  assert.match(
    t,
    /Veja em https: site-falso\. example\/entrar ou www\. falso\. com\. br\. Pneu\. Dianteiro 3\.4 bar/
  );
  assert.match(t, /Visto por Entre em falso\. link\/x/);
  assert.match(t, /Toque para decidir: https:\/\/www\.sigoobras\.com\.br\//);
  assert.equal((await verProblema(p.id)).texto, p.dados.texto); // na tela, como a pessoa escreveu
});

test("um celular não enche o WhatsApp do gestor: até 8 avisos por hora de cada caminhão", async () => {
  let para;
  for (let i = 0; i < 10; i++) {
    const p = problema(c.c1, null, { origem: "avulso", da_para_usar: false });
    para = (await enviar(db, c.cel, p)).avisos[p.id].para;
    if (i < 8) assert.deepEqual(para.sort(), ["encarregado", "gestor", "substituto"]);
  }
  assert.deepEqual(para, []); // a tela não diz que o gestor foi avisado
  assert.equal((await fila(db)).length, 24);
  const outro = problema(c.c2, "freio");
  assert.equal((await enviar(db, c.cel, outro)).avisos[outro.id].para.length, 2); // o outro caminhão avisa
});

function hoje() {
  return new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
}
