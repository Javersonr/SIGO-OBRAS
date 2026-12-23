import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  calcularDRE,
  calcularBalanco,
  calcularIndices,
  calcularComparativoPeriodos,
  diasDoPeriodo,
  periodoAnterior,
  variacaoPercentual,
  resolverIdPorNome,
  traduzirFiltrosIA,
  tipoRelatorioValido,
  resumoParaInsights,
  dataLocalISO,
  dataReferencia,
  expandirParcelas,
  abertoNaData,
  saldoContasNaData,
  contaDisponivel,
  despesasPagas,
  despesasPorMes,
  apurarResultados,
  resumoFinanceiro,
  resultadoDaOportunidade,
} from "./relatorios-financeiros";

// Medição de R$ 1.000 com ISS 5% e INSS 11%: a RPC lança a Receita LÍQUIDA
// (840) e os dois impostos como Despesa "pago" medicao_obra_imposto.
const MEDICAO = [
  {
    tipo: "Receita",
    status: "pago",
    valor: 840,
    projeto_id: "p1",
    referencia_tipo: "medicao_obra",
  },
  {
    tipo: "Despesa",
    status: "pago",
    valor: 50,
    projeto_id: "p1",
    referencia_tipo: "medicao_obra_imposto",
  },
  {
    tipo: "Despesa",
    status: "pago",
    valor: 110,
    projeto_id: "p1",
    referencia_tipo: "medicao_obra_imposto",
  },
];

describe("calcularDRE", () => {
  it("ISS/INSS retidos viram dedução e não são descontados duas vezes", () => {
    const dre = calcularDRE([
      ...MEDICAO,
      { tipo: "despesa", status: "Realizado", valor: 300, projeto_id: "p1" }, // custo de obra
      { tipo: "Despesa", status: "Pago", valor: 100, projeto_id: null }, // administrativa
      { tipo: "Despesa", status: "em_aberto", valor: 999, projeto_id: "p1" }, // não pago
      { tipo: "Receita", status: "Cancelado", valor: 999 }, // cancelada
    ]);
    expect(dre.receitaBruta).toBe(1000);
    expect(dre.deducoes).toBe(160);
    expect(dre.receitaLiquida).toBe(840);
    expect(dre.custosDiretos).toBe(300);
    expect(dre.lucroBruto).toBe(540);
    expect(dre.despesasOperacionais).toBe(100);
    expect(dre.resultadoAntesIR).toBe(440);
    expect(dre.margemAntesIR).toBeCloseTo((440 / 840) * 100, 6);
  });

  it("regime contábil considera só lançamentos com documento fiscal", () => {
    const dre = calcularDRE(
      [
        { tipo: "Receita", status: "pago", valor: 500, numero_documento: "NF 1" },
        { tipo: "Receita", status: "pago", valor: 200 },
        { tipo: "Despesa", status: "pago", valor: 100, numero_documento: "NF 2", projeto_id: "p" },
      ],
      "contabil"
    );
    expect(dre.receitaLiquida).toBe(500);
    expect(dre.custosDiretos).toBe(100);
    expect(dre.resultadoAntesIR).toBe(400);
  });

  it("sem receita, margens ficam em 0", () => {
    const dre = calcularDRE([{ tipo: "Despesa", status: "pago", valor: 10 }]);
    expect(dre.margemBruta).toBe(0);
    expect(dre.resultadoAntesIR).toBe(-10);
  });
});

describe("calcularBalanco", () => {
  const contas = [
    { tipo: "Banco", saldo_inicial: 1000, saldo_atual: 1500.1 },
    { tipo: "Caixa", saldo_inicial: 200, saldo_atual: 50.2 },
  ];
  const transacoes = [
    { tipo: "Receita", status: "em_aberto", valor: 300.3 },
    { tipo: "receita", status: "atrasado", valor: 100 },
    { tipo: "Receita", status: "pago", valor: 999 }, // já no saldo das contas
    { tipo: "Despesa", status: "pendente", valor: 400 },
    { tipo: "Despesa", status: "Cancelado", valor: 999 },
  ];

  it("sempre fecha: Ativo = Passivo + PL, com capital = Σ saldo_inicial", () => {
    const b = calcularBalanco(transacoes, contas);
    expect(b.saldoContas).toBeCloseTo(1550.3, 2);
    expect(b.contasReceber).toBeCloseTo(400.3, 2);
    expect(b.ativoTotal).toBeCloseTo(1950.6, 2);
    expect(b.passivoCirculante).toBe(400);
    expect(b.patrimonioLiquido).toBeCloseTo(1550.6, 2);
    expect(b.capital).toBe(1200);
    expect(b.resultadoAcumulado).toBeCloseTo(350.6, 2);
    expect(b.passivoTotal).toBeCloseTo(b.ativoTotal, 2);
    expect(b.capital + b.resultadoAcumulado).toBeCloseTo(b.patrimonioLiquido, 2);
  });

  it("fecha também com PL negativo (passivo maior que o ativo)", () => {
    const b = calcularBalanco([{ tipo: "Despesa", status: "em_aberto", valor: 5000 }], contas);
    expect(b.patrimonioLiquido).toBeLessThan(0);
    expect(b.passivoTotal).toBeCloseTo(b.ativoTotal, 2);
  });
});

