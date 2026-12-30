import { describe, expect, it } from "vitest";
import {
  avisosDe,
  avisosDoAbastecimento,
  contarItens,
  corDaResposta,
  depoisDoMotorista,
  doMotorista,
  doMunck,
  dosEletricistas,
  ferramentaRuim,
  fotosDaFerramenta,
  mediaEscrita,
  munckDoDia,
  naOrdem,
  nomeDaFoto,
  nomeDoMunck,
  oQueAbasteceu,
  pendentesDe,
  porQueCinza,
  porQueSemMedia,
  quando,
  quemFez,
  respostaDaFerramenta,
  respostaDe,
  seloDaVistoria,
  seloDoDia,
  semaforo,
  situacaoDe,
  textoAoLadoDoNome,
  textoDasFotos,
  vistoriaDoCaminhao,
} from "./semaforo";

const HOJE = "2026-12-23";
const as = (hora) => `${HOJE}T${hora}:00-03:00`;

const checklist = (extra) => ({
  id: "k1",
  parte: "motorista",
  terminado: true,
  resposta: "pode_sair",
  por: "João Motorista",
  inicio: as("07:00"),
  fim: as("07:08"),
  chegou_em: as("07:09"),
  km: 84562,
  km_ia: 84562,
  opera_tambem: false,
  fora_da_lista: false,
  sem_internet: false,
  relogio_s: 3,
  fotos: 13,
  fotos_chegaram: 13,
  fotos_sem: 0,
  ...extra,
});
const vistoria = (extra) => ({
  id: "v1",
  de: "caminhao",
  funcionario_id: "f1",
  por: "Ana da Turma",
  inicio: as("07:10"),
  fim: as("07:20"),
  terminado: true,
  total: 80,
  boas: 80,
  faltando: 0,
  quebradas: 0,
  sem_resposta: 0,
  ...extra,
});
const ferramentas = (extra) => ({
  total: 80,
  abertas: 0,
  eletricistas: [],
  vistorias: [vistoria()],
  ...extra,
});
const caminhao = (extra) => ({
  id: "c1",
  tem_munck: false,
  munck_nome: "munck",
  sem_uso: false,
  checklists: [checklist()],
  ferramentas: ferramentas(),
  parado: [],
  ...extra,
});
const COM_MUNCK = { tem_munck: true, munck_nome: "munck e cesto" };
const problema = (situacao, extra) => ({ caminhao_id: "c1", situacao, ...extra });
const palavra = (...args) => situacaoDe(...args).palavra;

