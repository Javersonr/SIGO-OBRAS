import { describe, expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import {
  agruparReservas,
  cancelarReserva,
  criarReserva,
  descontarReservas,
  materiaisDaReserva,
  projetosDaReserva,
  proximoNumeroDaReserva,
  quantidadePorProjeto,
} from "./reservas-estoque";

const linha = (id, status, grupo_id = "g1") => ({
  id,
  empresa_id: "e1",
  numero: "RES-001",
  grupo_id,
  status,
  quantidade_reservada: 5,
});

describe("agruparReservas", () => {
  it("junta os itens da mesma reserva; a antiga, sem grupo, fica sozinha", () => {
    const grupos = agruparReservas([
      linha("a", "Ativa"),
      linha("b", "Ativa"),
      linha("c", "Ativa", null),
    ]);
    expect(grupos.map((g) => [g.grupo_id, g.itens.map((i) => i.id)])).toEqual([
      ["g1", ["a", "b"]],
      ["c", ["c"]],
    ]);
  });

  it("continua ativa enquanto faltar a baixa de um item", () => {
    const situacao = (...itens) => agruparReservas(itens)[0].status;
    expect(situacao(linha("a", "Utilizada"), linha("b", "Ativa"))).toBe("Ativa");
    expect(situacao(linha("a", "Ativa"), linha("b", "Utilizada"))).toBe("Ativa");
    expect(situacao(linha("a", "Utilizada"), linha("b", "Utilizada"))).toBe("Utilizada");
  });

  it("com um item baixado e o resto cancelado é utilizada, em qualquer ordem que o banco devolva", () => {
    const [saiu, cancelado] = [linha("a", "Utilizada"), linha("b", "Cancelada")];
    expect(agruparReservas([saiu, cancelado])[0].status).toBe("Utilizada");
    expect(agruparReservas([cancelado, saiu])[0].status).toBe("Utilizada");
    expect(agruparReservas([cancelado])[0].status).toBe("Cancelada");
  });
});

describe("cancelarReserva", () => {
  it("cancela o que está ativo e não mexe no item que já saiu do estoque", async () => {
    const banco = bancoDeTeste({
      reserva_material: [linha("a", "Utilizada"), linha("b", "Ativa"), linha("x", "Ativa", "g2")],
    });
    const [grupo] = agruparReservas(banco.linhas("reserva_material"));
    await cancelarReserva(banco.sigo, grupo);
    expect(banco.linhas("reserva_material").map((r) => [r.id, r.status])).toEqual([
      ["a", "Utilizada"],
      ["b", "Cancelada"],
      ["x", "Ativa"],
    ]);
  });
});

describe("o que a lista mostra de cada reserva", () => {
  const grupo = (...itens) => agruparReservas(itens.map((i) => ({ grupo_id: "g1", ...i })))[0];

  it("todos os projetos e todos os materiais, sem repetir e em ordem", () => {
    // o banco devolve as linhas da mesma gravação em qualquer ordem
    const g = grupo(
      { id: "a", projeto_nome: "Praça", material_descricao: "Poste" },
      { id: "b", projeto_nome: "Escola", material_descricao: "Cabo" },
      { id: "c", projeto_nome: "Praça", material_descricao: "Cabo" },
      { id: "d", projeto_nome: "Escola", material_descricao: "Poste" }
    );
    expect(g.itens.map((i) => i.id)).toEqual(["b", "d", "c", "a"]);
    expect(projetosDaReserva(g)).toEqual(["Escola", "Praça"]);
    expect(materiaisDaReserva(g)).toEqual(["Cabo", "Poste"]);
  });

  it("a reserva antiga, sem material, não inventa nome", () => {
    const g = grupo({ id: "a", projeto_nome: null, material_descricao: null });
    expect(projetosDaReserva(g)).toEqual([]);
    expect(materiaisDaReserva(g)).toEqual([]);
  });
});

describe("descontarReservas: quanto falta comprar de cada linha do orçamento", () => {
  const RESERVAS = [
    { material_id: "cabo", quantidade_reservada: 10 },
    { material_id: "poste", quantidade_reservada: 4 },
    { material_id: "cabo", quantidade_reservada: 20.1 },
    { material_id: null, quantidade_reservada: 9 },
  ];
  const descontar = (...linhas) =>
    descontarReservas(
      linhas.map(([material_id, quantidade_original]) => ({ material_id, quantidade_original })),
      RESERVAS
    ).map((item) => [item.qtd_reservada, item.quantidade]);

  it("soma todas as reservas do material: uma por obra, ou mais de uma na mesma obra", () => {
    expect(descontar(["cabo", 40])).toEqual([[30.1, 9.9]]);
    expect(descontar(["cabo", 30])).toEqual([[30, 0]]);
  });

  it("o mesmo material em duas linhas desconta a reserva uma vez só", () => {
    expect(descontar(["cabo", 30], ["cabo", 30])).toEqual([
      [30, 0],
      [0.1, 29.9],
    ]);
  });

  it("sem reserva, ou sem material no cadastro, falta tudo", () => {
    expect(descontar(["fita", 1.2345], [null, 2], ["fita", null])).toEqual([
      [0, 1.2345],
      [0, 2],
      [0, 0],
    ]);
  });
});

describe("proximoNumeroDaReserva", () => {
  const depoisDe = (...numeros) => proximoNumeroDaReserva(numeros.map((numero) => ({ numero })));

  it("um a mais que o maior número usado, e não a contagem das linhas", () => {
    expect(depoisDe()).toBe("RES-0001");
    expect(depoisDe("RES-0001", "RES-0001", "RES-0001")).toBe("RES-0002"); // 3 materiais na mesma reserva
    expect(depoisDe("RES-0015", null, "RES-0007")).toBe("RES-0016");
    expect(depoisDe("RES-12345", "avulsa")).toBe("RES-12346");
  });
});

describe("quantidadePorProjeto: o que já vem escrito em cada material", () => {
  it("um projeto leva tudo o que está disponível", () => {
    expect(quantidadePorProjeto(120, 1)).toBe(120);
    expect(quantidadePorProjeto(1.005, 1)).toBe(1.005);
    expect(quantidadePorProjeto(120, 0)).toBe(120); // nenhum projeto escolhido ainda
  });

  it("mais de um projeto divide por igual, sem passar do que existe e sem partir peça", () => {
    expect(quantidadePorProjeto(10, 3)).toBe(3);
    expect(quantidadePorProjeto(1, 2)).toBe(0);
    expect(quantidadePorProjeto(30.5, 2)).toBe(15.25);
    expect(quantidadePorProjeto(0.1, 3)).toBe(0.033);
  });
});

describe("criarReserva", () => {
  const HOJE = "2026-12-30";
  const PRACA = { id: "p1", nome: "Praça" };
  const ESCOLA = { id: "p2", nome: "Escola" };
  const saldo = (id, material_descricao, quantidade_disponivel, unidade) => ({
    id,
    empresa_id: "e1",
    material_id: `m-${id}`,
    material_codigo: id.toUpperCase(),
    material_descricao,
    almoxarifado_id: "a1",
    almoxarifado_nome: "Central",
    quantidade_disponivel,
    unidade,
  });
  const CABO = saldo("cabo", "Cabo 16 mm²", 120, "M");
  const POSTE = saldo("poste", "Poste 9 m", 4, "PC");

  const reservar = async (pedido, { saldos = [CABO, POSTE], reservas = [] } = {}) => {
    const banco = bancoDeTeste({ estoque_saldo: saldos, reserva_material: reservas });
    const resposta = await criarReserva(
      banco.sigo,
      { empresa_id: "e1", data_necessidade: "", observacoes: "", ...pedido },
      HOJE
    );
    return { ...resposta, linhas: banco.linhas("reserva_material") };
  };

  it("grava cada material em cada projeto, tudo na mesma reserva", async () => {
    const { numero, recusa, linhas } = await reservar(
      {
        projetos: [PRACA, ESCOLA],
        itens: [
          { saldo: CABO, quantidade: "60" },
          { saldo: POSTE, quantidade: "2" },
        ],
        data_necessidade: "2027-01-10",
        solicitante_nome: "Ana",
        observacoes: "Primeira fase",
      },
      { reservas: [linha("velha", "Cancelada", null)] }
    );
    expect(recusa).toBeUndefined();
    expect(numero).toBe("RES-0002");
    const novas = linhas.filter((r) => r.id !== "velha");
    expect(
      novas.map((r) => [r.projeto_nome, r.material_descricao, r.quantidade_reservada])
    ).toEqual([
      ["Praça", "Cabo 16 mm²", 60],
      ["Praça", "Poste 9 m", 2],
      ["Escola", "Cabo 16 mm²", 60],
      ["Escola", "Poste 9 m", 2],
    ]);
    expect(novas[0]).toMatchObject({
      empresa_id: "e1",
      numero: "RES-0002",
      status: "Ativa",
      material_id: "m-cabo",
      material_codigo: "CABO",
      almoxarifado_id: "a1",
      almoxarifado_nome: "Central",
      projeto_id: "p1",
      unidade: "M",
      data_reserva: HOJE,
      data_necessidade: "2027-01-10",
      solicitante_nome: "Ana",
      observacoes: "Primeira fase",
    });
    // a coluna é uuid: o "grp_<hora>" de antes era recusado, e nenhuma reserva gravava
    expect(novas[0].grupo_id).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    expect(agruparReservas(linhas)).toHaveLength(2);
  });

  it("aceita a quantidade com vírgula e guarda três casas, como o banco", async () => {
    const { linhas } = await reservar({
      projetos: [PRACA],
      itens: [{ saldo: CABO, quantidade: "10,5004" }],
    });
    expect(linhas.map((r) => r.quantidade_reservada)).toEqual([10.5]);
  });

  it("sem projeto, sem material, sem quantidade ou com a data vencida, diz o que falta e não grava", async () => {
    const um = { projetos: [PRACA], itens: [{ saldo: CABO, quantidade: "1" }] };
    const casos = [
      [{ ...um, projetos: [] }, "Escolha ao menos um projeto."],
      [{ ...um, itens: [] }, "Escolha o material."],
      ...["", "0", "-3", "0,0004", "abc"].map((quantidade) => [
        { ...um, itens: [{ saldo: CABO, quantidade }] },
        "Informe a quantidade de Cabo 16 mm².",
      ]),
      [{ ...um, data_necessidade: "2026-12-29" }, "A data de necessidade já passou."],
    ];
    for (const [pedido, frase] of casos) {
      const { recusa, linhas } = await reservar(pedido);
      expect(recusa).toBe(frase);
      expect(linhas).toEqual([]);
    }
  });

  it("não reserva mais do que existe, somando os projetos", async () => {
    const poste = (quantidade, ...projetos) =>
      reservar({ projetos, itens: [{ saldo: POSTE, quantidade }] });
    expect((await poste("4", PRACA)).numero).toBe("RES-0001");
    expect(await poste("4,001", PRACA)).toMatchObject({
      recusa: "Só há 4 PC de Poste 9 m para reservar.",
      linhas: [],
    });
    expect((await poste("2", PRACA, ESCOLA)).numero).toBe("RES-0001");
    expect(await poste("3", PRACA, ESCOLA)).toMatchObject({
      recusa: "Só há 4 PC de Poste 9 m: não dá para reservar 3 PC em cada um dos 2 projetos.",
      linhas: [],
    });
  });

  it("pouco material para muitos projetos: diz quanto há e o que fazer", async () => {
    // a janela já vem com 0 nesse caso. Um metro ainda pode ser meio para cada; um poste, não
    const poste = { ...POSTE, quantidade_disponivel: 1 };
    const { recusa } = await reservar(
      { projetos: [PRACA, ESCOLA], itens: [{ saldo: poste, quantidade: 0 }] },
      { saldos: [poste] }
    );
    expect(recusa).toBe(
      "Só há 1 PC de Poste 9 m para os 2 projetos. Informe quanto vai para cada um ou escolha menos projetos."
    );
  });

  it("a conta com casas decimais não recusa o que cabe", async () => {
    const saldos = [saldo("fita", "Fita", 0.3, "KG")];
    const { numero } = await reservar(
      {
        projetos: [PRACA, ESCOLA, { id: "p3", nome: "Rua" }],
        itens: [{ saldo: saldos[0], quantidade: "0.1" }],
      },
      { saldos }
    );
    expect(numero).toBe("RES-0001");
  });

  it("vale o saldo do banco na hora de gravar, e não o que a tela mostrava", async () => {
    const pedido = { projetos: [PRACA], itens: [{ saldo: CABO, quantidade: "100" }] };
    // outra pessoa reservou 90 enquanto a janela estava aberta
    expect(
      await reservar(pedido, { saldos: [{ ...CABO, quantidade_disponivel: 30 }] })
    ).toMatchObject({ recusa: "Só há 30 M de Cabo 16 mm² para reservar.", linhas: [] });
    // e o saldo pode ter sumido
    expect((await reservar(pedido, { saldos: [POSTE] })).recusa).toBe(
      "Não há mais saldo de Cabo 16 mm² para reservar."
    );
  });

  it("a internet caiu ao gravar: não manda repetir, porque pode ter gravado", async () => {
    const { sigo } = bancoDeTeste({ estoque_saldo: [CABO] });
    const gravarComErro = (erro) =>
      criarReserva(
        {
          entities: {
            EstoqueSaldo: sigo.entities.EstoqueSaldo,
            ReservaMaterial: { filter: async () => [], bulkCreate: () => Promise.reject(erro) },
          },
        },
        { empresa_id: "e1", projetos: [PRACA], itens: [{ saldo: CABO, quantidade: "1" }] },
        HOJE
      );
    expect(await gravarComErro({ code: "", message: "Failed to fetch" })).toEqual({
      recusa:
        "A internet falhou e não deu para saber se gravou. Atualize a página e confira antes de tentar de novo.",
    });
    await expect(gravarComErro({ code: "42501" })).rejects.toEqual({ code: "42501" });
  });

  it("o nome que o saldo não tem vem da tela", async () => {
    const { linhas } = await reservar(
      { projetos: [PRACA], itens: [{ saldo: CABO, quantidade: "1" }] },
      { saldos: [{ ...CABO, material_descricao: null }] }
    );
    expect(linhas[0].material_descricao).toBe("Cabo 16 mm²");
  });
});