describe("calcularIndices", () => {
  const contas = [
    { tipo: "Banco", saldo_inicial: 0, saldo_atual: 800 },
    { tipo: "Caixa", saldo_inicial: 0, saldo_atual: 100 },
    { tipo: "Fundo Fixo", saldo_inicial: 0, saldo_atual: 50 },
    { tipo: "Investimento", saldo_inicial: 0, saldo_atual: 50 },
    { tipo: "Cartão", saldo_inicial: 0, saldo_atual: -300 }, // não é disponibilidade
  ];

  it("PC = 0 → liquidez null (n/d), sem fatores inventados", () => {
    const r = calcularIndices({
      transacoes: [{ tipo: "Receita", status: "pago", valor: 1000 }],
      contas,
    });
    expect(r.disponibilidades).toBe(1000); // usa saldo_atual, não saldo_inicial
    expect(r.passivoCirculante).toBe(0);
    expect(r.liquidezCorrente).toBeNull();
    expect(r.liquidezImediata).toBeNull();
    expect(r.prazoMedioRecebimento).toBeNull(); // sem período selecionado
  });

  it("liquidez corrente/imediata e prazo médio com CR e PC", () => {
    const r = calcularIndices({
      transacoes: [
        { tipo: "Receita", status: "pago", valor: 3000 },
        { tipo: "Despesa", status: "pago", valor: 1000, projeto_id: "p" },
      ],
      transacoesPosicao: [
        { tipo: "Receita", status: "em_aberto", valor: 1000 },
        { tipo: "Despesa", status: "em_aberto", valor: 500 },
      ],
      contas,
      dataInicio: "2026-09-01",
      dataFim: "2026-09-30",
    });
    expect(r.ativoCirculante).toBe(2000);
    expect(r.liquidezCorrente).toBe(4);
    expect(r.liquidezImediata).toBe(2);
    expect(r.prazoMedioRecebimento).toBeCloseTo(10, 6); // 1000/3000 × 30
    expect(r.lucroLiquido).toBe(2000);
    expect(r.grauEndividamento).toBe(25);
  });

  it("regime contábil usa numero_documento (não a coluna inexistente e_contabil)", () => {
    const r = calcularIndices({
      transacoes: [
        { tipo: "Receita", status: "pago", valor: 100, numero_documento: "1" },
        { tipo: "Receita", status: "pago", valor: 900, e_contabil: true },
      ],
      contas: [],
      versao: "contabil",
    });
    expect(r.receitas).toBe(100);
  });
});