describe("semáforo do caminhão, hoje", () => {
  it("verde: checklist terminado, nada parado, nada para decidir", () => {
    expect(situacaoDe(caminhao(), true, [])).toEqual({ cor: "verde", palavra: "Pode sair" });
  });

  it("vermelho ganha de tudo: checklist bom, sem uso e dia sem trabalho", () => {
    const parado = [{ area: "caminhao" }];
    expect(situacaoDe(caminhao({ parado }), true, [])).toEqual({
      cor: "vermelho",
      palavra: "Não sair",
    });
    expect(semaforo(caminhao({ parado, sem_uso: true }), false, [])).toBe("vermelho");
  });

  it("amarelo enquanto o gestor não decide ou não confirma o telefone, só nos problemas dele", () => {
    expect(semaforo(caminhao(), true, [problema("decidir")])).toBe("amarelo");
    expect(palavra(caminhao(), true, [problema("decidir")])).toBe("Falta decidir");
    expect(palavra(caminhao(), true, [problema("confirmar_telefone")])).toBe("Falta confirmar");
    expect(semaforo(caminhao(), true, [problema("decidir", { caminhao_id: "c2" })])).toBe("verde");
    // aparece mesmo no dia sem trabalho
    expect(semaforo(caminhao({ checklists: [] }), false, [problema("decidir")])).toBe("amarelo");
  });

  it("o que já está programado ou em conserto não deixa amarelo", () => {
    expect(semaforo(caminhao(), true, [problema("programada"), problema("conserto")])).toBe(
      "verde"
    );
  });

  it("amarelo sem checklist; começado e não terminado não conta", () => {
    for (const checklists of [[], [checklist({ terminado: false, resposta: null })]])
      expect(situacaoDe(caminhao({ checklists }), true, [])).toEqual({
        cor: "amarelo",
        palavra: "Falta o checklist",
      });
  });

  it("com munck, falta conferir até o operador ou o motorista que também opera terminar", () => {
    const so = (...checklists) => caminhao({ ...COM_MUNCK, checklists });
    expect(situacaoDe(so(checklist()), true, [])).toEqual({
      cor: "amarelo",
      palavra: "Falta conferir o munck e cesto",
    });
    const operador = checklist({ id: "k2", parte: "operador" });
    expect(semaforo(so(checklist(), { ...operador, terminado: false }), true, [])).toBe("amarelo");
    expect(semaforo(so(checklist(), operador), true, [])).toBe("verde");
    expect(semaforo(so(checklist({ opera_tambem: true })), true, [])).toBe("verde");
    expect(semaforo(so(operador), true, [])).toBe("amarelo"); // falta o do motorista
  });

  it("amarelo sem a vistoria das ferramentas; ferramenta que falta não segura o caminhão", () => {
    const so = (extra) => caminhao({ ferramentas: ferramentas(extra) });
    const falta = { cor: "amarelo", palavra: "Falta a vistoria das ferramentas" };
    expect(situacaoDe(so({ vistorias: [] }), true, [])).toEqual(falta);
    expect(situacaoDe(so({ vistorias: [vistoria({ terminado: false })] }), true, [])).toEqual(
      falta
    );
    const ruim = vistoria({ boas: 77, faltando: 2, quebradas: 1 });
    expect(situacaoDe(so({ vistorias: [ruim], abertas: 3 }), true, [])).toEqual({
      cor: "verde",
      palavra: "Pode sair",
    });
    // caminhão sem lista de ferramentas: não há o que cobrar
    expect(semaforo(so({ total: 0, vistorias: [] }), true, [])).toBe("verde");
    // o checklist vem antes
    expect(
      palavra(caminhao({ checklists: [], ferramentas: ferramentas({ vistorias: [] }) }), true, [])
    ).toBe("Falta o checklist");
  });

  it("amarelo enquanto um eletricista da lista não faz a dele", () => {
    const eletricistas = [
      { id: "e1", nome: "Davi" },
      { id: "e2", nome: "Léo" },
    ];
    const dele = (id, extra) => vistoria({ id, de: "eletricista", funcionario_id: id, ...extra });
    const so = (...vistorias) =>
      caminhao({
        ferramentas: ferramentas({ eletricistas, vistorias: [vistoria(), ...vistorias] }),
      });
    expect(palavra(so(), true, [])).toBe("Falta a vistoria de 2 eletricistas");
    expect(palavra(so(dele("e1"), dele("e2", { terminado: false })), true, [])).toBe(
      "Falta a vistoria de 1 eletricista"
    );
    expect(palavra(so(dele("e1"), dele("e2")), true, [])).toBe("Pode sair");
  });

  it("munck ou escada parados: o caminhão pode sair, e a palavra diz sem o quê", () => {
    const munck = caminhao({ ...COM_MUNCK, parado: [{ area: "munck" }, { area: "munck" }] });
    expect(situacaoDe(munck, true, [])).toEqual({
      cor: "verde",
      palavra: "Pode sair, sem o munck e cesto",
    });
    expect(palavra(caminhao({ parado: [{ area: "escada" }] }), true, [])).toBe(
      "Pode sair, sem a escada"
    );
  });

  it("cesto ou escada de mão parados também entram na palavra", () => {
    const operador = checklist({ id: "k2", parte: "operador" });
    const com = (extra, ...areas) =>
      caminhao({
        ...COM_MUNCK,
        munck_nome: "munck com cesto", // como o Hoje entrega
        checklists: [checklist(), operador],
        parado: areas.map((area) => ({ area })),
        ...extra,
      });
    const diz = (extra, ...areas) => palavra(com(extra, ...areas), true, []);
    expect(diz({}, "cesto")).toBe("Pode sair, sem o cesto");
    expect(diz({}, "escada_mao")).toBe("Pode sair, sem a escada de mão");
    expect(diz({}, "cesto", "escada", "escada_mao")).toBe(
      "Pode sair, sem o cesto, sem a escada, sem a escada de mão"
    );
    // munck parado já leva o cesto junto
    expect(diz({}, "munck", "cesto")).toBe("Pode sair, sem o munck com cesto");
    // só o cesto parado: o munck ainda tem de ser conferido
    expect(diz({ checklists: [checklist()] }, "cesto")).toBe("Falta conferir o munck com cesto");
    // caminhão que só tem cesto: parado, não há o que conferir
    const soCesto = { munck_nome: "cesto", checklists: [checklist()] };
    expect(diz(soCesto, "cesto")).toBe("Pode sair, sem o cesto");
    expect(diz(soCesto, "munck", "cesto")).toBe("Pode sair, sem o cesto");
  });

  it("laudo que falta não é decisão: não esconde o checklist nem o que está parado", () => {
    const doSistema = (extra) => problema("decidir", { origem: "documento", ...extra });
    const laudo = doSistema({ para: true, parado: true, area: "cesto" });
    const semAno = doSistema({ so_troca: true, texto: "Falta o ano" });
    const c = (extra) => caminhao({ parado: [{ area: "cesto" }], ...extra });
    expect(palavra(c({ checklists: [] }), true, [laudo, semAno])).toBe("Falta o checklist");
    expect(palavra(c(), true, [laudo, semAno])).toBe("Pode sair, sem o cesto");
    // o que tem botão continua esperando o gestor: revisão vencida e a troca do que passou da idade
    expect(palavra(c(), true, [laudo, doSistema({ para: false })])).toBe("Falta decidir");
    expect(palavra(c(), true, [doSistema({ so_troca: true, texto: "Fez 15 anos" })])).toBe(
      "Falta decidir"
    );
  });

  it("cinza: caminhão sem uso ou dia sem trabalho", () => {
    expect(situacaoDe(caminhao({ sem_uso: true, checklists: [] }), true, [])).toEqual({
      cor: "cinza",
      palavra: "Sem uso",
    });
    expect(situacaoDe(caminhao({ checklists: [] }), false, [])).toEqual({
      cor: "cinza",
      palavra: "Sem trabalho",
    });
  });
});

