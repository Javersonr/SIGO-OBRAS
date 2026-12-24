import { describe, expect, it } from "vitest";
import {
  aindaPodeMudar,
  caDoItem,
  entregar,
  itensDaFuncao,
  itensDoPedido,
  itensMarcados,
  lerPedidos,
  montarPedido,
  oQueFalta,
  perguntaDeCancelar,
  resumoDoPedido,
  separarPecas,
  sobras,
  tipoDoPedido,
  trocarPeca,
} from "./ferramental-pedido";

const peca = (id, descricao, mais = {}) => ({
  id,
  descricao,
  tipo: "Ferramenta",
  quantidade_estoque: 1,
  ...mais,
});
const pede = (descricao, quantidade = 1, mais = {}) => ({
  descricao,
  tipo: "Ferramenta",
  quantidade,
  ...mais,
});
/** Só o que importa em cada teste: o nome, quantas e de qual peça. */
const resumo = (itens) =>
  itens.map(({ descricao, quantidade, ferramenta_id }) => [descricao, quantidade, ferramenta_id]);

describe("itensDaFuncao", () => {
  it("junta as duas listas da função, sem repetir o que está nas duas", () => {
    const funcao = {
      modelo_ferramentas: [{ ferramenta: "Alicate", quantidade: 2 }, { ferramenta: "Capacete" }],
      modelo_epi: JSON.stringify([{ item: "CAPACETE ", quantidade: 1 }, { item: "Botina" }]),
    };
    expect(itensDaFuncao(funcao)).toEqual([
      pede("Alicate", 2),
      pede("Capacete"),
      { ...pede("Botina"), tipo: "EPI" },
    ]);
  });

  it("luva e manga isolantes vão aos pares: cada mão é uma peça, com o seu número de série", () => {
    const funcao = {
      modelo_epi: [
        { item: "Luva de borracha isolante 17kV", quantidade: 1 },
        { item: "Manga isolante", quantidade: 4 },
        { item: "Luva de vaqueta", quantidade: 1 },
      ],
    };
    expect(itensDaFuncao(funcao).map((item) => item.quantidade)).toEqual([2, 4, 1]);
  });

  it("sem função, ou com linha sem nome, não inventa item", () => {
    expect(itensDaFuncao(undefined)).toEqual([]);
    expect(itensDaFuncao({ modelo_ferramentas: [{ ferramenta: " " }] })).toEqual([]);
  });
});

describe("oQueFalta", () => {
  it("tira o que já está com a pessoa, pelo nome e pela quantidade", () => {
    const pedidos = [pede("Alicate", 2), pede("Botina"), pede("Talha")];
    const comEle = [peca("p1", "ALICATE"), peca("p2", "Botina", { quantidade_estoque: 3 })];
    expect(oQueFalta(pedidos, comEle)).toEqual([pede("Alicate"), pede("Talha")]);
  });

  it("no caminhão a mesma ferramenta aparece várias vezes na lista: desconta uma de cada vez", () => {
    const lista = [pede("Cone"), pede("Cone"), pede("Cone")];
    expect(oQueFalta(lista, [peca("p1", "Cone"), peca("p2", "Cone")])).toEqual([pede("Cone")]);
  });
});

describe("itensDoPedido", () => {
  const luva = { descricao: "Luva", tipo: "EPI", quantidade: 1 };

  it("o que saiu tem a data e quem entregou; no pedido antigo era um só para todos", () => {
    const itens = [
      { ...luva, quantidade_entregue: 1, conferido: true },
      {
        ...luva,
        quantidade_entregue: 1,
        data_entrega: "2026-12-20",
        responsavel_entrega: "Bia",
      },
      { ...luva, conferido: true },
    ];
    const pedido = { itens, data_entrega: "2026-12-24", responsavel_entrega_nome: "Ana" };
    expect(itensDoPedido(pedido)).toEqual([
      {
        ...luva,
        quantidade_entregue: 1,
        data_entrega: "2026-12-24",
        responsavel_entrega: "Ana",
      },
      {
        ...luva,
        quantidade_entregue: 1,
        data_entrega: "2026-12-20",
        responsavel_entrega: "Bia",
      },
      { ...luva, quantidade_entregue: 0 },
    ]);
  });

  it("entrega desfeita: a marca ficou, mas sem data o item não saiu", () => {
    const itens = JSON.stringify([{ item: "Luva", tipo: "EPI", quantidade_entregue: 1 }]);
    expect(itensDoPedido({ itens, data_entrega: null })).toEqual([
      { ...luva, quantidade_entregue: 0 },
    ]);
  });
});