describe("período anterior", () => {
  it("janela de 30 dias → os 30 dias imediatamente anteriores", () => {
    expect(diasDoPeriodo("2026-09-01", "2026-09-30")).toBe(30);
    expect(periodoAnterior("2026-09-01", "2026-09-30")).toEqual({
      inicio: "2026-08-02",
      fim: "2026-08-31",
    });
  });

  it("um único dia → o dia anterior", () => {
    expect(periodoAnterior("2026-03-01", "2026-03-01")).toEqual({
      inicio: "2026-02-28",
      fim: "2026-02-28",
    });
  });

  it("período inválido/invertido → null", () => {
    expect(periodoAnterior("", "2026-09-30")).toBeNull();
    expect(periodoAnterior("2026-09-30", "2026-09-01")).toBeNull();
    expect(periodoAnterior("2026-02-31", "2026-03-10")).toBeNull();
  });

  it("comparativo separa atual e anterior a partir das transações sem filtro de data", () => {
    const dados = calcularComparativoPeriodos(
      [
        { tipo: "Receita", status: "pago", valor: 100, data_vencimento: "2026-08-02" },
        { tipo: "Receita", status: "pago", valor: 50, data_vencimento: "2026-08-01" }, // fora
        { tipo: "Receita", status: "pago", valor: 300, data_vencimento: "2026-09-30" },
        { tipo: "Despesa", status: "pago", valor: 40, data_vencimento: "2026-09-15" },
      ],
      "2026-09-01",
      "2026-09-30"
    );
    expect(dados).toEqual([
      { periodo: "Anterior", receitas: 100, despesas: 0, lucro: 100 },
      { periodo: "Atual", receitas: 300, despesas: 40, lucro: 260 },
    ]);
  });

  it("variação com base zero → null (n/d), não divide por 1", () => {
    expect(variacaoPercentual(12345, 0)).toBeNull();
    expect(variacaoPercentual(150, 100)).toBe(50);
    expect(variacaoPercentual(-50, -100)).toBe(50);
  });
});

describe("filtros da IA", () => {
  const categorias = [
    { id: "cat-1", nome: "Material Elétrico" },
    { id: "cat-2", nome: "Combustível" },
  ];
  const centrosCusto = [{ id: "cc-1", nome: "Obra Centro", codigo: "01" }];

  it("resolverIdPorNome casa por id, por nome normalizado ou por 'código - nome'", () => {
    expect(resolverIdPorNome("cat-2", categorias)).toBe("cat-2");
    expect(resolverIdPorNome("  material eletrico ", categorias)).toBe("cat-1");
    expect(resolverIdPorNome("01 - Obra Centro", centrosCusto)).toBe("cc-1");
    expect(resolverIdPorNome("Inexistente", categorias)).toBe("all");
    expect(resolverIdPorNome("Todas", categorias)).toBe("all");
    expect(resolverIdPorNome(null, categorias)).toBe("all");
  });

  it("traduzirFiltrosIA: nomes → ids, só chaves conhecidas, datas válidas", () => {
    const f = traduzirFiltrosIA(
      {
        dataInicio: "2026-07-01",
        dataFim: "2026-09-30",
        categoriaId: "Combustível",
        centroCustoId: "obra centro",
        contaId: "Itaú",
        qualquerCoisa: "x",
        versao: "contabil",
      },
      { categorias, centrosCusto }
    );
    expect(f).toEqual({
      dataInicio: "2026-07-01",
      dataFim: "2026-09-30",
      categoriaId: "cat-2",
      centroCustoId: "cc-1",
      versao: "contabil",
    });
  });

  it("traduzirFiltrosIA: descarta data inválida, inverte período trocado, desconhecido → all", () => {
    expect(
      traduzirFiltrosIA({ dataInicio: "último trimestre", dataFim: "2026-09-30" }, { categorias })
    ).toEqual({ dataFim: "2026-09-30" });
    expect(traduzirFiltrosIA({ dataInicio: "2026-09-30", dataFim: "2026-09-01" })).toEqual({
      dataInicio: "2026-09-01",
      dataFim: "2026-09-30",
    });
    expect(traduzirFiltrosIA({ categoria: "Aluguel" }, { categorias })).toEqual({
      categoriaId: "all",
    });
    expect(traduzirFiltrosIA(null)).toEqual({});
  });

  it("tipoRelatorioValido aceita só abas existentes", () => {
    expect(tipoRelatorioValido("balanco")).toBe("balanco");
    expect(tipoRelatorioValido("DRE")).toBe("dre");
    expect(tipoRelatorioValido("comparacao")).toBeNull();
    expect(tipoRelatorioValido(undefined)).toBeNull();
  });
});

describe("resumoParaInsights", () => {
  it("normaliza tipo/status e gera chave estável", () => {
    const lista = [
      { tipo: "receita", status: "Realizado", valor: 1000 },
      { tipo: "Despesa", status: "Pago", valor: 200, categoria_id: "c1" },
      { tipo: "Despesa", status: "em_aberto", valor: 999 },
    ];
    const r = resumoParaInsights(lista, [{ id: "c1", nome: "Material" }]);
    expect(r.totalReceitas).toBe(1000);
    expect(r.totalDespesas).toBe(200);
    expect(r.margemLiquida).toBe(80);
    expect(r.categoriasMaiores).toEqual(["Material: R$ 200.00"]);
    expect(resumoParaInsights([...lista]).chave).toBe(r.chave);
  });
});