describe("o dia", () => {
  const NA_OFICINA = { sem_uso: true, sem_uso_desde: "2026-12-20", sem_uso_motivo: "Na oficina" };

  it("hoje mostra a situação de agora", () => {
    const c = caminhao({ parado: [{ area: "caminhao" }] });
    expect(seloDoDia(c, { dia: HOJE, hoje: HOJE, trabalha: true }, [])).toEqual({
      cor: "vermelho",
      palavra: "Não sair",
    });
  });

  it("dia passado não é pintado com o que está parado ou pendente agora", () => {
    const antes = { dia: "2026-12-21", hoje: HOJE, trabalha: true };
    const c = caminhao({ parado: [{ area: "caminhao" }] });
    expect(seloDoDia(c, antes, [problema("decidir")])).toBeNull();
    expect(seloDoDia(caminhao(), antes, [])).toBeNull();
    // o cinza é daquele dia mesmo
    expect(seloDoDia(c, { ...antes, trabalha: false }, []).palavra).toBe("Sem trabalho");
    const parado = caminhao(NA_OFICINA);
    expect(seloDoDia(parado, antes, []).palavra).toBe("Sem uso");
    expect(seloDoDia(parado, { ...antes, dia: "2026-12-19" }, [])).toBeNull();
  });

  it("antes de ligar, sem registro é cinza; o que veio fica como nos outros dias", () => {
    const antes = { dia: "2026-12-21", ligado_em: "2026-12-22", hoje: HOJE, trabalha: true };
    const vazio = caminhao({ checklists: [], ferramentas: ferramentas({ vistorias: [] }) });
    const cinza = { cor: "cinza", palavra: "Sem registro" };
    expect(seloDoDia(vazio, antes, [])).toEqual(cinza);
    // domingo ou na oficina, a palavra é a mesma: a frase no alto já diz por quê
    const parado = { ...vazio, ...NA_OFICINA };
    expect(seloDoDia(parado, { ...antes, trabalha: false }, [])).toEqual(cinza);
    // basta o checklist ou a vistoria
    expect(seloDoDia(caminhao({ ferramentas: vazio.ferramentas }), antes, [])).toBeNull();
    expect(seloDoDia(caminhao({ checklists: [] }), antes, [])).toBeNull();
    // o dia em que ligou já conta; sem a data, nada muda
    for (const ligado_em of [antes.dia, "2026-12-01", null, undefined])
      expect(seloDoDia(vazio, { ...antes, ligado_em }, [])).toBeNull();
  });

  it("diz o motivo do cinza", () => {
    const porque = (c, dia, motivo_dia = null) => porQueCinza(c, { dia, motivo_dia });
    expect(porque(NA_OFICINA, HOJE)).toBe("Na oficina, desde 20/12/2026");
    expect(porque({ ...NA_OFICINA, sem_uso_motivo: null }, HOJE)).toBe("Sem uso desde 20/12/2026");
    const emUso = { sem_uso: false };
    expect(porque(emUso, "2026-12-26")).toBe("Sábado");
    expect(porque(emUso, "2026-12-27")).toBe("Domingo");
    expect(porque(emUso, "2026-12-25")).toBe("Dia marcado sem trabalho");
    // o que o escritório escreveu ao marcar o dia vale mais
    expect(porque(emUso, "2026-12-25", "Natal")).toBe("Natal");
    expect(porque(NA_OFICINA, "2026-12-25", "Natal")).toBe("Na oficina, desde 20/12/2026");
  });

  it("manda para Irregular o que está parado ou espera decisão, só deste caminhão", () => {
    const lista = [
      problema("conserto", { id: 1, parado: true }),
      problema("decidir", { id: 2, parado: false }),
      problema("confirmar_telefone", { id: 3, parado: false }),
      problema("programada", { id: 4, parado: false }),
      problema("decidir", { id: 5, caminhao_id: "c2", parado: true }),
    ];
    expect(pendentesDe(caminhao(), lista).map((p) => p.id)).toEqual([1, 2, 3]);
  });

  it("hoje, ontem ou a data, sempre na hora de Brasília", () => {
    expect(quando(as("07:06"), HOJE)).toBe("hoje às 7:06");
    expect(quando("2026-12-23T02:30:00Z", HOJE)).toBe("ontem às 23:30");
    expect(quando("2026-12-20T13:05:00Z", HOJE)).toBe("20/12/2026 às 10:05");
    expect(quando("2026-12-20T03:00:00Z", HOJE)).toBe("20/12/2026 às 0:00");
    expect(quando("ontem de manhã", HOJE)).toBe("");
    expect(quando(null, HOJE)).toBe("");
  });
});

