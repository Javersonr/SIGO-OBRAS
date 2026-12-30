import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarCalma, criarPilha } from "./voltar";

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

  it("para gravar, espera mais: a folha entrou agora, e a pessoa ainda não leu", () => {
    let agora = 1000;
    const calma = criarCalma(() => agora);
    expect(calma.podeGravar()).toBe(true);
    calma.mudou();
    agora += 700;
    expect([calma.passou(), calma.podeGravar()]).toEqual([true, false]);
    agora += 400;
    expect(calma.podeGravar()).toBe(true);
  });
});