describe("separarPecas", () => {
  it("acha pelo nome, sem ligar para acento, maiúscula ou espaço, e traz os números da peça", () => {
    const luva = peca("p1", "Luva de Proteção ", {
      tipo: "EPI",
      ca: "123",
      numero_serie: "S1",
      numero_laudo: "L1",
    });
    expect(separarPecas([pede("LUVA DE PROTECAO")], [luva])).toEqual([
      {
        descricao: "LUVA DE PROTECAO",
        tipo: "EPI",
        quantidade: 1,
        quantidade_entregue: 0,
        ferramenta_id: "p1",
        ca: "123",
        numero_serie: "S1",
        numero_laudo: "L1",
      },
    ]);
  });

  it("uma peça por unidade: pedido de 3 com 2 no estoque vira 3 linhas, e uma fica sem peça", () => {
    const livres = [peca("p1", "Botina"), peca("p2", "Botina")];
    expect(resumo(separarPecas([pede("Botina", 3)], livres))).toEqual([
      ["Botina", 1, "p1"],
      ["Botina", 1, "p2"],
      ["Botina", 1, null],
    ]);
  });

  it("o lote serve a vários itens enquanto tiver saldo", () => {
    const livres = [peca("p7", "Luva", { quantidade_estoque: 3 })];
    expect(resumo(separarPecas([pede("Luva", 2), pede("Luva", 2)], livres))).toEqual([
      ["Luva", 2, "p7"],
      ["Luva", 1, "p7"],
      ["Luva", 1, null],
    ]);
  });

  it("peça com estoque zero no cadastro, mas que está ali, pode sair", () => {
    const trena = peca("p5", "Trena", { quantidade_estoque: 0 });
    expect(resumo(separarPecas([pede("Trena")], [trena]))).toEqual([["Trena", 1, "p5"]]);
  });

  it("a peça marcada no pedido fica com quem marcou, mesmo que outra linha venha antes", () => {
    const livres = [peca("p1", "Alicate"), peca("p2", "Alicate")];
    const itens = [pede("Alicate"), pede("Alicate", 1, { ferramenta_id: "p1" })];
    expect(resumo(separarPecas(itens, livres))).toEqual([
      ["Alicate", 1, "p2"],
      ["Alicate", 1, "p1"],
    ]);
  });

  it("não escolhe sozinha peça com laudo vencido, mas respeita a que alguém marcou", () => {
    const vencida = peca("p1", "Luva 17kV", { data_vencimento_laudo: "2026-01-10" });
    const emDia = peca("p2", "Luva 17kV", { data_vencimento_laudo: "2099-01-10" });
    const pedido = [pede("Luva 17kV", 2)];
    expect(resumo(separarPecas(pedido, [vencida, emDia]))).toEqual([
      ["Luva 17kV", 1, "p2"],
      ["Luva 17kV", 1, null],
    ]);
    const marcada = [pede("Luva 17kV", 1, { ferramenta_id: "p1" })];
    expect(resumo(separarPecas(marcada, [vencida]))).toEqual([["Luva 17kV", 1, "p1"]]);
  });

  it("na peça marcada vale o número corrigido no pedido", () => {
    const marcada = pede("Alicate", 1, { ferramenta_id: "p1", numero_serie: "S9", ca: "" });
    const noCadastro = peca("p1", "Alicate", { numero_serie: "S1", numero_laudo: "L1" });
    expect(separarPecas([marcada], [noCadastro])[0]).toMatchObject({
      numero_serie: "S9",
      numero_laudo: "L1",
    });
  });

  it("o pedido antigo guardava os números do dia: vale o laudo que a peça tem agora", () => {
    const antigo = pede("Luva", 1, { ferramenta_id: "p1", numero_serie: "S1", numero_laudo: "L1" });
    const agora = peca("p1", "Luva", { numero_serie: "S1", numero_laudo: "L2" });
    expect(separarPecas([antigo], [agora])[0].numero_laudo).toBe("L2");
  });

  it("a marcada que já saiu dá lugar a outra, e os números da antiga não vão junto", () => {
    const antiga = pede("Alicate", 1, {
      ferramenta_id: "p9",
      numero_serie: "S9",
      numero_laudo: "L9",
    });
    expect(separarPecas([antiga], [peca("p1", "Alicate", { numero_serie: "S1" })])).toEqual([
      expect.objectContaining({ ferramenta_id: "p1", numero_serie: "S1", numero_laudo: "" }),
    ]);
    expect(separarPecas([antiga], [])).toEqual([
      expect.objectContaining({ ferramenta_id: null, numero_serie: "", numero_laudo: "" }),
    ]);
  });

  it("sem peça, o que foi digitado no pedido fica", () => {
    const digitado = pede("Escada", 1, { numero_serie: "S5" });
    expect(separarPecas([digitado], [])[0].numero_serie).toBe("S5");
  });

  it("entrega pela metade: o que saiu vira uma linha pronta, e só o resto procura peça", () => {
    const metade = pede("Luva", 5, {
      ferramenta_id: "p7",
      quantidade_entregue: 2,
      data_entrega: "2026-12-20",
      responsavel_entrega: "Ana",
    });
    const [saiu, falta] = separarPecas([metade], [peca("p7", "Luva", { quantidade_estoque: 10 })]);
    expect(saiu).toEqual({ ...metade, quantidade: 2 });
    expect(falta).toMatchObject({ quantidade: 3, quantidade_entregue: 0 });
    expect(falta).not.toHaveProperty("data_entrega");
    expect(falta).not.toHaveProperty("responsavel_entrega");
  });

  it("o que já saiu inteiro não muda e não gasta peça", () => {
    const pronto = pede("Alicate", 1, { ferramenta_id: "p1", quantidade_entregue: 1 });
    expect(separarPecas([pronto], [peca("p2", "Alicate")])).toEqual([pronto]);
  });
});