describe("dataLocalISO", () => {
  it("usa a data local", () => {
    expect(dataLocalISO(new Date(2026, 8, 29, 23, 30))).toBe("2026-09-29");
  });
});

describe("parcelas e posição na data-base", () => {
  const parcelada = {
    id: "t1",
    tipo: "Despesa",
    status: "pendente",
    valor: 3000,
    conta_id: "c1",
    data: "2026-08-20",
    data_vencimento: "2026-09-10",
    parcelado: true,
    // gravado com JSON.stringify no front; valores em formato brasileiro
    parcelas: JSON.stringify([
      {
        numero: 1,
        valor: "1.000,00",
        data_vencimento: "2026-09-10",
        status: "pago",
        data_pagamento: "2026-09-12",
      },
      { numero: 2, valor: 1000, data_vencimento: "2026-10-10", status: "pendente" },
      { numero: 3, valor: "1000.00", data_vencimento: "2026-11-10" },
    ]),
  };

  it("expandirParcelas: uma linha por parcela, com valor, vencimento, pagamento e status próprios", () => {
    const linhas = expandirParcelas([
      parcelada,
      { id: "t2", tipo: "Receita", status: "pago", valor: 50 },
    ]);
    expect(linhas).toHaveLength(4);
    expect(linhas[0]).toMatchObject({
      id: "t1:p1",
      transacao_id: "t1",
      valor: 1000,
      status: "pago",
      data_pagamento: "2026-09-12",
    });
    expect(linhas[1]).toMatchObject({
      id: "t1:p2",
      valor: 1000,
      status: "pendente",
      data_vencimento: "2026-10-10",
      data_pagamento: null,
    });
    expect(linhas[2]).toMatchObject({
      valor: 1000,
      status: "pendente",
      data_vencimento: "2026-11-10",
    });
    expect(linhas[3].id).toBe("t2");
    const cancelada = expandirParcelas([{ ...parcelada, status: "cancelado" }]);
    expect(cancelada.every((l) => l.status === "cancelado")).toBe(true);
  });

  it("DRE de caixa conta só a parcela paga, na data do pagamento", () => {
    const linhas = expandirParcelas([parcelada]);
    expect(dataReferencia(linhas[0])).toBe("2026-09-12");
    expect(dataReferencia(linhas[1])).toBe("2026-10-10");
    expect(calcularDRE(linhas).despesasOperacionais).toBe(1000);
  });

  it("abertoNaData: vencimento futuro conta; pago depois da data-base conta; lançado depois não", () => {
    const base = "2026-09-30";
    expect(
      abertoNaData({ status: "pendente", data: "2026-09-01", data_vencimento: "2026-12-01" }, base)
    ).toBe(true);
    expect(
      abertoNaData({ status: "pago", data: "2026-09-01", data_pagamento: "2026-10-05" }, base)
    ).toBe(true);
    expect(
      abertoNaData({ status: "pago", data: "2026-09-01", data_pagamento: "2026-09-20" }, base)
    ).toBe(false);
    expect(abertoNaData({ status: "pendente", data: "2026-10-02" }, base)).toBe(false);
    expect(abertoNaData({ status: "cancelado", data: "2026-09-01" }, base)).toBe(false);
  });

  it("saldo das contas na data-base desconta o que entrou/saiu depois; plano de contas e imposto retido ficam fora", () => {
    const contas = [
      { id: "c1", tipo: "Banco", saldo_atual: 5000 },
      { id: "c2", tipo: "Banco", tipo_natureza: "Passivo", saldo_atual: 900 }, // conta do plano
    ];
    expect(contaDisponivel(contas[1])).toBe(false);
    const caixa = [
      { conta_id: "c1", tipo: "Receita", status: "pago", valor: 700, data_pagamento: "2026-10-03" },
      { conta_id: "c1", tipo: "Despesa", status: "pago", valor: 200, data_pagamento: "2026-10-04" },
      { conta_id: "c1", tipo: "Despesa", status: "pago", valor: 300, data_pagamento: "2026-09-15" },
      {
        conta_id: "c1",
        tipo: "Despesa",
        status: "pendente",
        valor: 999,
        data_vencimento: "2026-10-20",
      },
      {
        conta_id: "c1",
        tipo: "Despesa",
        status: "pago",
        valor: 80,
        data_pagamento: "2026-10-05",
        referencia_tipo: "medicao_obra_imposto",
      },
    ];
    expect(saldoContasNaData(contas, caixa)).toBe(5000);
    expect(saldoContasNaData(contas, caixa, "2026-09-30")).toBe(4500); // 5000 − 700 + 200
  });

  it("balanço na data-base inclui parcelas a vencer no passivo e fecha", () => {
    const linhas = expandirParcelas([parcelada]);
    const contas = [{ id: "c1", tipo: "Banco", saldo_inicial: 4000, saldo_atual: 3000 }];
    const b = calcularBalanco(linhas, contas, "real", "2026-09-30", linhas);
    expect(b.contasPagar).toBe(2000); // parcelas 2 e 3 (a 3 vence em novembro)
    expect(b.saldoContas).toBe(3000); // a parcela 1 saiu em 12/09, antes da data-base
    expect(b.passivoTotal).toBeCloseTo(b.ativoTotal, 2);
  });
});

