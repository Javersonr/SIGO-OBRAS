import { describe, expect, it } from "vitest";
import { descreverAparelho, ehIphone, lerEndereco } from "./entrada.js";
import { esperaDepoisDe, faltaEnviar, lerFalha, proximoArquivo, proximoLote } from "./fila.js";
import { lugaresDoGuia, novoGuia } from "./guia.js";
import { caminhoesDaPessoa, paradasDeHoje, proximaTarefa, tarefasDeHoje } from "./inicio.js";
import { consumo, depoisDeAbastecer } from "./abastecimento.js";
import { fazOGuia, impede, itemDoModelo, perguntaQuemOpera, tarefasDaPessoa } from "./modelo.js";
import { comVirgula, conferirKm, kmTexto, litrosTexto, numeroDigitado } from "./numeros.js";
import { caminhaoVisto } from "./situacao.js";
import { telaLiberou } from "./telas-defeito.js";
import { diaBrasilia, diaCurto, horaCurta, quandoCurto, ultimoDiaDoMes } from "./tempo.js";
import { defeitoCurto } from "./textos.js";
import { caminhao, FERRAMENTAS, lerGuia, lerModelo, naEquipe, PESSOAS } from "./testes/passeio.js";

const modelo = lerModelo();
const { ana, beto, caio } = PESSOAS;

describe("dia e hora de Brasília", () => {
  it("23h de Brasília ainda é o mesmo dia, mesmo com o relógio em UTC no dia seguinte", () => {
    expect(diaBrasilia("2026-03-03T02:30:00Z")).toBe("2026-03-02");
    expect(horaCurta("2026-03-02T10:05:00Z")).toBe("7:05");
    expect(horaCurta("2026-03-02T03:00:00Z")).toBe("0:00");
    expect(diaCurto("2026-12-05")).toBe("05/12");
  });
  it("hoje mostra a hora; outro dia, a data", () => {
    const agora = "2026-03-02T15:00:00Z";
    expect(quandoCurto("2026-03-02T10:05:00Z", agora)).toBe("hoje às 7:05");
    expect(quandoCurto("2026-03-01T10:05:00Z", agora)).toBe("01/03");
  });
});

describe("números", () => {
  it("lê o que foi digitado e escreve com ponto e vírgula", () => {
    expect(numeroDigitado("45.678", 7)).toBe(45678);
    expect(numeroDigitado("", 7)).toBeNull();
    expect(numeroDigitado("0", 7)).toBeNull();
    expect(numeroDigitado("12345678", 7)).toBeNull();
    expect(numeroDigitado("1080", 3)).toBeNull();
    expect(kmTexto(1234567)).toBe("1.234.567");
    expect(kmTexto(980)).toBe("980");
    expect([3.8, 108.42, 108, 3.96].map(comVirgula)).toEqual(["3,8", "108,4", "108", "4"]);
    expect([108.456, 108.4, 108].map(litrosTexto)).toEqual(["108,46", "108,4", "108"]);
  });
  it.each([
    [45000, null, "ok"],
    [45000, 45000.6, "ok"],
    [44999, 45000, "menor"],
    [46000, 45000, "ok"],
    [46001, 45000, "muito_maior"],
  ])("%s depois de %s: %s", (km, ultima, esperado) => {
    expect(conferirKm(km, ultima)).toBe(esperado);
  });
});

