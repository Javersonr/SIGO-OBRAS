import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarCalma, criarDedo, criarPilha } from "./voltar";

/** Um histórico de mentira, com a página do roteador no começo. */
function navegador() {
  const estados = [{ idx: 3, key: "a" }];
  let aqui = 0;
  let avisar;
  const history = {
    get state() {
      return estados[aqui];
    },
    pushState(estado) {
      estados.splice(++aqui, estados.length, estado);
    },
    go(n) {
      aqui += n;
      avisar();
    },
  };
  return {
    janela: { history, addEventListener: (_, f) => (avisar = f) },
    voltar: () => history.go(-1),
    onde: () => aqui,
  };
}

describe("o botão de voltar do celular", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Abre folhas que fecham quando mandam; `abertas` diz quais ainda estão na tela. */
  const comecar = () => {
    const n = navegador();
    const naPilha = criarPilha(n.janela);
    const abertas = [];
    const abrir = (nome) => {
      const fechar = () => {
        abertas.splice(abertas.indexOf(nome), 1);
        sair();
      };
      const sair = naPilha(fechar);
      abertas.push(nome);
      return fechar;
    };
    return { ...n, naPilha, abertas, abrir };
  };

  it("fecha só o que está por cima, uma folha de cada vez", () => {
    const { abrir, abertas, voltar, onde } = comecar();
    abrir("lista");
    vi.runAllTimers();
    abrir("câmera");
    vi.runAllTimers();
    expect(onde()).toBe(2);
    voltar();
    vi.runAllTimers();
    expect(abertas).toEqual(["lista"]);
    voltar();
    vi.runAllTimers();
    expect(abertas).toEqual([]);
    expect(onde()).toBe(0);
  });

  it("a que fecha pela seta não deixa resto: o próximo voltar é o da página", () => {
    const { abrir, abertas, onde } = comecar();
    abrir("lista");
    vi.runAllTimers();
    const fechar = abrir("câmera");
    vi.runAllTimers();
    fechar();
    vi.runAllTimers();
    expect(abertas).toEqual(["lista"]);
    expect(onde()).toBe(1);
  });

  it("trocar uma folha por outra não fecha a que abriu", () => {
    const { abrir, abertas, onde } = comecar();
    const fechar = abrir("lista");
    vi.runAllTimers();
    fechar();
    abrir("quantidade");
    vi.runAllTimers();
    expect(abertas).toEqual(["quantidade"]);
    expect(onde()).toBe(1);
  });

  it("a que pergunta antes de sair continua aberta, e pergunta de novo na outra vez", () => {
    const { naPilha, voltar, onde } = comecar();
    const perguntar = vi.fn();
    naPilha(perguntar);
    vi.runAllTimers();
    for (const vez of [1, 2]) {
      voltar();
      vi.runAllTimers();
      expect(perguntar).toHaveBeenCalledTimes(vez);
      expect(onde()).toBe(1);
    }
  });

  it("não apaga o que o roteador guardou, e outra página aberta por cima fica", () => {
    const { abrir, janela, onde } = comecar();
    const fechar = abrir("lista");
    vi.runAllTimers();
    expect(janela.history.state).toEqual({ idx: 3, key: "a", folhas: 1 });
    janela.history.pushState({ idx: 4, key: "b" });
    fechar();
    vi.runAllTimers();
    expect(onde()).toBe(2);
  });
});

describe("quem toca duas vezes", () => {
  it("o segundo toque não fecha a folha que acabou de abrir, nem a que ficou embaixo", () => {
    let agora = 1000;
    const calma = criarCalma(() => agora);
    expect(calma.passou()).toBe(true); // nada abriu ainda
    calma.mudou(); // a folha abriu, ou fechou
    agora += 200;
    expect(calma.passou()).toBe(false);
    agora += 400;
    expect(calma.passou()).toBe(true);
  });

  it("para gravar e para desmarcar, espera mais: a folha entrou agora, e a pessoa ainda não leu", () => {
    let agora = 1000;
    const calma = criarCalma(() => agora);
    expect(calma.deuParaLer()).toBe(true);
    calma.mudou();
    agora += 700;
    expect([calma.passou(), calma.deuParaLer()]).toEqual([true, false]);
    agora += 400;
    expect(calma.deuParaLer()).toBe(true);
  });

  describe("e a tela muda debaixo do dedo", () => {
    const botao = () => {
      const b = { closest: () => b, contains: (outro) => outro === b };
      return b;
    };
    /** Toca em `alvo`, `ms` depois do toque anterior. `ali`: o que está agora no lugar do primeiro toque. */
    const comecar = () => {
      const dedo = criarDedo();
      let quando = 1000;
      const tocar = (alvo, ms, { ali = alvo, x = 180, detail = 1 } = {}) => {
        quando += ms;
        alvo.ownerDocument = { elementFromPoint: () => ali };
        return dedo.vale({ target: alvo, clientX: x, clientY: 560, timeStamp: quando, detail });
      };
      return Object.assign(tocar, dedo);
    };

    it("o que foi tocado saiu dali: o toque seguinte não vale para o que apareceu no lugar", () => {
      const tocar = comecar();
      const [certas, aprovada] = [botao(), botao()];
      expect(tocar(certas, 0)).toBe(true);
      expect(tocar(aprovada, 180, { x: 190 })).toBe(false);
      expect(tocar(aprovada, 600)).toBe(false);
      // um segundo depois do primeiro já deu para ler, mesmo para quem não parou de tocar
      expect(tocar(aprovada, 400)).toBe(true);
    });

    it("a pessoa rolou a lista: foi ela que trouxe o que está ali, e vale na hora", () => {
      const tocar = comecar();
      expect(tocar(botao(), 0)).toBe(true);
      tocar.rolou();
      expect(tocar(botao(), 400)).toBe(true);
      expect(tocar(botao(), 400)).toBe(false); // esta não: a lista andou sozinha
    });

    it("com o mouse, apertou longe dali, na barra de rolagem, e voltou: também foi ela que rolou", () => {
      const tocar = comecar();
      expect(tocar(botao(), 0)).toBe(true);
      tocar.apertou({ clientX: 350, clientY: 300 });
      expect(tocar(botao(), 400)).toBe(true);
      tocar.apertou({ clientX: 190, clientY: 565 }); // é o começo do segundo toque
      expect(tocar(botao(), 400)).toBe(false);
    });

    it("o nome e a caixinha dele são um botão só", () => {
      const tocar = comecar();
      const [nome, caixinha] = [botao(), botao()];
      caixinha.closest = (qual) => (qual === "label" ? nome : caixinha);
      expect(tocar(caixinha, 0)).toBe(true);
      expect(tocar(nome, 300)).toBe(true);
    });

    it("o mesmo botão, o do lado e outro lugar da tela valem na hora", () => {
      const tocar = comecar();
      const [mais, doLado, longe] = [botao(), botao(), botao()];
      expect(tocar(mais, 0)).toBe(true);
      expect(tocar(mais, 100)).toBe(true);
      expect(tocar(doLado, 100, { x: 200, ali: mais })).toBe(true);
      expect(tocar(longe, 100, { x: 20, ali: botao() })).toBe(true);
    });

    it("pelo teclado não há dedo: vale sempre", () => {
      const tocar = comecar();
      expect(tocar(botao(), 0)).toBe(true);
      expect(tocar(botao(), 50, { detail: 0 })).toBe(true);
    });
  });
});