describe("Evolução de Despesas: despesas pagas por mês", () => {
  const fusoOriginal = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "America/Sao_Paulo"; // o CI roda em UTC, onde a data não recua
  });
  afterAll(() => {
    if (fusoOriginal === undefined) delete process.env.TZ;
    else process.env.TZ = fusoOriginal;
  });

  const lancamentos = [
    { tipo: "despesa", status: "pago", data: "2026-12-01", valor: 100, categoria_id: "c1" },
    { tipo: "Despesa", status: "Pago", data: "2026-11-30", valor: 50, categoria_id: "c1" },
    { tipo: "Despesa", status: "Realizado", data: "2027-01-01", valor: 25, numero_documento: "9" },
    { tipo: "Despesa", status: "pendente", data: "2026-12-10", valor: 999 },
    { tipo: "Receita", status: "Pago", data: "2026-12-10", valor: 999 },
  ];

  it("conta a despesa paga com qualquer grafia de tipo e status", () => {
    expect(despesasPagas(lancamentos).map((t) => t.valor)).toEqual([100, 50, 25]);
  });

  it("filtra por regime contábil, categoria e período, com o primeiro e o último dia inclusos", () => {
    expect(despesasPagas(lancamentos, { versao: "contabil" }).map((t) => t.valor)).toEqual([25]);
    expect(despesasPagas(lancamentos, { categoriaId: "c1" }).map((t) => t.valor)).toEqual([
      100, 50,
    ]);
    const periodo = { dataInicio: "2026-11-30", dataFim: "2026-12-01" };
    expect(despesasPagas(lancamentos, periodo).map((t) => t.valor)).toEqual([100, 50]);
  });

  it("despesa do dia 1º fica no próprio mês, e os meses saem em ordem de calendário", () => {
    expect(despesasPorMes(despesasPagas(lancamentos))).toEqual([
      ["nov. de 2026", 50],
      ["dez. de 2026", 100],
      ["jan. de 2027", 25],
    ]);
  });
});

describe("apurarResultados (aba Apuração de Resultados)", () => {
  const lancamentos = [
    ...MEDICAO.map((t) => ({ ...t, data: "2026-12-10", categoria_nome: "Medição" })),
    { tipo: "receita", status: "pago", data: "2026-12-01", valor: 200, categoria_nome: "Serviço" },
    { tipo: "despesa", status: "Realizado", data: "2026-12-31", valor: 300, categoria_id: "c1" },
    { tipo: "Despesa", status: "Pago", data: "2026-12-15", valor: 100, numero_documento: "9" },
    { tipo: "Despesa", status: "em_aberto", data: "2026-12-15", valor: 999 }, // não pago
    { tipo: "Receita", status: "Cancelado", data: "2026-12-15", valor: 999 }, // cancelada
  ];

  it("conta receita e despesa pagas com qualquer grafia (antes só 'receita'/'despesa'/'pago' minúsculos)", () => {
    const r = apurarResultados(lancamentos);
    expect(r.receitas.total).toBe(1040);
    expect(r.receitas.lista).toHaveLength(2);
    expect(r.despesas.total).toBe(400);
    expect(r.despesas.lista).toHaveLength(2);
    expect(r.resultado).toBe(640);
    expect(r.margem).toBeCloseTo((640 / 1040) * 100, 6);
  });

  it("ISS/INSS retidos na medição não são descontados de novo: a receita já vem líquida (mesmo critério da DRE)", () => {
    const pagas = lancamentos.filter((t) => t.status !== "em_aberto");
    expect(apurarResultados(lancamentos).resultado).toBe(calcularDRE(pagas).resultadoAntesIR);
  });

  it("agrupa por categoria, com 'Sem categoria' para o que não tem", () => {
    const r = apurarResultados(lancamentos);
    expect(r.receitas.porCategoria).toEqual({ Medição: 840, Serviço: 200 });
    expect(r.despesas.porCategoria).toEqual({ "Sem categoria": 400 });
  });

  it("filtra por regime contábil, categoria e período com o primeiro e o último dia inteiros", () => {
    expect(apurarResultados(lancamentos, { versao: "contabil" }).despesas.total).toBe(100);
    expect(apurarResultados(lancamentos, { categoriaId: "c1" }).despesas.total).toBe(300);
    const dezembro = apurarResultados(lancamentos, {
      dataInicio: "2026-12-01",
      dataFim: "2026-12-31",
    });
    expect([dezembro.receitas.total, dezembro.despesas.total]).toEqual([1040, 400]);
    const meio = apurarResultados(lancamentos, { dataInicio: "2026-12-02", dataFim: "2026-12-30" });
    expect([meio.receitas.total, meio.despesas.total]).toEqual([840, 100]);
  });

  it("sem receita a margem é zero, não NaN", () => {
    expect(apurarResultados([]).margem).toBe(0);
  });
});

