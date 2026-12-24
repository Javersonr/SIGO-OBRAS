import { describe, expect, it, vi } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import { gerarPedidosDaCotacao, temPedidoAGerar } from "./pedido-da-cotacao";

const HOJE = "2026-12-24";
const daEmpresa = (linha) => ({ empresa_id: "e1", ...linha });
const COTACAO = daEmpresa({
  id: "c1",
  solicitacao_id: "s1",
  projeto_id: "o1",
  projeto_nome: "Praça",
  status: "Aprovada",
  valor_aprovado: 2900,
});
const resposta = (id, item_id, fornecedor_id, valor_unitario, aprovado) =>
  daEmpresa({ id, cotacao_id: "c1", item_id, fornecedor_id, valor_unitario, aprovado });

/** Compra dividida: o cabo saiu para B (100 × 11) e o poste para A (2 × 900). */
const banco = ({ cotacao, solicitacao, poste = 900, pedidos = [] } = {}) =>
  bancoDeTeste({
    cotacao: [{ ...COTACAO, ...cotacao }],
    solicitacao_compra: [daEmpresa({ id: "s1", status: "Cotação Aprovada", ...solicitacao })],
    solicitacao_compra_item: [
      daEmpresa({ id: "si1", solicitacao_id: "s1", material_id: "m1" }),
      daEmpresa({ id: "si2", solicitacao_id: "s1" }),
    ],
    cotacao_item: [
      { id: "i1", solicitacao_item_id: "si1", descricao: "Cabo", quantidade: 100, unidade: "M" },
      { id: "i2", solicitacao_item_id: "si2", descricao: "Poste", quantidade: 2, unidade: "UN" },
    ].map((item) => daEmpresa({ cotacao_id: "c1", ...item })),
    cotacao_fornecedor: [
      daEmpresa({ id: "cf1", cotacao_id: "c1", fornecedor_id: "f1", fornecedor_nome: "Loja A" }),
      daEmpresa({ id: "cf2", cotacao_id: "c1", fornecedor_id: "f2", fornecedor_nome: "Loja B" }),
    ],
    cotacao_resposta: [
      resposta("r1", "i1", "f1", 12.5, false),
      resposta("r2", "i1", "f2", 11, true),
      resposta("r3", "i2", "f1", poste, true),
      resposta("r4", "i2", "f2", 950, null),
    ],
    pedido_compra: pedidos.map(daEmpresa),
  });

const gerar = (sigo) => gerarPedidosDaCotacao(sigo, COTACAO, HOJE);
const vivos = (linhas) => linhas("pedido_compra").filter((p) => !p.deleted_at);