describe("caDoItem", () => {
  it("lê o C.A. do pedido antigo, que ficava no campo do laudo, sem confundir com laudo de ferramenta", () => {
    expect(caDoItem({ tipo: "EPI", numero_laudo: "31469" })).toBe("31469");
    expect(caDoItem({ tipo: "EPI", numero_laudo: "L1", ca: "" })).toBe("");
    expect(caDoItem({ tipo: "Ferramenta", numero_laudo: "L1" })).toBe("");
  });

  it("a peça sem C.A. no cadastro não herda o número do pedido, que pode ser o laudo de outra", () => {
    const antigo = { ...pede("Capacete"), tipo: "EPI", numero_laudo: "31469" };
    expect(separarPecas([antigo], [])[0].ca).toBe("31469");
    const semCA = peca("p1", "Capacete", { tipo: "EPI", numero_laudo: "L1" });
    expect(separarPecas([antigo], [semCA])[0]).toMatchObject({ ca: "", numero_laudo: "L1" });
  });
});

describe("montarPedido e itensMarcados", () => {
  it("marca o que tem peça livre, separa o que não tem, e não pede o que a pessoa já tem", () => {
    const linhas = montarPedido(
      [pede("Trena"), pede("Alicate", 2), pede("Botina", 1, { tipo: "EPI" })],
      [peca("p9", "alicate")],
      [peca("p1", "Alicate"), peca("p2", "Trena")]
    );
    expect(linhas.map((l) => [l.descricao, l.quantidade, l.selecionado, l.aParte])).toEqual([
      ["Alicate", 1, true, false],
      ["Botina", 1, false, true],
      ["Trena", 1, true, false],
    ]);
  });

  const trena = peca("p2", "Trena", { numero_serie: "S7", numero_laudo: "L7" });

  it("o pedido leva só o que foi marcado, sem as marcas da tela nem os números que a peça já tem", () => {
    const linhas = montarPedido([pede("Trena"), pede("Botina", 1, { tipo: "EPI" })], [], [trena]);
    expect(itensMarcados(linhas, [trena])).toEqual([
      {
        descricao: "Trena",
        tipo: "Ferramenta",
        quantidade: 1,
        ca: "",
        numero_serie: "",
        numero_laudo: "",
        ferramenta_id: "p2",
      },
    ]);
  });

  it("o número corrigido, ou digitado sem peça, vai no pedido; a peça que mudou depois manda no resto", () => {
    const [linha] = montarPedido([pede("Trena")], [], [trena]);
    const corrigida = { ...linha, numero_serie: "S8" };
    const semPeca = {
      ...pede("Escada"),
      selecionado: true,
      ferramenta_id: null,
      numero_serie: "S5",
    };
    const itens = itensMarcados([corrigida, semPeca], [trena]);
    expect(itens.map((item) => item.numero_serie)).toEqual(["S8", "S5"]);
    const agora = { ...trena, numero_laudo: "L9" };
    expect(separarPecas(itens, [agora])[0]).toMatchObject({
      numero_serie: "S8",
      numero_laudo: "L9",
    });
  });
});

describe("tipoDoPedido", () => {
  it("diz se vai ferramenta, EPI ou os dois", () => {
    const [ferramenta, epi] = [pede("Trena"), pede("Botina", 1, { tipo: "EPI" })];
    expect(tipoDoPedido([ferramenta])).toBe("Ferramentas");
    expect(tipoDoPedido([epi])).toBe("EPIs");
    expect(tipoDoPedido([ferramenta, epi])).toBe("Ferramentas e EPIs");
  });
});