describe("km por litro", () => {
  const base = { km: 44600, litros: 0, media: 3.6 };
  it("de tanque cheio a tanque cheio, somando o que entrou no meio", () => {
    expect(consumo(base, { km: 45010, litros: 108 })).toEqual({
      rodou: 410,
      gastou: 108,
      media: 3.8,
      estranha: false,
    });
    expect(consumo({ ...base, litros: 50 }, { km: 45010, litros: 60 }).media).toBe(3.73);
  });
  it.each([
    [null, { km: 45010, litros: 108 }],
    [
      { ...base, km: null },
      { km: 45010, litros: 108 },
    ],
    [
      { ...base, litros: null },
      { km: 45010, litros: 108 },
    ], // faltou um número no meio
    [base, { km: null, litros: 108 }],
    [base, { km: 45010, litros: null }],
    [base, { km: 44600, litros: 108 }],
  ])("sem um dos números, ou sem andar, não tem conta: %o %o", (b, hoje) => {
    expect(consumo(b, hoje)).toBeNull();
  });
  it.each([
    [8, true],
    [900, true],
    [410, false],
    [28, false],
  ])("410 km com %s litros: estranha? %s", (litros, estranha) => {
    expect(consumo(base, { km: 45010, litros }).estranha).toBe(estranha);
  });
  it("de onde a próxima conta parte", () => {
    const depois = (hoje, b = base) => depoisDeAbastecer(b, hoje);
    expect(depois({ km: 45010, litros: 108, encheu: true, media: 3.8 })).toEqual({
      km: 45010,
      litros: 0,
      media: 3.8,
    });
    expect(depois({ km: 45010, litros: 50, encheu: false })).toEqual({ ...base, litros: 50 });
    expect(depois({ litros: 50, encheu: true })).toEqual({ ...base, litros: 50 }); // sem a KM do dia
    expect(depois({ km: 45010, encheu: false })).toEqual({ ...base, litros: null });
    const nunca = { km: null, litros: 0, media: null }; // sem tanque cheio antes, não há de onde contar
    expect(depois({ km: 45010, litros: 50, encheu: false }, nunca)).toEqual(nunca);
    expect(depois({ km: 45010, litros: 50, encheu: false }, null)).toEqual(nunca);
  });
});

