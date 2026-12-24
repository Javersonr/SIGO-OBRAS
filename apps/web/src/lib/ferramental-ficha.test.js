import { describe, expect, it } from "vitest";
import { dataOuEspaco, entregasDe, linhasDaFicha, paginasDaFicha } from "./ferramental-ficha";

/** As três tabelas de mentira. Cada consulta guarda o filtro, para o teste conferir. */
const banco = ({ movimentos = [], pecas = [], pedidos = [] }) => {
  const filtros = {};
  const tabela = (nome, linhas) => ({
    filter: async (filtro) => {
      filtros[nome] = filtro;
      return linhas;
    },
  });
  return {
    filtros,
    MovimentacaoFerramenta: tabela("movimentos", movimentos),
    Ferramenta: tabela("pecas", pecas),
    EntregaFerramental: tabela("pedidos", pedidos),
  };
};

describe("entregasDe", () => {
  const entrega = {
    ferramenta_id: "p1",
    ferramenta_descricao: "Capacete",
    tipo_movimentacao: "Entrega para Funcionário",
    quantidade: 1,
    data_movimentacao: "2026-12-20T00:00:00+00:00",
    data_devolucao: null,
    usuario_nome: "Almoxarife Teste",
    assinatura_url: "docs/a.png",
  };
  const devolucao = {
    ...entrega,
    tipo_movimentacao: "Devolução",
    data_movimentacao: "2026-12-23T00:00:00+00:00",
  };
  const capacete = {
    id: "p1",
    tipo: "EPI",
    descricao: "Capacete",
    ca: "31469",
    numero_serie: "S1",
  };
  const item = { tipo: "EPI", descricao: "Capacete", ferramenta_id: "p1", quantidade_entregue: 1 };
  const pedido = (itens) => ({
    itens,
    data_entrega: "2026-12-20",
    responsavel_entrega_nome: "Ana",
  });
  const ler = (dados) => entregasDe(banco(dados), "f1", "e1");
  /** O que muda em cada caso: o nome e as duas datas. */
  const datas = (linhas) => linhas.map((l) => [l.descricao, l.retirada, l.devolucao]);

  it("junta a entrega com o cadastro da peça", async () => {
    const entidades = banco({
      movimentos: [{ ...entrega, data_devolucao: "2026-12-23" }],
      pecas: [capacete],
    });
    expect(await entregasDe(entidades, "f1", "e1")).toEqual([
      {
        ferramenta_id: "p1",
        tipo: "EPI",
        descricao: "Capacete",
        quantidade: 1,
        ca: "31469",
        numero_serie: "S1",
        retirada: "2026-12-20T00:00:00+00:00",
        devolucao: "2026-12-23",
        responsavel: "Almoxarife Teste",
        assinatura_url: "docs/a.png",
      },
    ]);
    // a peça apagada depois da entrega continua na ficha
    expect(entidades.filtros.pecas).toEqual({ empresa_id: "e1", includeDeleted: true });
  });

  it("entrega antiga só está no pedido: vem de lá, com o C.A. do formato antigo", async () => {
    const itens = [
      { tipo: "EPI", descricao: "Botina", numero_laudo: "77", quantidade_entregue: 1 },
      { tipo: "EPI", descricao: "Óculos", quantidade: 1, quantidade_entregue: 0 },
    ];
    expect(await ler({ pedidos: [pedido(JSON.stringify(itens))] })).toEqual([
      expect.objectContaining({
        descricao: "Botina",
        ca: "77",
        retirada: "2026-12-20",
        responsavel: "Ana",
      }),
    ]);
  });

  it("a mesma entrega no pedido e nas movimentações é uma linha só", async () => {
    const dados = { movimentos: [entrega], pecas: [capacete], pedidos: [pedido([item])] };
    expect(await ler(dados)).toHaveLength(1);
  });

  it("devolveu uma peça da entrega antiga: a data entra na linha dela", async () => {
    const dados = { movimentos: [devolucao], pecas: [capacete], pedidos: [pedido([item])] };
    expect(datas(await ler(dados))).toEqual([
      ["Capacete", "2026-12-20", "2026-12-23T00:00:00+00:00"],
    ]);
  });

  it("registro antigo de entrega não conta como devolução", async () => {
    const antiga = { ...entrega, tipo_movimentacao: "Entrega" };
    const dados = { movimentos: [antiga], pecas: [capacete], pedidos: [pedido([item])] };
    expect(datas(await ler(dados))).toEqual([["Capacete", "2026-12-20", undefined]]);
  });

  it("peça que está com a pessoa sem registro de entrega: entra sem data", async () => {
    const comEla = { ...capacete, funcionario_id: "f1", quantidade_estoque: 2 };
    const pecas = [comEla, { ...comEla, id: "p2", deleted_at: "2026-12-01" }];
    const [linha, ...resto] = await ler({ pecas });
    expect(linha).toMatchObject({ descricao: "Capacete", quantidade: 2, ca: "31469" });
    expect(linha.retirada).toBeUndefined();
    expect(resto).toEqual([]);
    // devolveu: some do nome dela, mas a devolução fica na ficha
    expect(datas(await ler({ movimentos: [devolucao], pecas: [capacete] }))).toEqual([
      ["Capacete", undefined, "2026-12-23T00:00:00+00:00"],
    ]);
  });

  it("recebeu, devolveu e recebeu de novo a mesma peça: as duas entregas aparecem", async () => {
    const denovo = { ...entrega, data_movimentacao: "2026-12-24T00:00:00+00:00" };
    const dados = {
      movimentos: [devolucao, denovo],
      pecas: [{ ...capacete, funcionario_id: "f1" }],
      pedidos: [pedido([item])],
    };
    expect(datas(await ler(dados))).toEqual([
      ["Capacete", "2026-12-24T00:00:00+00:00", null],
      ["Capacete", "2026-12-20", "2026-12-23T00:00:00+00:00"],
    ]);
  });
});