describe("aindaPodeMudar", () => {
  it("enquanto nada saiu: o pedido aberto muda, e o cancelado pode voltar", () => {
    const itens = [pede("Trena"), pede("Alicate")];
    expect(aindaPodeMudar({ status: "Pendente", itens })).toBe(true);
    const entregue = { ...itens[0], quantidade_entregue: 1, data_entrega: "2026-12-23" };
    expect(aindaPodeMudar({ status: "Pendente", itens: [entregue, itens[1]] })).toBe(false);
    expect(aindaPodeMudar({ status: "Cancelada", itens })).toBe(true);
    expect(aindaPodeMudar({ status: "Cancelada", itens: [entregue] })).toBe(false);
    expect(aindaPodeMudar({ status: "Entregue", itens })).toBe(false);
    expect(aindaPodeMudar(null)).toBe(false);
  });
});

describe("resumoDoPedido e perguntaDeCancelar", () => {
  const saiu = (item) => ({
    ...item,
    quantidade_entregue: item.quantidade,
    data_entrega: "2026-12-23",
  });
  const luva = pede("Luva", 2);

  it("antes de sair: quantos itens, pelo nome", () => {
    expect(resumoDoPedido({ itens: [pede("Trena")] })).toBe("1 item");
    // a linha dividida em duas peças é um item só
    expect(resumoDoPedido({ itens: [pede("Trena"), luva, pede("Luva", 3)] })).toBe("2 itens");
    expect(perguntaDeCancelar({ itens: [luva] }, "Maria")).toBe("Cancelar a solicitação de Maria?");
  });

  it("saiu uma parte: diz quanto, e que ela continua com a pessoa", () => {
    const itens = [saiu(luva), pede("Luva", 3), pede("Trena")];
    expect(resumoDoPedido({ itens })).toBe("2 itens • saíram 2 de 6");
    expect(perguntaDeCancelar({ itens }, "Maria")).toContain("continua com Maria");
    expect(resumoDoPedido({ itens: [saiu(luva)] })).toBe("1 item");
  });
});

describe("trocarPeca", () => {
  it("os números passam a ser os da peça nova, e a conferência recomeça", () => {
    const linha = {
      ...pede("Alicate", 1, { ferramenta_id: "p1", numero_serie: "S1", numero_laudo: "L1" }),
      quantidade_entregue: 1,
    };
    expect(trocarPeca(linha, peca("p2", "Alicate 8 pol.", { numero_serie: "S2" }))).toEqual([
      {
        ...pede("Alicate"),
        ferramenta_id: "p2",
        ca: "",
        numero_serie: "S2",
        numero_laudo: "",
        quantidade_entregue: 0,
      },
    ]);
  });

  it("peça que não dá para tudo: o resto continua noutra linha, sem peça", () => {
    expect(resumo(trocarPeca(pede("Botina", 3), peca("p1", "Botina 42")))).toEqual([
      ["Botina", 1, "p1"],
      ["Botina", 2, null],
    ]);
  });
});

describe("sobras", () => {
  it("não oferece de novo a peça que outra linha já pegou, e desconta do lote", () => {
    const livres = [peca("p1", "Alicate"), peca("p7", "Luva", { quantidade_estoque: 5 })];
    const linhas = [
      pede("Alicate", 1, { ferramenta_id: "p1" }),
      pede("Luva", 2, { ferramenta_id: "p7" }),
      pede("Talha", 1, { ferramenta_id: null }),
    ];
    expect(sobras(livres, linhas).map((p) => [p.id, p.quantidade_estoque])).toEqual([["p7", 3]]);
  });
});

describe("lerPedidos", () => {
  it("o pedido que espera entrega aparece, mesmo mais antigo que os últimos", async () => {
    const pedidos = [
      { id: "de hoje", status: "Entregue" },
      { id: "de ontem", status: "Pendente" },
      { id: "antigo, esperando", status: "Pendente" },
      { id: "antigo, entregue", status: "Entregue" },
    ];
    const EntregaFerramental = {
      filter: async ({ status }, ordem, quantos) =>
        pedidos.filter((pedido) => !status || pedido.status === status).slice(0, quantos),
    };
    const lidos = await lerPedidos({ EntregaFerramental }, "e1", 2);
    expect(lidos.map(({ id }) => id)).toEqual(["de hoje", "de ontem", "antigo, esperando"]);
  });
});

describe("entregar", () => {
  it("fecha a linha com o dia e quem entregou, e o que não saiu continua em aberto", () => {
    const linha = pede("Luva", 5, { ferramenta_id: "p7", quantidade_entregue: 2 });
    const quando = { data_entrega: "2026-12-24", responsavel_entrega: "Ana" };
    expect(entregar(linha, quando)).toEqual({
      saiu: { ...linha, ...quando, quantidade: 2 },
      falta: [{ ...linha, quantidade: 3, quantidade_entregue: 0 }],
    });
    expect(entregar({ ...linha, quantidade: 2 }, quando).falta).toEqual([]);
  });
});