describe("gerarPedidosDaCotacao", () => {
  it("faz um pedido por vencedor, com a quantidade do item e o material que entra no estoque", async () => {
    const { sigo, linhas } = banco({
      pedidos: [
        { id: "a", numero: "PC2026-0007", status: "Entregue" },
        { id: "b", numero: "PC2025-0042", status: "Entregue" },
        { id: "c", numero: "PC-202612-001", status: "Entregue" }, // pedido direto: outra numeração
      ],
    });
    const { ok, mensagem } = await gerar(sigo);
    expect(ok).toBe(true);
    expect(mensagem).toContain("PC2026-0008");
    expect(mensagem).toContain("Loja A");

    const pedidos = linhas("pedido_compra").slice(3);
    const geral = {
      cotacao_id: "c1",
      solicitacao_id: "s1",
      projeto_id: "o1",
      projeto_nome: "Praça",
      status: "Emitido",
      data_emissao: HOJE,
    };
    expect(pedidos).toMatchObject([
      {
        ...geral,
        numero: "PC2026-0008",
        fornecedor_id: "f2",
        fornecedor_nome: "Loja B",
        total: 1100,
      },
      {
        ...geral,
        numero: "PC2026-0009",
        fornecedor_id: "f1",
        fornecedor_nome: "Loja A",
        total: 1800,
      },
    ]);
    expect(linhas("pedido_compra_item")).toMatchObject([
      {
        pedido_id: pedidos[0].id,
        material_id: "m1",
        descricao: "Cabo",
        quantidade: 100,
        unidade: "M",
        valor_unitario: 11,
        valor_total: 1100,
      },
      { pedido_id: pedidos[1].id, material_id: null, descricao: "Poste", valor_total: 1800 },
    ]);
    expect(linhas("solicitacao_compra")).toMatchObject([{ status: "Pedido Gerado" }]);
    expect(linhas("cotacao")).toMatchObject([{ status: "Aprovada" }]);
  });

  it("clicar de novo não repete o pedido", async () => {
    const { sigo, linhas } = banco();
    await gerar(sigo);
    const { ok, mensagem } = await gerar(sigo);
    expect(ok).toBe(false);
    expect(mensagem).toContain("PC2026-0001");
    expect(linhas("pedido_compra")).toHaveLength(2);
  });

  it("se cair no meio, não deixa pedido sem item, e a nova tentativa só faz o que falta", async () => {
    const { sigo, linhas } = banco();
    const { PedidoCompraItem } = sigo.entities;
    const gravar = PedidoCompraItem.bulkCreate;
    vi.spyOn(PedidoCompraItem, "bulkCreate")
      .mockImplementationOnce(gravar)
      .mockRejectedValueOnce(new Error("sem internet"));
    await expect(gerar(sigo)).rejects.toThrow("sem internet");
    expect(vivos(linhas)).toMatchObject([{ fornecedor_id: "f2" }]);

    expect((await gerar(sigo)).ok).toBe(true);
    expect(vivos(linhas).map((p) => p.fornecedor_id)).toEqual(["f2", "f1"]);
    expect(linhas("pedido_compra_item").map((i) => i.descricao)).toEqual(["Cabo", "Poste"]);
    expect(linhas("solicitacao_compra")).toMatchObject([{ status: "Pedido Gerado" }]);
  });

  it("se cair só no fim, clicar de novo termina de marcar a solicitação", async () => {
    const { sigo, linhas } = banco();
    vi.spyOn(sigo.entities.SolicitacaoCompra, "update").mockRejectedValueOnce(new Error("queda"));
    await expect(gerar(sigo)).rejects.toThrow("queda");
    expect((await gerar(sigo)).mensagem).toContain("já tem pedido");
    expect(linhas("pedido_compra")).toHaveLength(2);
    expect(linhas("solicitacao_compra")).toMatchObject([{ status: "Pedido Gerado" }]);
  });

  it("total com meio centavo: o arredondamento do banco não passa por preço mudado", async () => {
    const { sigo, linhas } = banco({ cotacao: { valor_aprovado: 1.01 } });
    linhas("cotacao_item")[0].quantidade = 1;
    linhas("cotacao_resposta")[1].valor_unitario = 1.005; // o navegador arredonda para 1,00
    linhas("cotacao_resposta")[2].aprovado = false;
    expect((await gerar(sigo)).mensagem).toContain("Loja B");
  });

  it("cotação antiga, aprovada sem marcar os preços: pede para aprovar de novo", async () => {
    const { sigo, linhas } = banco({ cotacao: { valor_aprovado: null } });
    for (const r of linhas("cotacao_resposta")) r.aprovado = null;
    expect((await gerar(sigo)).mensagem).toContain("aprove de novo");
  });

  it.each([
    ["o preço mudou depois da aprovação", { poste: 990 }, "aprove de novo"],
    ["a cotação não está mais aprovada", { cotacao: { status: "Cancelada" } }, "não está aprovada"],
    [
      "a solicitação voltou para aprovação",
      { solicitacao: { status: "Pendente Aprovação" } },
      "voltou para aprovação",
    ],
  ])("para antes de gravar quando %s", async (_caso, dados, aviso) => {
    const { sigo, linhas } = banco(dados);
    const { ok, mensagem } = await gerar(sigo);
    expect(ok).toBe(false);
    expect(mensagem).toContain(aviso);
    expect(linhas("pedido_compra")).toEqual([]);
  });

  it("o pedido cancelado não conta: dá para gerar outro", async () => {
    const { sigo } = banco({
      pedidos: [
        {
          id: "p",
          cotacao_id: "c1",
          fornecedor_id: "f1",
          numero: "PC2026-0001",
          status: "Cancelado",
        },
      ],
    });
    expect((await gerar(sigo)).mensagem).toContain("Loja A");
  });
});

describe("temPedidoAGerar: quando o botão aparece", () => {
  const pedido = { cotacao_id: "c1", status: "Emitido" };
  const aparece = (pedidos, solicitacao, status = "Aprovada") =>
    temPedidoAGerar({ ...COTACAO, status }, pedidos, [{ id: "s1", status: solicitacao }]);

  it("na cotação aprovada, até todos os pedidos saírem", () => {
    expect(aparece([], "Cotação Aprovada")).toBe(true);
    expect(aparece([pedido], "Cotação Aprovada")).toBe(true); // caiu no meio
    expect(aparece([pedido], "Pedido Gerado")).toBe(false);
    expect(aparece([{ ...pedido, status: "Cancelado" }], "Pedido Gerado")).toBe(true);
    expect(aparece([], "Em Cotação", "Respostas Recebidas")).toBe(false);
  });
});