describe("linhasDaFicha", () => {
  const entrega = (descricao, mais = {}) => ({
    tipo: "Ferramenta",
    descricao,
    quantidade: 1,
    retirada: "2026-12-20",
    ...mais,
  });
  const resumo = (linhas) => linhas.map((l) => [l.descricao, l.quantidade, l.retirada]);

  it("uma linha por entrega, e em branco só o que ainda falta", () => {
    const modelo = [
      { ferramenta: "Alicate", quantidade: 2 },
      { ferramenta: "Talha", quantidade: 1 },
    ];
    expect(
      resumo(linhasDaFicha("Ferramenta", modelo, [entrega("Alicate"), entrega("Talha")]))
    ).toEqual([
      ["Alicate", 1, "2026-12-20"],
      ["Alicate", 1, undefined],
      ["Talha", 1, "2026-12-20"],
    ]);
  });

  it("devolveu: a linha fica, e a função volta a pedir", () => {
    const devolvida = entrega("Talha", { devolucao: "2026-12-22" });
    expect(resumo(linhasDaFicha("Ferramenta", [{ ferramenta: "Talha" }], [devolvida]))).toEqual([
      ["Talha", 1, "2026-12-20"],
      ["Talha", 1, undefined],
    ]);
  });

  it("EPI que está na lista de ferramentas da função sai na ficha de EPI", () => {
    const modelo = [{ ferramenta: "Capacete" }];
    const capacete = entrega("Capacete", { tipo: "EPI" });
    expect(linhasDaFicha("Ferramenta", modelo, [capacete])).toEqual([]);
    expect(linhasDaFicha("EPI", [], [capacete])).toEqual([capacete]);
  });
});

describe("no papel", () => {
  it("página de 45 linhas, e a ficha vazia tem uma", () => {
    const linhas = Array.from({ length: 100 }, (_, i) => i);
    expect(paginasDaFicha(linhas).map((pagina) => pagina.length)).toEqual([45, 45, 10]);
    expect(paginasDaFicha([])).toEqual([[]]);
  });

  it("sem data, o espaço para escrever", () => {
    expect(dataOuEspaco("2026-12-20T00:00:00+00:00")).toBe("20/12/2026");
    expect(dataOuEspaco(null)).toBe("__/__/____");
  });
});
