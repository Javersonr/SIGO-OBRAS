import { describe, expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import { carregarPainelCompras } from "./painel-compras";

const HOJE = new Date(2026, 11, 28, 10); // 28/12/2026
const daEmpresa = (linha, i) => ({ id: `x${i}`, empresa_id: "e1", ...linha });
const carregar = (dados) =>
  carregarPainelCompras(
    bancoDeTeste(
      Object.fromEntries(Object.entries(dados).map(([t, linhas]) => [t, linhas.map(daEmpresa)]))
    ).sigo,
    "e1",
    HOJE
  );

describe("carregarPainelCompras", () => {
  it("pedido aberto é o que ainda não chegou todo; o valor é o total do pedido", async () => {
    // as situações que o banco aceita (pedido_compra_status_check)
    const pedido_compra = [
      ["Emitido", 100],
      ["Enviado", 20],
      ["Confirmado", 3],
      ["Em Trânsito", 0.4],
      ["Entregue Parcial", 0.05],
      ["Entregue", 1000],
      ["Cancelado", 99999],
    ].map(([status, total]) => ({ status, total, fornecedor_id: "f1" }));
    expect(await carregar({ pedido_compra })).toMatchObject({
      pedPendentes: 5,
      valorPendente: 123.45,
      pedEntregues: 1,
      valorPedidos: 1123.45, // o cancelado fica fora
    });
  });

  it("pedido sem total não estraga a soma", async () => {
    const pedido_compra = [
      { status: "Emitido", total: null },
      { status: "Emitido", total: 7 },
    ];
    expect(await carregar({ pedido_compra })).toMatchObject({ pedPendentes: 2, valorPendente: 7 });
  });

  it("solicitações por aprovar, cotações em andamento e pedidos por mês", async () => {
    const painel = await carregar({
      solicitacao_compra: ["Pendente Aprovação", "Aprovada", "Aprovada"].map((status) => ({
        status,
      })),
      cotacao: ["Aberta", "Enviada aos Fornecedores", "Aguardando Respostas", "Aprovada"].map(
        (status) => ({ status })
      ),
      pedido_compra: ["2026-12-02T15:00:00Z", "2026-11-30T15:00:00Z", "2026-05-10T15:00:00Z"].map(
        (created_at) => ({ status: "Emitido", created_at })
      ),
    });
    expect(painel).toMatchObject({ solPendentes: 1, solAprovadas: 2, cotAbertas: 3 });
    // maio está fora dos seis meses
    expect(painel.meses.map((m) => m.count)).toEqual([0, 0, 0, 0, 1, 1]);
  });
});