describe("os checklists do dia", () => {
  it("munck e cesto param juntos: um nome só na frase", () => {
    expect(nomeDoMunck("munck e cesto")).toBe("munck com cesto");
    expect(nomeDoMunck("cesto")).toBe("cesto");
  });

  it("do motorista, o último terminado vem na frente e os outros continuam na lista", () => {
    const ids = (checklists) => doMotorista({ checklists }).map((k) => k.id);
    const a = checklist({ id: "a", resposta: "nao_saia" });
    const b = checklist({ id: "b" });
    const meio = checklist({ id: "meio", terminado: false });
    const operador = checklist({ id: "op", parte: "operador" });
    expect(ids([a, b, operador, meio])).toEqual(["b", "a", "meio"]);
    expect(ids([meio])).toEqual(["meio"]);
    expect(ids([operador])).toEqual([]);
  });

  it("quem conferiu o munck por último", () => {
    const motorista = checklist({ opera_tambem: true });
    const operador = checklist({ id: "op", parte: "operador" });
    expect(doMunck({ checklists: [motorista, operador] })).toBe(operador);
    expect(doMunck({ checklists: [motorista] })).toBe(motorista);
    expect(doMunck({ checklists: [checklist()] })).toBeUndefined();
  });

  it("o munck no dia: conferido, parado agora, o que respondeu quem opera, ou nada", () => {
    const operador = checklist({ id: "op", parte: "operador" });
    const com = (checklists, parado = []) => caminhao({ ...COM_MUNCK, checklists, parado });
    const parado = [{ area: "munck" }];
    expect(munckDoDia(com([checklist(), operador]), true)).toEqual({
      k: operador,
      cor: "verde",
      palavra: "Conferido",
    });
    expect(munckDoDia(com([operador], parado), true)).toEqual({
      k: operador,
      cor: "vermelho",
      palavra: "Parado",
    });
    // o dia já passou: o que está parado agora não conta
    expect(munckDoDia(com([operador], parado), false).palavra).toBe("Conferido");
    const ruim = { ...operador, resposta: "sem_munck" };
    expect(munckDoDia(com([ruim]), false)).toEqual({
      k: ruim,
      cor: "amarelo",
      palavra: "Não usar o munck e cesto",
    });
    const metade = { ...operador, terminado: false };
    expect(munckDoDia(com([metade]), false).palavra).toBe("Não terminou");
    expect(munckDoDia(com([checklist()]), true)).toEqual({});
    // o cesto parado não fica verde, e não esconde o que quem opera respondeu
    const semCesto = [{ area: "cesto" }];
    expect(munckDoDia(com([operador], semCesto), true)).toEqual({
      k: operador,
      cor: "vermelho",
      palavra: "Cesto parado",
    });
    expect(munckDoDia(com([operador], semCesto), false).palavra).toBe("Conferido");
    expect(munckDoDia(com([ruim], semCesto), true).palavra).toBe("Não usar o munck e cesto");
    expect(munckDoDia(com([checklist()], semCesto), true)).toEqual({});
  });

  it("a resposta em palavras, do motorista e de quem opera", () => {
    expect(respostaDe(checklist())).toBe("Pode sair");
    expect(respostaDe(checklist({ resposta: "nao_saia" }))).toBe("Não sair");
    expect(respostaDe(checklist({ resposta: "sem_munck" }), "cesto")).toBe(
      "Pode sair, sem o cesto"
    );
    expect(respostaDe(checklist({ terminado: false, resposta: "pode_sair" }))).toBe("Não terminou");
    expect(respostaDe(checklist({ resposta: null }))).toBe("Sem resposta");
    const operador = { parte: "operador" };
    expect(respostaDe(checklist(operador))).toBe("Pode usar o munck");
    expect(respostaDe(checklist({ ...operador, resposta: "sem_munck" }))).toBe("Não usar o munck");
  });

  it("a cor da resposta e quem fez", () => {
    expect(corDaResposta(checklist())).toBe("verde");
    expect(corDaResposta(checklist({ resposta: "nao_saia" }))).toBe("vermelho");
    for (const extra of [{ resposta: "sem_munck" }, { resposta: null }, { terminado: false }])
      expect(corDaResposta(checklist(extra))).toBe("amarelo");
    expect(quemFez(checklist())).toBe("João Motorista");
    expect(quemFez(checklist({ celular_de: "Pedro Operador" }))).toBe(
      "João Motorista, no celular de Pedro Operador"
    );
  });

  it("foto que ficou no celular é diferente de foto que não deu para tirar", () => {
    const texto = (fotos, fotos_chegaram, fotos_sem = 0) =>
      textoDasFotos({ fotos, fotos_chegaram, fotos_sem });
    expect(texto(13, 13)).toBe("13 fotos");
    expect(texto(1, 1)).toBe("1 foto");
    expect(texto(13, 9)).toBe("9 de 13 fotos chegaram, o resto está no celular");
    expect(texto(11, 11, 2)).toBe("11 fotos, 2 não tiradas");
    expect(texto(12, 12, 1)).toBe("12 fotos, 1 não tirada");
    expect(texto(0, 0)).toBe("Sem fotos");
  });

  it("avisa só o que o gestor precisa saber", () => {
    expect(avisosDe(checklist(), HOJE)).toEqual([]);
    expect(
      avisosDe(
        checklist({
          fora_da_lista: true,
          relogio_s: -3600,
          sem_internet: true,
          chegou_em: as("10:40"),
          km_ia: 84526,
        }),
        HOJE
      )
    ).toEqual([
      "Quem fez não está na lista",
      "Relógio do celular errado: a hora foi corrigida",
      "Estava sem internet: chegou hoje às 10:40",
      "KM digitada 84.562, mas na foto a IA leu 84.526",
    ]);
  });

  it("diferença pequena de relógio, KM igual ou que falta não viram aviso", () => {
    const quieto = [
      { relogio_s: 120 },
      { relogio_s: null },
      { km: 84562.4, km_ia: 84562 },
      { km_ia: null },
      { km: null },
    ];
    for (const extra of quieto) expect(avisosDe(checklist(extra), HOJE)).toEqual([]);
  });
});