describe("código de entrada", () => {
  const link = "0123456789abcdef0123456789abcdef";
  it("lê o link da equipe, o código do caminhão e o link puro", () => {
    expect(lerEndereco(`https://www.sigoobras.com.br/campo/?e=${link}`)).toEqual({
      link,
      caminhao: null,
    });
    const id = "00000000-0000-4000-8000-00000000CA01";
    expect(lerEndereco(`https://www.sigoobras.com.br/campo/?c=${id}`).caminhao).toBe(
      id.toLowerCase()
    );
    expect(lerEndereco(link).link).toBe(link);
  });
  it("código de outra coisa não vale", () => {
    for (const texto of [
      "",
      null,
      "https://exemplo.com/?e=abc",
      "SF1000123",
      "javascript:alert(1)",
    ])
      expect(lerEndereco(texto)).toEqual({ link: null, caminhao: null });
  });
  it("reconhece iPhone, iPad que se diz Mac, e Android", () => {
    const iphone = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)" };
    expect(ehIphone(iphone)).toBe(true);
    expect(
      ehIphone({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)", maxTouchPoints: 5 })
    ).toBe(true);
    expect(
      ehIphone({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)", maxTouchPoints: 0 })
    ).toBe(false);
    expect(descreverAparelho(iphone)).toBe("iPhone, iOS 18");
    expect(descreverAparelho({ userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit" })).toBe(
      "Android 10"
    );
    expect(
      descreverAparelho({
        userAgent: "Mozilla/5.0 (Linux; Android 14; SM-A145M Build/UP1A) AppleWebKit",
      })
    ).toBe("SM-A145M, Android 14");
  });
});

describe("o que impede", () => {
  const item = (chave) => itemDoModelo(modelo, chave);
  it.each([
    ["pneu_frente_motorista", {}, true],
    ["munck_sapatas", {}, true],
    ["farois_lanternas", { noite_ou_chuva: false }, false],
    ["farois_lanternas", { noite_ou_chuva: true }, true],
    ["extintor_triangulo_macaco", {}, false],
    ["escada_caminhao", {}, true],
    [null, { da_para_usar: true }, false],
    [null, { da_para_usar: false }, true],
  ])("%s %o: %s", (chave, respostas, esperado) => {
    expect(impede(chave && item(chave), respostas)).toBe(esperado);
  });
  it("12 itens param o caminhão e 6 param o munck", () => {
    const param = modelo.itens.filter((i) => i.para);
    expect(param.filter((i) => i.area === "caminhao")).toHaveLength(12);
    expect(param.filter((i) => i.area === "munck")).toHaveLength(6);
  });
});

describe("quem faz o quê", () => {
  it("dirige e opera: só o checklist do caminhão, e o munck volta se ele disser outra pessoa", () => {
    expect(tarefasDaPessoa(caminhao(), ana.id)).toEqual(["motorista"]);
    const hoje = { motorista: { por: ana.nome, em: "2026-03-02T10:00:00Z", opera_tambem: false } };
    expect(tarefasDaPessoa(caminhao({ hoje }), ana.id)).toEqual(["motorista", "operador"]);
  });
  it("só opera: o munck; da turma: as ferramentas; fora da lista: tudo", () => {
    expect(tarefasDaPessoa(caminhao(), beto.id)).toEqual(["operador"]);
    expect(tarefasDaPessoa(caminhao(), caio.id)).toEqual(["ferramentas"]);
    expect(tarefasDaPessoa(caminhao(), "outra")).toEqual(["motorista", "operador", "ferramentas"]);
  });
  it("sem ninguém da turma na lista, quem dirige também confere as ferramentas", () => {
    const equipe = [naEquipe(ana, "dirige", "opera")];
    expect(tarefasDaPessoa(caminhao({ equipe }), ana.id)).toEqual(["motorista", "ferramentas"]);
  });
  it("pergunta quem opera a todos que podem conferir o munck", () => {
    const soDirige = [naEquipe(ana, "dirige"), naEquipe(beto, "opera")];
    expect(perguntaQuemOpera(caminhao({ equipe: soDirige }), ana.id)).toBe(true);
    expect(perguntaQuemOpera(caminhao({ equipe: soDirige.slice(0, 1) }), ana.id)).toBe(true);
    expect(perguntaQuemOpera(caminhao({ tem_munck: false, tem_cesto: false }), ana.id)).toBe(false);
  });
});

describe("quem faz o quê, papel por papel", () => {
  // com outra pessoa cadastrada como técnica na empresa, e sem ninguém cadastrado
  const TODAS = "motorista ferramentas guia eu";
  it.each([
    [["dirige"], "motorista guia eu", "motorista guia eu"],
    [["encarregado"], "motorista guia eu", TODAS],
    [["opera"], "operador guia", "operador guia"],
    [["dirige", "encarregado"], "motorista guia eu", TODAS],
    [["dirige", "opera"], "motorista guia eu", "motorista guia eu"],
    [["turma"], "", "ferramentas"],
    [["eletricista"], "", "ferramentas"],
    [["tecnico"], TODAS, TODAS],
    [["engenheiro"], TODAS, TODAS],
    [["supervisor"], TODAS, TODAS],
    [["almoxarife"], "ferramentas", "ferramentas"],
    [["turma", "almoxarife"], "ferramentas", "ferramentas"],
    [[], "motorista operador guia eu", "motorista operador ferramentas guia eu"],
  ])("%j: %s", (papeis, comTecnico, semNinguem) => {
    const pode = (outros) => {
      const equipe = [naEquipe(caio, "turma", "dirige"), ...outros];
      const c = caminhao({
        equipe: papeis.length ? [...equipe, naEquipe(ana, ...papeis)] : equipe,
      });
      return [
        ...tarefasDaPessoa(c, ana.id),
        fazOGuia(c, ana.id) && "guia",
        perguntaQuemOpera(c, ana.id) && "eu",
      ]
        .filter(Boolean)
        .join(" ");
    };
    expect(pode([naEquipe(beto, "tecnico")])).toBe(comTecnico);
    expect(pode([])).toBe(semNinguem);
  });
  it.each(["dirige", "encarregado", "tecnico", "engenheiro", "supervisor"])(
    "%s disse que outra pessoa opera: o botão do munck volta para ele",
    (papel) => {
      const mudar = (opera_tambem) => ({
        equipe: [naEquipe(ana, papel)],
        hoje: { motorista: { por: ana.nome, em: "2026-03-02T10:00:00Z", opera_tambem } },
      });
      expect(tarefasDaPessoa(caminhao(mudar(false)), ana.id)).toContain("operador");
      expect(tarefasDaPessoa(caminhao(mudar(true)), ana.id)).not.toContain("operador");
      const semMunck = { tem_munck: false, tem_cesto: false };
      const outro = caminhao({ ...mudar(false), ...semMunck });
      expect(tarefasDaPessoa(outro, ana.id)).not.toContain("operador");
      expect(perguntaQuemOpera(outro, ana.id)).toBe(false);
    }
  );
  it("sem ninguém que confira o caminhão na lista, o guia é de todos", () => {
    const equipe = [naEquipe(ana, "turma")];
    expect(fazOGuia(caminhao({ equipe }), ana.id)).toBe(true);
    expect(fazOGuia(caminhao({ equipe: [...equipe, naEquipe(beto, "dirige")] }), ana.id)).toBe(
      false
    );
  });
});

describe("cartão do guia do mês", () => {
  const guia = lerGuia();
  const cartoes = (pessoa, agora, { mudar = {}, ...resto } = {}) => {
    const visto = caminhaoVisto(caminhao(mudar), [], {
      modelo: { ...modelo, guia },
      diaDaBase: diaBrasilia(agora),
      hoje: diaBrasilia(agora),
    });
    return tarefasDeHoje({
      visto,
      caminhoes: [visto],
      ferramentas: FERRAMENTAS,
      guia,
      pessoa,
      rascunhos: [],
      agora,
      ...resto,
    });
  };
  const doGuia = (...a) => cartoes(...a).at(-1);
  const feito = { por: ana.nome, em: "2026-03-02T10:00:00Z", opera_tambem: true };

  it("vem depois das tarefas do dia, e só com os guias ligados", () => {
    const agora = "2026-03-10T12:00:00Z";
    expect(cartoes(ana, agora).map((t) => t.tarefa)).toEqual(["motorista", "guia"]);
    expect(cartoes(caio, agora).map((t) => t.tarefa)).toEqual(["ferramentas", "minhas"]);
    expect(cartoes(ana, agora, { guia: null }).map((t) => t.tarefa)).toEqual(["motorista"]);
  });
  it("só chama perto do fim do mês, ou se já começou", () => {
    const proxima = (agora, mais) =>
      proximaTarefa(cartoes(ana, agora, { mudar: { hoje: { motorista: feito } }, ...mais }))
        ?.tarefa;
    expect(doGuia(ana, "2026-03-10T12:00:00Z")).toMatchObject({
      estado: "fazer",
      falta: "Até o dia 31",
    });
    expect(proxima("2026-03-23T12:00:00Z")).toBeUndefined();
    expect(proxima("2026-03-24T12:00:00Z")).toBe("guia");
    const agora = "2026-03-10T12:00:00Z";
    const r = novoGuia({ id: "g", caminhao: caminhao(), pessoa: ana, agora });
    expect(proxima(agora, { rascunhos: [r] })).toBe("guia");
    expect(proximaTarefa(cartoes(ana, "2026-03-31T12:00:00Z")).tarefa).toBe("motorista"); // o do dia vem antes
  });
  it("começou: diz quantos faltam; o de outra pessoa não conta", () => {
    const agora = "2026-03-10T12:00:00Z";
    const r = novoGuia({ id: "g", caminhao: caminhao(), pessoa: ana, agora });
    const rascunhos = [{ ...r, itens: { 10.05: { resposta: "conforme", em: agora } } }];
    expect(doGuia(ana, agora, { rascunhos })).toMatchObject({
      estado: "continuar",
      falta: "Faltam 78",
    });
    expect(doGuia(beto, agora, { rascunhos }).estado).toBe("fazer");
  });
  it("só falta o que pede para mexer no munck com defeito: não chama, e volta quando consertar", () => {
    const agora = "2026-03-30T12:00:00Z";
    const itens = lugaresDoGuia({ modelo: { guia }, caminhao: caminhao() }).flatMap((l) => l.itens);
    const respondidos = itens
      .filter((i) => !i.mexe)
      .map((i) => [i.chave, { resposta: "conforme", em: agora }]);
    const r = novoGuia({ id: "g", caminhao: caminhao(), pessoa: ana, agora });
    const rascunhos = [{ ...r, itens: Object.fromEntries(respondidos) }];
    const oleo = { id: "p", area: "munck", parado: true, situacao: "decidir" };
    const hoje = { motorista: feito };
    const parado = { mudar: { hoje, problemas: [oleo] }, rascunhos };
    expect(doGuia(ana, agora, parado)).toMatchObject({
      estado: "esperar",
      falta: "Depois do conserto",
    });
    expect(proximaTarefa(cartoes(ana, agora, parado))).toBeUndefined();
    const consertado = { mudar: { hoje }, rascunhos };
    expect(doGuia(ana, agora, consertado)).toMatchObject({
      estado: "continuar",
      falta: "Faltam 21",
    });
    expect(proximaTarefa(cartoes(ana, agora, consertado)).tarefa).toBe("guia");
  });
  it("feito por um, está feito para todos, até virar o mês", () => {
    const mudar = { guia: { por: "Pedro Souza", em: "2026-03-12T10:00:00Z" } };
    const r = novoGuia({ id: "g", caminhao: caminhao(), pessoa: ana, agora: "2026-03-02T12:00Z" });
    expect(doGuia(ana, "2026-03-20T12:00:00Z", { mudar, rascunhos: [r] })).toMatchObject({
      estado: "feito",
      detalhe: "Feito dia 12 por Pedro",
    });
    expect(
      doGuia({ ...ana, nome: "Pedro Souza" }, "2026-03-20T12:00:00Z", { mudar })
    ).toMatchObject({ detalhe: "Feito dia 12" });
    const visto = caminhaoVisto(caminhao(mudar), [], {
      modelo,
      diaDaBase: "2026-03-31",
      hoje: "2026-04-01",
    });
    expect(visto.guia).toBeNull();
  });
  it("sabe onde o mês acaba", () => {
    expect(["2026-02-10", "2028-02-10", "2026-12-23", "2026-04-01"].map(ultimoDiaDoMes)).toEqual([
      28, 29, 31, 30,
    ]);
  });
});

describe("o gestor liberou por telefone", () => {
  const botoes = (p) => telaLiberou(p, "Paulo").botoes.map((b) => [b.rotulo, b.acao.tipo]);
  const p = { id: "1", titulo: "Freio", texto: "Não segura" };
  it("de um defeito, ele diz se não é defeito ou se já consertou", () => {
    expect(telaLiberou(p, "Paulo")).toMatchObject({
      titulo: "O que Paulo disse?",
      destaque: "Freio: Não segura",
    });
    expect(botoes({ ...p, origem: "guia" })).toEqual([
      ["NÃO É DEFEITO", "nao_defeito"],
      ["JÁ CONSERTOU", "consertado"],
    ]);
  });
  it("de laudo ou data, só se já está em dia", () => {
    expect(botoes({ ...p, origem: "documento" })).toEqual([["JÁ ESTÁ EM DIA", "consertado"]]);
  });
});

describe("tela de início", () => {
  const outro = caminhao({ id: "00000000-0000-4000-8000-00000000ca02", equipe: [] });
  const hoje = "2026-03-02";
  const tarefas = (visto, pessoa, mudar) =>
    tarefasDeHoje({
      visto,
      caminhoes: [visto],
      ferramentas: FERRAMENTAS,
      pessoa,
      rascunhos: [],
      ...mudar,
    });
  it("os caminhões da pessoa; quem não está em nenhum vê todos", () => {
    const lista = [caminhao(), outro];
    expect(caminhoesDaPessoa(lista, ana.id)).toEqual([lista[0]]);
    expect(caminhoesDaPessoa(lista, null)).toEqual(lista);
  });
  it("diz o que falta, o que continua e o que já foi feito, por quem", () => {
    const visto = caminhao({
      hoje: { ferramentas: { por: "Davi Souza", em: "2026-03-02T10:12:00Z" } },
    });
    expect(tarefas(visto, caio)[0]).toMatchObject({
      estado: "feito",
      detalhe: "Feito às 7:12 por Davi",
    });
    const rascunho = {
      tipo: "checklist",
      parte: "motorista",
      caminhao_id: visto.id,
      feito_por: ana,
    };
    expect(tarefas(visto, ana, { rascunhos: [rascunho] })[0].estado).toBe("continuar");
    // fora da lista também tem o dela: quem separa é o CPF, não o cadastro
    const [davi, edu] = [beto, caio].map(({ cpf }) => ({ id: null, nome: "De fora", cpf }));
    const deDavi = { rascunhos: [{ ...rascunho, feito_por: davi }] };
    expect(tarefas(visto, davi, deDavi)[0].estado).toBe("continuar");
    expect(tarefas(visto, edu, deDavi)[0].estado).toBe("fazer");
    expect(tarefas(visto, ana)[0].estado).toBe("fazer");
  });
  it("as ferramentas só aparecem com alguma marcada no escritório, e as do eletricista só para ele", () => {
    const nomes = (...a) => tarefas(...a).map((t) => t.rotulo);
    expect(nomes(caminhao(), caio)).toEqual(["FERRAMENTAS DO CAMINHÃO", "MINHAS FERRAMENTAS"]);
    expect(nomes(caminhao(), { id: "outra", nome: "Outra" })).not.toContain("MINHAS FERRAMENTAS");
    const soDele = { ...FERRAMENTAS, itens: [FERRAMENTAS.itens[2]] };
    expect(nomes(caminhao(), caio, { ferramentas: soDele })).toEqual(["MINHAS FERRAMENTAS"]);
    expect(nomes(caminhao(), caio, { ferramentas: undefined })).toEqual([]);
    const semNada = Object.fromEntries(FERRAMENTAS.itens.map((f) => [f.id, 0]));
    expect(nomes(caminhao({ ferramentas_dif: semNada }), caio)).toEqual(["MINHAS FERRAMENTAS"]);
  });
  it("o eletricista em outro caminhão continua e termina a vistoria dele", () => {
    const feito = { funcionario_id: caio.id, por: caio.nome, em: "2026-03-02T10:12:00Z" };
    const dele = caminhao({ hoje: { eletricistas: [feito] } });
    const noOutro = (mudar) =>
      tarefas(outro, caio, { caminhoes: [dele, outro], ...mudar }).find(
        (t) => t.tarefa === "minhas"
      );
    expect(noOutro()).toMatchObject({ estado: "feito", detalhe: "Feito às 7:12" });
    const r = { tipo: "vistoria", de: "eletricista", caminhao_id: dele.id, feito_por: caio };
    expect(noOutro({ rascunhos: [r] }).estado).toBe("continuar");
    expect(noOutro({ rascunhos: [{ ...r, de: "caminhao" }] }).estado).toBe("feito");
  });
  it("mostra o que está parado e o conserto marcado", () => {
    const visto = caminhao({
      parado: { caminhao: true, munck: false, escada: true },
      problemas: [
        {
          id: "1",
          area: "caminhao",
          parado: true,
          titulo: "Freio",
          texto: "Não segura",
          situacao: "decidir",
        },
        {
          id: "2",
          area: "escada",
          parado: true,
          titulo: "Escada",
          texto: null,
          situacao: "decidir",
        },
        {
          id: "3",
          area: "caminhao",
          parado: false,
          titulo: "Extintor",
          texto: "Vencido",
          situacao: "programada",
        },
      ],
    });
    expect(paradasDeHoje(visto)).toEqual([
      { area: "caminhao", titulo: "CAMINHÃO PARADO", linhas: ["Freio: Não segura"] },
      { area: "escada", titulo: "ESCADA PARADA", linhas: ["Escada"] },
    ]);
  });
  it("o feito de ontem não vale hoje", () => {
    const base = caminhao({ hoje: { ferramentas: { por: "X", em: "2026-03-01T10:00:00Z" } } });
    const visto = caminhaoVisto(base, [], { modelo, diaDaBase: "2026-03-01", hoje });
    expect(visto.hoje).toEqual({});
  });
});

describe("a frase do defeito", () => {
  it.each([
    ["Pneu da frente, lado do motorista", "Careca", "Pneu da frente, lado do motorista: Careca"],
    [
      "Pneus de trás, lado do passageiro",
      "De trás, lado do passageiro: Arame aparecendo",
      "Pneus de trás, lado do passageiro: Arame aparecendo",
    ],
    [
      "Freio de pé e de mão",
      "Freio de pé e de mão: Não segura",
      "Freio de pé e de mão: Não segura",
    ],
    [
      "Freio de pé e de mão",
      "Óleo de freio: Está baixo",
      "Freio de pé e de mão: Óleo de freio: Está baixo",
    ],
    ["Laudo do munck", "Falta o laudo", "Laudo do munck: Falta o laudo"],
    [
      "Laudo do munck",
      "Não traz: Válvula de alívio, Limitador de carga",
      "Laudo do munck: Faltam testes",
    ],
    ["Outra coisa", null, "Outra coisa"],
  ])("%s | %s", (titulo, texto, frase) => {
    expect(defeitoCurto({ titulo, texto })).toBe(frase);
  });

  it("o do guia já vem com o nome dele, mais certeiro que o do checklist: não diz os dois", () => {
    const doGuia = (p) => defeitoCurto({ origem: "guia", ...p });
    const solda = {
      titulo: "Braço, lança, torre e cesto",
      texto: "Soldas do munck: Trinca na solda",
      item: "munck_estrutura",
    };
    expect(doGuia(solda)).toBe("Soldas do munck: Trinca na solda");
    expect(defeitoCurto({ ...solda, origem: "checklist" })).toBe(
      "Braço, lança, torre e cesto: Soldas do munck: Trinca na solda"
    );
    // o que só existe no guia não traz o nome no texto
    const banco = { titulo: "Estado dos bancos", texto: "Rasgado", item: "guia:16.25" };
    expect(doGuia(banco)).toBe("Estado dos bancos: Rasgado");
    // "De trás, lado do passageiro" sozinho não diz que é o pneu
    const pneu = {
      titulo: "Pneus de trás, lado do passageiro",
      texto: "De trás, lado do passageiro: Arame aparecendo",
      item: "pneu_tras_passageiro",
    };
    expect(doGuia(pneu)).toBe("Pneus de trás, lado do passageiro: Arame aparecendo");
  });
});

it("com mais de dois defeitos, só o nome do que parou: a tarefa do dia tem de aparecer", () => {
  const parar = (...areas) => {
    const problemas = areas.map((area, i) => ({
      id: `${area}${i}`,
      titulo: "Laudo",
      texto: "Falta o laudo",
      area,
      parado: true,
    }));
    const parado = Object.fromEntries(areas.map((area) => [area, true]));
    return paradasDeHoje({ ...caminhao(), problemas, parado }).map((p) => p.linhas);
  };
  const laudo = "Laudo: Falta o laudo";
  expect(parar("munck", "cesto")).toEqual([[laudo], [laudo]]);
  expect(parar("munck", "munck")).toEqual([[laudo, laudo]]);
  expect(parar("munck", "cesto", "escada")).toEqual([[], [], []]);
  // conta os defeitos, e não as partes: no guia, dois ou três no munck são comuns
  expect(parar("munck", "munck", "caminhao")).toEqual([[], []]);
  expect(parar("munck", "munck", "munck")).toEqual([[]]);
});

describe("fila de envio", () => {
  const f = (ordem, segredo, mudar) => ({ ordem, segredo, id: String(ordem), ...mudar });
  it("manda na ordem em que foi feito, um celular liberado por vez", () => {
    const { segredo, lote } = proximoLote([f(3, "b"), f(1, "a"), f(2, "a"), f(4, "a")]);
    expect(segredo).toBe("a");
    expect(lote.map((x) => x.ordem)).toEqual([1, 2]);
    expect(proximoLote([])).toBeNull();
    expect(proximoLote([f(1, "a", { recusado: true }), f(2, "a")]).lote).toHaveLength(1);
    expect(proximoLote([f(1, "a"), f(2, "a"), f(3, "a")], 2).lote).toHaveLength(2);
  });
  it("foto só depois do registro dela; a do defeito vai antes", () => {
    const a = (ordem, ponto, liberado = true) => ({ ordem, ponto, liberado, id: String(ordem) });
    expect(proximoArquivo([a(1, "estepe"), a(2, "km"), a(3, "dano")]).id).toBe("3");
    expect(proximoArquivo([a(1, "estepe"), a(2, "comprovante")]).id).toBe("2");
    expect(proximoArquivo([a(1, "f1"), a(2, "laudo:f1"), a(3, "audio:f1")]).id).toBe("3");
    expect(proximoArquivo([a(1, "f1"), a(2, "laudo:f1")]).id).toBe("2"); // a etiqueta, que alguém espera para ler
    expect(proximoArquivo([a(1, "dano", false), a(2, "estepe")]).id).toBe("2");
    expect(proximoArquivo([a(1, "dano", false)])).toBeNull();
  });
  it.each([
    [{ status: 0, codigo: null }, "tentar"],
    [{ status: 503, codigo: "TENTE_DE_NOVO" }, "tentar"],
    [{ status: 429 }, "tentar"],
    [{ status: 401 }, "tentar"],
    [{ status: 401, codigo: "CELULAR_CAIU" }, "caiu"],
    [{ status: 413, codigo: "TAMANHO" }, "recusado"],
  ])("%o: %s", (falha, esperado) => {
    expect(lerFalha(falha)).toBe(esperado);
  });
  it("espera cada vez mais, até 5 minutos", () => {
    expect([0, 1, 2, 6, 50].map(esperaDepoisDe)).toEqual([0, 5, 15, 300, 300]);
    expect(
      faltaEnviar([f(1, "a"), f(2, "a", { recusado: true })], [{ registrado: true }, {}])
    ).toBe(2);
  });
});