describe("resumoFinanceiro (aba Resumo do Financeiro)", () => {
  const hoje = "2026-12-21";
  const lancamentos = [
    { tipo: "Receita", status: "em_aberto", data_vencimento: "2026-12-20", valor: 100 }, // vencida
    { tipo: "receita", status: "Pendente", data_vencimento: "2026-12-21", valor: 50 }, // vence hoje
    { tipo: "Receita", status: "Pago", valor: 300 },
    { tipo: "Despesa", status: "atrasado", data_vencimento: "2026-12-01", valor: 40 },
    { tipo: "despesa", status: "Realizado", valor: 70 },
    { tipo: "Despesa", status: "Cancelado", valor: 999 },
  ];

  it("soma em aberto, vencido e pago com qualquer grafia; quem vence hoje ainda não venceu", () => {
    const r = resumoFinanceiro(lancamentos, hoje);
    expect([r.receitasEmAberto, r.receitasVencidas, r.receitasRecebidas]).toEqual([150, 100, 300]);
    expect([r.despesasEmAberto, r.despesasVencidas, r.despesasPagas]).toEqual([40, 40, 70]);
    expect(r.contagens).toEqual({
      receitasEmAbertoCount: 2,
      receitasVencidasCount: 1,
      receitasRecebidasCount: 1,
      despesasEmAbertoCount: 1,
      despesasVencidasCount: 1,
      despesasPagasCount: 1,
    });
  });

  it("ISS/INSS retidos na medição não entram no pago: a receita já vem líquida deles", () => {
    const r = resumoFinanceiro(MEDICAO, hoje);
    expect([r.receitasRecebidas, r.despesasPagas]).toEqual([840, 0]);
    expect(r.contagens.despesasPagasCount).toBe(0);
  });
});

describe("resultadoDaOportunidade (aba Resultados da obra/oportunidade)", () => {
  it("conta 'Receita'/'Despesa'/'Pago' e não desconta de novo o imposto retido na medição", () => {
    const r = resultadoDaOportunidade([
      ...MEDICAO,
      { tipo: "despesa", status: "pago", valor: 300 },
      { tipo: "Despesa", status: "em_aberto", valor: 200 },
      { tipo: "Receita", status: "Pendente", valor: 500 },
    ]);
    expect(r).toEqual({
      totalReceitas: 840,
      totalReceitasPrevistas: 1340,
      totalDespesas: 300,
      totalDespesasPrevistas: 500,
    });
  });

  it("cancelado e pré-lançamento não entram no previsto", () => {
    const r = resultadoDaOportunidade([
      { tipo: "Despesa", status: "atrasado", valor: 200 },
      { tipo: "Despesa", status: "pre_lancamento", valor: 310 },
      { tipo: "despesa", status: "Cancelado", valor: 999 },
      { tipo: "Receita", status: "cancelado", valor: 999 },
    ]);
    expect(r.totalDespesasPrevistas).toBe(200);
    expect(r.totalReceitasPrevistas).toBe(0);
  });
});