describe("as vistorias das ferramentas", () => {
  const com = (extra) => ({ ferramentas: ferramentas(extra) });

  it("a do caminhão: vale a última terminada; sem nenhuma, a última começada", () => {
    const manha = vistoria({ id: "manha" });
    const refeita = vistoria({ id: "refeita" });
    const metade = vistoria({ id: "metade", terminado: false });
    const doDavi = vistoria({ id: "davi", de: "eletricista" });
    expect(vistoriaDoCaminhao(com({ vistorias: [manha, refeita, metade, doDavi] }))).toBe(refeita);
    expect(vistoriaDoCaminhao(com({ vistorias: [metade, doDavi] }))).toBe(metade);
    expect(vistoriaDoCaminhao(com({ vistorias: [doDavi] }))).toBeUndefined();
  });

  it("dos eletricistas: quem fez, quem falta, e quem fez sem estar na lista", () => {
    const eletricistas = [
      { id: "e1", nome: "Davi" },
      { id: "e2", nome: "Léo" },
    ];
    const doDavi = vistoria({ id: "v7", de: "eletricista", funcionario_id: "e1" });
    const deFora = vistoria({ id: "v8", de: "eletricista", funcionario_id: "e9", por: "Beto" });
    expect(dosEletricistas(com({ eletricistas, vistorias: [vistoria(), doDavi, deFora] }))).toEqual(
      [
        { id: "e1", nome: "Davi", v: doDavi },
        { id: "e2", nome: "Léo", v: undefined },
        { id: "v8", nome: "Beto", v: deFora },
      ]
    );
    expect(dosEletricistas(com())).toEqual([]);
  });

  it("o resultado em poucas palavras, no singular e no plural", () => {
    const selo = (extra) => Object.values(seloDaVistoria(vistoria(extra))).join(": ");
    expect(selo()).toBe("verde: Tudo certo");
    expect(selo({ faltando: 2, quebradas: 1 })).toBe("amarelo: Faltam 2, 1 com defeito");
    expect(selo({ faltando: 1 })).toBe("amarelo: Falta 1");
    expect(selo({ quebradas: 3 })).toBe("amarelo: 3 com defeito");
    expect(selo({ faltando: 1, sem_resposta: 4 })).toBe("amarelo: Falta 1, 4 sem resposta");
    expect(selo({ terminado: false, sem_resposta: 68 })).toBe(
      "amarelo: Não terminou: Conferiu 12 de 80"
    );
    expect(selo({ terminado: false, sem_resposta: 68, faltando: 2 })).toBe(
      "amarelo: Não terminou: Conferiu 12 de 80, faltam 2"
    );
  });

  it("a manutenção entra no resultado; o banco antigo não manda esse número", () => {
    const selo = (extra) => Object.values(seloDaVistoria(vistoria(extra))).join(": ");
    expect(selo({ manutencao: undefined })).toBe("verde: Tudo certo");
    expect(selo({ manutencao: 0 })).toBe("verde: Tudo certo");
    expect(selo({ manutencao: 1 })).toBe("amarelo: 1 para manutenção");
    expect(selo({ faltando: 2, quebradas: 1, manutencao: 3 })).toBe(
      "amarelo: Faltam 2, 1 com defeito, 3 para manutenção"
    );
    expect(selo({ terminado: false, sem_resposta: 68, manutencao: 1 })).toBe(
      "amarelo: Não terminou: Conferiu 12 de 80, 1 para manutenção"
    );
  });

  it("das que a equipe disse que não voltaram, o resultado diz que estão na manutenção, e não que precisam", () => {
    const selo = (extra) => Object.values(seloDaVistoria(vistoria(extra))).join(": ");
    // `manutencao` soma as duas respostas; `na_manutencao` diz quantas são só o "ainda não voltou"
    expect(selo({ manutencao: 20, na_manutencao: 19 })).toBe(
      "amarelo: 1 para manutenção, 19 na manutenção"
    );
    expect(selo({ manutencao: 2, na_manutencao: 2 })).toBe("amarelo: 2 na manutenção");
    expect(selo({ faltando: 1, quebradas: 1, manutencao: 3, na_manutencao: 1 })).toBe(
      "amarelo: Falta 1, 1 com defeito, 2 para manutenção, 1 na manutenção"
    );
    expect(selo({ terminado: false, sem_resposta: 68, manutencao: 3, na_manutencao: 1 })).toBe(
      "amarelo: Não terminou: Conferiu 12 de 80, 2 para manutenção, 1 na manutenção"
    );
    // o banco antigo não manda o número: vale zero, e nada muda
    expect(selo({ manutencao: 20, na_manutencao: undefined })).toBe("amarelo: 20 para manutenção");
    expect(selo({ manutencao: 20, na_manutencao: null })).toBe("amarelo: 20 para manutenção");
  });

  it("a vistoria aberta conta item a item; a que não voltou da manutenção continua ruim", () => {
    const respostas = ["boa", "falta", "quebrada", "manutencao", "na_manutencao", "sem_resposta"];
    const itens = [...respostas.map((resposta) => ({ resposta })), null];
    expect(contarItens(itens)).toEqual({
      total: 7,
      faltando: 1,
      quebradas: 1,
      manutencao: 2,
      na_manutencao: 1,
      sem_resposta: 1,
    });
    expect(itens.filter(ferramentaRuim).map((i) => i.resposta)).toEqual(respostas.slice(1, 5));
  });

  it("cada ferramenta, com quantas faltam", () => {
    const resposta = (r) => Object.values(respostaDaFerramenta(r)).join(": ");
    expect(resposta({ resposta: "boa", quantidade: 20 })).toBe("verde: Boa");
    expect(resposta({ resposta: "quebrada", quantidade: 1 })).toBe("vermelho: Com defeito");
    expect(resposta({ resposta: "falta", faltam: null, quantidade: 1 })).toBe("vermelho: Falta");
    expect(resposta({ resposta: "falta", faltam: 3, quantidade: 20 })).toBe(
      "vermelho: Faltam 3 de 20"
    );
    expect(resposta({ resposta: "falta", faltam: 1, quantidade: 2 })).toBe(
      "vermelho: Falta 1 de 2"
    );
    expect(resposta({ resposta: "falta", faltam: 3 })).toBe("vermelho: Faltam 3");
    expect(resposta({ resposta: "manutencao" })).toBe("vermelho: Precisa de manutenção");
    expect(resposta({ resposta: "na_manutencao" })).toBe("vermelho: Ainda na manutenção");
    expect(resposta({ resposta: "sem_resposta" })).toBe("amarelo: Sem resposta");
  });

  it("a foto do dia vem ao lado da cadastrada; outra foto e o áudio, depois", () => {
    const doDia = [
      { id: "1", ponto: "audio:f1", ref: null },
      { id: "2", ponto: "f1", ref: "campo-arquivos/a" },
      { id: "3", ponto: "f1", ref: "campo-arquivos/b" },
    ];
    const nomes = (fotos) => fotos.map((f) => [f.nome, f.ref]);
    expect(nomes(fotosDaFerramenta(doDia, "inspecoes/cones.jpg"))).toEqual([
      ["Foto do dia", "campo-arquivos/a"],
      ["Foto cadastrada", "inspecoes/cones.jpg"],
      ["Foto do dia", "campo-arquivos/b"],
      ["Áudio", null],
    ]);
    expect(nomes(fotosDaFerramenta([], "inspecoes/cones.jpg"))).toHaveLength(1);
    expect(fotosDaFerramenta([], null)).toEqual([]);
  });
});

