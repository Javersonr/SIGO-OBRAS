import { describe, expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import { carregarPainelFinanceiro } from "./painel-financeiro";

const HOJE = new Date(2026, 11, 28, 10); // 28/12/2026
const lancamento = (dados, i) => ({
  id: `t${i}`,
  empresa_id: "e1",
  tipo: "Despesa",
  status: "em_aberto",
  valor: 100,
  data: "2026-12-01",
  created_at: "2026-12-05T15:00:00Z", // o dia em que foi digitado
  ...dados,
});
const carregar = (linhas, hoje = HOJE) =>
  carregarPainelFinanceiro(
    bancoDeTeste({ transacao_financeira: linhas.map(lancamento) }).sigo,
    "e1",
    hoje
  );

describe("carregarPainelFinanceiro", () => {
  it("empresa sem lançamento abre o quadro zerado", async () => {
    expect(await carregar([])).toMatchObject({ receitasMes: 0, despesasMes: 0, saldoMes: 0 });
  });

  it("o mês é o do pagamento, ou o do vencimento se está em aberto, e não o dia em que foi digitado", async () => {
    const painel = await carregar([
      {
        tipo: "Receita",
        status: "Pago",
        valor: 900,
        data_vencimento: "2026-11-20",
        data_pagamento: "2026-12-02",
      },
      {
        status: "pago",
        valor: 40,
        data_vencimento: "2026-12-10",
        data_pagamento: "2026-10-30",
      },
      { valor: 250, data_vencimento: "2026-12-31", created_at: "2026-08-01T15:00:00Z" },
      { valor: 7000, data_vencimento: "2027-01-05" },
    ]);
    expect(painel).toMatchObject({ receitasMes: 900, despesasMes: 250, saldoMes: 650 });
    expect(painel.meses.map((m) => m.despesas)).toEqual([0, 0, 0, 40, 0, 250]);
  });

  it("cancelado, pré-lançamento e imposto já descontado da medição não entram", async () => {
    const painel = await carregar(
      [
        { status: "cancelado" },
        { status: "pre_lancamento" },
        { status: "pago", referencia_tipo: "medicao_obra_imposto", data_pagamento: "2026-12-03" },
        { valor: 5 },
      ].map((t) => ({ data_vencimento: "2026-12-20", ...t }))
    );
    expect(painel.despesasMes).toBe(5);
  });

  it("conta parcelada: cada parcela no seu mês", async () => {
    const { meses, valorVencidos, vencidos } = await carregar([
      {
        valor: 300,
        parcelado: true,
        data_vencimento: "2026-11-10",
        parcelas: [
          {
            valor: 100,
            data_vencimento: "2026-11-10",
            status: "pago",
            data_pagamento: "2026-11-09",
          },
          { valor: 100, data_vencimento: "2026-12-10", status: "em_aberto" },
          { valor: 100, data_vencimento: "2027-01-10", status: "em_aberto" },
        ],
      },
    ]);
    expect(meses.map((m) => m.despesas)).toEqual([0, 0, 0, 0, 100, 100]);
    expect({ vencidos, valorVencidos }).toEqual({ vencidos: 1, valorVencidos: 100 });
  });

  it("vencido é o que está em aberto e passou do dia; o que vence hoje ainda não venceu", async () => {
    const painel = await carregar([
      { data_vencimento: "2026-12-27", valor: 1 },
      { data_vencimento: "2026-12-28", valor: 2 },
      { data_vencimento: "2027-01-04", valor: 4 },
      { data_vencimento: "2027-01-05", valor: 8 },
      { data_vencimento: "2026-12-01", valor: 16, status: "cancelado" },
      { data_vencimento: "2026-12-01", valor: 32, status: "Realizado" },
    ]);
    expect(painel).toMatchObject({
      vencidos: 1,
      valorVencidos: 1,
      vencendo: 2,
      valorVencendo: 6,
    });
  });
});
