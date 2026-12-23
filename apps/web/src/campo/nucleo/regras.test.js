import { describe, expect, it } from "vitest";
import { descreverAparelho, ehIphone, lerEndereco } from "./entrada.js";
import { esperaDepoisDe, faltaEnviar, lerFalha, proximoArquivo, proximoLote } from "./fila.js";
import { caminhoesDaPessoa, paradasDeHoje, tarefasDeHoje } from "./inicio.js";
import { consumo, depoisDeAbastecer } from "./abastecimento.js";
import { impede, itemDoModelo, perguntaQuemOpera, tarefasDaPessoa } from "./modelo.js";
import { comVirgula, conferirKm, kmTexto, litrosTexto, numeroDigitado } from "./numeros.js";
import { caminhaoVisto } from "./situacao.js";
import { diaBrasilia, diaCurto, horaCurta, quandoCurto } from "./tempo.js";
import { caminhao, FERRAMENTAS, lerModelo, naEquipe, PESSOAS } from "./testes/passeio.js";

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
  it("pergunta quem opera só a quem pode responder eu", () => {
    const soDirige = [naEquipe(ana, "dirige"), naEquipe(beto, "opera")];
    expect(perguntaQuemOpera(caminhao({ equipe: soDirige }), ana.id)).toBe(false);
    expect(perguntaQuemOpera(caminhao({ equipe: soDirige.slice(0, 1) }), ana.id)).toBe(true);
    expect(perguntaQuemOpera(caminhao({ tem_munck: false, tem_cesto: false }), ana.id)).toBe(false);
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