describe("o abastecimento", () => {
  const abastecimento = (extra) => ({
    km: 45012,
    litros: 108.4,
    litros_ia: 108.4,
    encheu: true,
    rodou: 368.56,
    gastou: 108.4,
    media: 3.4,
    media_dita: 3.4,
    acertado_por: null,
    ...extra,
  });

  it("os litros e a KM; o que falta, com o motivo que o motorista escolheu", () => {
    const linha = (extra) => oQueAbasteceu(abastecimento(extra));
    expect(linha()).toBe("108,4 litros, KM 45.012");
    expect(linha({ litros: null, litros_motivo: "A nota não saiu" })).toBe(
      "KM 45.012, sem os litros: A nota não saiu"
    );
    expect(linha({ litros: null, km: null })).toBe("Sem os litros");
    expect(linha({ km: null })).toBe("108,4 litros");
  });

  it("a média sai com uma casa, como no celular", () => {
    expect(mediaEscrita(3.43)).toBe("3,4 km por litro");
    expect(mediaEscrita(3)).toBe("3 km por litro");
  });

  it("diz por que não há média, em poucas palavras", () => {
    const porque = (extra) => porQueSemMedia(abastecimento({ media: null, ...extra }));
    expect(porque({ encheu: false, litros: null })).toBe("o tanque não foi cheio");
    expect(porque({ litros: null })).toBe("faltam os litros");
    expect(porque({ km: null })).toBe("falta a KM");
    expect(porque({ rodou: null })).toBe("é o primeiro abastecimento com o tanque cheio");
    expect(porque({ rodou: 0 })).toBe("a KM não passou da última vez que encheu");
    expect(porque({ gastou: null })).toBe("faltam os litros de um abastecimento anterior");
  });

  it("avisa quando os litros não batem com a foto, até o escritório acertar", () => {
    const avisos = (extra) => avisosDoAbastecimento(abastecimento(extra));
    expect(avisos()).toEqual([]);
    expect(avisos({ litros: 108 })).toEqual([]); // o motorista digita sem a vírgula
    expect(avisos({ litros_ia: null })).toEqual([]);
    const outro = { litros: 180.4 };
    expect(avisos(outro)).toEqual(["Litros digitados 180,4, mas na foto a IA leu 108,4"]);
    expect(avisos({ ...outro, acertado_por: "Rita" })).toEqual([]);
    for (const media of [0.4, 48])
      expect(avisos({ media })).toEqual(["Média estranha: confira a KM e os litros"]);
  });

  it("diz quem acertou e o que o motorista tinha visto", () => {
    const depois = (extra) => depoisDoMotorista(abastecimento(extra));
    expect(depois()).toBe("");
    expect(depois({ acertado_por: "Rita" })).toBe("Acertado por Rita.");
    expect(depois({ acertado_por: "Rita", media_dita: 4.12 })).toBe(
      "Acertado por Rita. No celular, o motorista viu 4,1 km por litro."
    );
    expect(depois({ media: null })).toBe("No celular, o motorista viu 3,4 km por litro.");
    expect(depois({ media: 3.43 })).toBe("");
    expect(depois({ media_dita: null })).toBe("");
  });
});

it("o nome do pneu não sai duas vezes; o resto do texto fica como veio", () => {
  const texto = (titulo, texto) => textoAoLadoDoNome({ titulo, texto });
  const pneu = "Pneus de trás, lado do passageiro";
  expect(texto(pneu, "De trás, lado do passageiro: Arame aparecendo")).toBe("Arame aparecendo");
  expect(texto(pneu, "Careca")).toBe("Careca");
  expect(texto("Braço do munck", "Soldas do munck: Trinca na solda")).toBe(
    "Soldas do munck: Trinca na solda"
  );
  expect(texto("Freio", null)).toBeNull();
});

describe("nomes das fotos", () => {
  const itens = [
    { chave: "pneu_frente", pergunta: "Pneu da frente, lado do motorista: cheio, sem corte" },
    { chave: "cintos", pergunta: "Cintos de segurança: um por pessoa, travando" },
  ];
  const foto = (ponto) => ({ ponto, n: 1 });

  it("a foto leva o nome da pergunta que ela responde", () => {
    expect(nomeDaFoto(foto("cintos"), itens)).toBe("Cintos de segurança");
    expect(nomeDaFoto(foto("item:cintos"), itens)).toBe("Cintos de segurança, consertado na hora");
    expect(nomeDaFoto(foto("dano:cintos"), itens)).toBe("Cintos de segurança, de perto");
    const soltas = ["km", "comprovante", "dano", "dano:f1", "audio", "audio:f1", "outra"];
    expect(soltas.map((ponto) => nomeDaFoto(foto(ponto), itens))).toEqual([
      "KM no painel",
      "Comprovante do abastecimento",
      "Foto do defeito",
      "Foto do defeito",
      "Áudio",
      "Áudio",
      "Foto",
    ]);
  });

  it("na ordem das perguntas; as que não são de pergunta vêm na frente", () => {
    const doBanco = ["item:cintos", "km", "cintos", "dano:cintos", "pneu_frente"].map(foto);
    expect(naOrdem(doBanco, itens).map((f) => f.ponto)).toEqual([
      "km",
      "pneu_frente",
      "item:cintos",
      "cintos",
      "dano:cintos",
    ]);
  });
});
