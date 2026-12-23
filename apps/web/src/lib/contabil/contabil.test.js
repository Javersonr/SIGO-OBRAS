import { describe, it, expect } from "vitest";
import {
  centavos,
  reais,
  diasEntre,
  chaveDoEvento,
  eventosDeTransacao,
  pagamentosDaTransacao,
  eventoDeTransferencia,
  eventoMudou,
  situacaoDocumento,
  casarDocumentos,
  gerarPartidas,
  gerarRegularizacao,
  estornar,
  validarLancamento,
  balancete,
  conferirBalancete,
  dre,
  balanco,
  razao,
  planoModeloConstrutora,
  validarPlano,
} from "./index";

const CNPJ_A = "11222333000181";
const CNPJ_B = "44555666000199";

// Plano mínimo para os testes
const contas = [
  {
    id: "ativo",
    codigo: "1",
    nome: "ATIVO",
    natureza: "ativo",
    tipo: "sintetica",
    conta_pai_id: null,
  },
  {
    id: "banco",
    codigo: "1.1",
    nome: "Banco",
    natureza: "ativo",
    tipo: "analitica",
    conta_pai_id: "ativo",
  },
  {
    id: "banco2",
    codigo: "1.2",
    nome: "Caixa",
    natureza: "ativo",
    tipo: "analitica",
    conta_pai_id: "ativo",
  },
  {
    id: "pend",
    codigo: "1.3",
    nome: "Pendente doc",
    natureza: "ativo",
    tipo: "analitica",
    conta_pai_id: "ativo",
  },
  {
    id: "disp",
    codigo: "1.9",
    nome: "Disp a classificar",
    natureza: "ativo",
    tipo: "analitica",
    conta_pai_id: "ativo",
  },
  {
    id: "forn",
    codigo: "2.1",
    nome: "Fornecedores",
    natureza: "passivo",
    tipo: "analitica",
    conta_pai_id: null,
  },
  {
    id: "capital",
    codigo: "3.1",
    nome: "Capital",
    natureza: "patrimonio_liquido",
    tipo: "analitica",
    conta_pai_id: null,
  },
  {
    id: "rec",
    codigo: "4.1",
    nome: "Receita de obras",
    natureza: "receita",
    tipo: "analitica",
    conta_pai_id: null,
  },
  {
    id: "recx",
    codigo: "4.9",
    nome: "Receita a classificar",
    natureza: "receita",
    tipo: "analitica",
    conta_pai_id: null,
  },
  {
    id: "desp",
    codigo: "5",
    nome: "DESPESAS",
    natureza: "despesa",
    tipo: "sintetica",
    conta_pai_id: null,
  },
  {
    id: "mat",
    codigo: "5.1",
    nome: "Materiais",
    natureza: "despesa",
    tipo: "analitica",
    conta_pai_id: "desp",
  },
  {
    id: "despx",
    codigo: "5.9",
    nome: "Despesa a classificar",
    natureza: "despesa",
    tipo: "analitica",
    conta_pai_id: "desp",
  },
];
const contasPorId = new Map(contas.map((c) => [c.id, c]));

const mapas = {
  contaDaCategoria: new Map([
    ["cat-mat", "mat"],
    ["cat-rec", "rec"],
  ]),
  contaDoBanco: new Map([
    ["cf-banco", "banco"],
    ["cf-caixa", "banco2"],
  ]),
  funcoes: {
    pendente_documentacao: "pend",
    despesa_a_classificar: "despx",
    receita_a_classificar: "recx",
    disponivel_a_classificar: "disp",
  },
};

const despesa = (extra = {}) => ({
  origem: "sigo_financeiro",
  origem_id: "t1",
  tipo: "despesa",
  valor: 1000,
  data: "2026-03-10",
  conta_financeira_id: "cf-banco",
  categoria_id: "cat-mat",
  centro_custo_id: "cc1",
  projeto_id: "obra1",
  contraparte_cnpj: CNPJ_A,
  ...extra,
});

describe("dinheiro", () => {
  it("converte sem erro de ponto flutuante", () => {
    expect(centavos(0.1) + centavos(0.2)).toBe(30);
    expect(centavos(1.005)).toBe(101);
    expect(centavos("1234.56")).toBe(123456);
    expect(centavos(null)).toBe(0);
    expect(reais(123456)).toBe(1234.56);
  });
  it("conta dias entre datas", () => {
    expect(diasEntre("2026-03-01", "2026-03-10")).toBe(9);
    expect(diasEntre("2026-03-10", "2026-03-01")).toBe(-9);
  });
});

describe("porta de entrada", () => {
  const tx = {
    id: "t1",
    tipo: "Despesa",
    status: "Realizado",
    valor: 500,
    data: "2026-03-01",
    data_pagamento: "2026-03-05",
    conta_id: "cf-banco",
    categoria_id: "cat-mat",
    fornecedor_id: "f1",
    fornecedor_nome: "Loja",
  };
  it("só contabiliza o que foi realizado", () => {
    expect(eventosDeTransacao({ ...tx, status: "Previsto" })).toEqual([]);
    expect(eventosDeTransacao({ ...tx, status: "Cancelado" })).toEqual([]);
    expect(eventosDeTransacao({ ...tx, deleted_at: "2026-03-06" })).toEqual([]);
    expect(eventosDeTransacao({ ...tx, valor: 0 })).toEqual([]);
  });
  it("usa a data do pagamento e o CNPJ do fornecedor", () => {
    const [e] = eventosDeTransacao(tx, {
      cnpjPorFornecedor: new Map([["f1", "11.222.333/0001-81"]]),
    });
    expect(e.data).toBe("2026-03-05");
    expect(e.tipo).toBe("despesa");
    expect(e.contraparte_cnpj).toBe(CNPJ_A);
  });
  it("aceita todas as grafias que o Financeiro grava", () => {
    for (const status of ["pago", "Pago", "realizado", " PAGO "])
      expect(eventosDeTransacao({ ...tx, status, tipo: "despesa" })[0].tipo).toBe("despesa");
    for (const status of ["pendente", "em_aberto", "atrasado", "agendado", null])
      expect(eventosDeTransacao({ ...tx, status })).toEqual([]);
  });
  it("data: pagamento, depois vencimento, depois lançamento (igual ao extrato)", () => {
    const sem = { ...tx, data_pagamento: null };
    expect(pagamentosDaTransacao({ ...sem, data_vencimento: "2026-03-20" })[0].data).toBe(
      "2026-03-20"
    );
    expect(pagamentosDaTransacao(sem)[0].data).toBe("2026-03-01");
  });
  it("parcelada: só as parcelas pagas, cada uma na sua data", () => {
    const parcelas = [
      { valor: "1.250,50", status: "pago", data_pagamento: "2026-03-10" },
      { valor: 100, status: "Pago", data_vencimento: "2026-04-10" },
      { valor: 100, status: "pendente", data_vencimento: "2026-05-10" },
    ];
    const esperado = [
      { parcela: 1, valor: 1250.5, data: "2026-03-10" },
      { parcela: 2, valor: 100, data: "2026-04-10" },
    ];
    const p = { ...tx, status: "pendente", parcelado: true };
    expect(pagamentosDaTransacao({ ...p, parcelas })).toEqual(esperado);
    expect(pagamentosDaTransacao({ ...p, parcelas: JSON.stringify(parcelas) })).toEqual(esperado);
    const chaves = eventosDeTransacao({ ...p, parcelas }).map(chaveDoEvento);
    expect(chaves).toEqual(["sigo_financeiro:t1:p1", "sigo_financeiro:t1:p2"]);
  });
  it("transferência vira evento com origem e destino", () => {
    const e = eventoDeTransferencia({
      id: "x",
      valor: 300,
      data: "2026-03-02",
      conta_origem_id: "cf-banco",
      conta_destino_id: "cf-caixa",
    });
    expect(e.tipo).toBe("transferencia");
    expect(e.conta_destino_id).toBe("cf-caixa");
  });
  it("detecta mudança que obriga a relançar", () => {
    const a = despesa();
    expect(eventoMudou(a, { ...a })).toBe(false);
    expect(eventoMudou(a, { ...a, descricao: "outro texto" })).toBe(false);
    expect(eventoMudou(a, { ...a, valor: 1000.01 })).toBe(true);
    expect(eventoMudou(a, { ...a, categoria_id: "outra" })).toBe(true);
  });
});

describe("situação do documento", () => {
  it("categoria que não exige e transferência ficam livres", () => {
    expect(situacaoDocumento(despesa(), [], "nao_exige")).toBe("nao_exige");
    expect(situacaoDocumento({ tipo: "transferencia", valor: 10 }, [], "exige_nota")).toBe(
      "nao_exige"
    );
  });
  it("sem vínculo fica sem documento; regra desconhecida exige nota", () => {
    expect(situacaoDocumento(despesa(), [], "exige_nota")).toBe("sem_documento");
    expect(situacaoDocumento(despesa(), [], undefined)).toBe("sem_documento");
  });
  it("nota cobrindo o valor inteiro", () => {
    const v = [{ tipo: "nota", valor: 1000, emit_cnpj: CNPJ_A }];
    expect(situacaoDocumento(despesa(), v, "exige_nota")).toBe("com_nota");
  });
  it("duas notas somando o valor", () => {
    const v = [
      { tipo: "nota", valor: 400, emit_cnpj: CNPJ_A },
      { tipo: "nota", valor: 600, emit_cnpj: CNPJ_A },
    ];
    expect(situacaoDocumento(despesa(), v, "exige_nota")).toBe("com_nota");
  });
  it("valor que não fecha ou CNPJ de outro fornecedor = divergente", () => {
    expect(
      situacaoDocumento(despesa(), [{ tipo: "nota", valor: 900, emit_cnpj: CNPJ_A }], "exige_nota")
    ).toBe("divergente");
    expect(
      situacaoDocumento(despesa(), [{ tipo: "nota", valor: 1000, emit_cnpj: CNPJ_B }], "exige_nota")
    ).toBe("divergente");
  });
  it("recibo só serve onde a categoria aceita outro documento", () => {
    const v = [{ tipo: "outro", valor: 1000 }];
    expect(situacaoDocumento(despesa(), v, "aceita_outro")).toBe("com_outro_documento");
    expect(situacaoDocumento(despesa(), v, "exige_nota")).toBe("sem_documento");
  });
  it("justificativa resolve a pendência, mas não esconde nota correta", () => {
    expect(situacaoDocumento(despesa(), [], "exige_nota", true)).toBe("justificado");
    const ok = [{ tipo: "nota", valor: 1000, emit_cnpj: CNPJ_A }];
    expect(situacaoDocumento(despesa(), ok, "exige_nota", true)).toBe("com_nota");
  });
});

describe("casamento pagamento × nota", () => {
  const nota = (id, valor, data = "2026-03-01", cnpj = CNPJ_A) => ({
    id,
    emit_cnpj: cnpj,
    valor_total: valor,
    data_emissao: data,
  });

  it("mesmo CNPJ e mesmo valor = confiança alta", () => {
    const r = casarDocumentos(
      [despesa({ id: "e1" })],
      [nota("n1", 1000), nota("n2", 1000, "2026-03-01", CNPJ_B)]
    );
    expect(r.sugestoes).toHaveLength(1);
    expect(r.sugestoes[0]).toMatchObject({ evento_id: "e1", confianca: "alta" });
    expect(r.sugestoes[0].vinculos).toEqual([{ nota_id: "n1", valor: 1000 }]);
    expect(r.notasSemPagamento.map((n) => n.id)).toEqual(["n2"]);
  });

  it("não casa nota de outro fornecedor nem fora da janela", () => {
    const r = casarDocumentos(
      [despesa({ id: "e1" })],
      [nota("n1", 1000, "2026-03-01", CNPJ_B), nota("n2", 1000, "2025-06-01")]
    );
    expect(r.sugestoes).toHaveLength(0);
  });

  it("duas notas iguais: escolhe a de data mais próxima, confiança média", () => {
    const r = casarDocumentos(
      [despesa({ id: "e1" })],
      [nota("longe", 1000, "2026-01-05"), nota("perto", 1000, "2026-03-08")]
    );
    expect(r.sugestoes[0].vinculos[0].nota_id).toBe("perto");
    expect(r.sugestoes[0].confianca).toBe("media");
  });

  it("nota paga em três parcelas", () => {
    const eventos = [
      despesa({ id: "p1", valor: 333.33, data: "2026-03-10" }),
      despesa({ id: "p2", valor: 333.33, data: "2026-04-10" }),
      despesa({ id: "p3", valor: 333.34, data: "2026-05-10" }),
    ];
    const r = casarDocumentos(eventos, [nota("n1", 1000)]);
    expect(r.sugestoes).toHaveLength(3);
    expect(r.sugestoes.every((s) => s.vinculos[0].nota_id === "n1")).toBe(true);
    expect(r.notasSemPagamento).toHaveLength(0);
  });

  it("um pagamento que quita várias notas", () => {
    const r = casarDocumentos(
      [despesa({ id: "e1" })],
      [nota("n1", 250), nota("n2", 750), nota("n3", 90)]
    );
    expect(r.sugestoes[0].vinculos).toEqual([
      { nota_id: "n1", valor: 250 },
      { nota_id: "n2", valor: 750 },
    ]);
    expect(r.notasSemPagamento.map((n) => n.id)).toEqual(["n3"]);
  });

  it("combinação ambígua não é sugerida", () => {
    const r = casarDocumentos(
      [despesa({ id: "e1" })],
      [nota("a", 400), nota("b", 600), nota("c", 300), nota("d", 700)]
    );
    expect(r.sugestoes).toHaveLength(0);
  });

  it("respeita o que já foi vinculado antes", () => {
    const r = casarDocumentos(
      [despesa({ id: "e2", valor: 500 })],
      [nota("n1", 1000)],
      [{ nota_id: "n1", valor: 500 }]
    );
    expect(r.sugestoes[0].vinculos).toEqual([{ nota_id: "n1", valor: 500 }]);
    expect(r.notasSemPagamento).toHaveLength(0);
  });

  it("pagamento sem CNPJ só casa com valor único, confiança baixa", () => {
    const semCnpj = despesa({ id: "e1", contraparte_cnpj: null });
    expect(casarDocumentos([semCnpj], [nota("n1", 1000)]).sugestoes[0].confianca).toBe("baixa");
    expect(
      casarDocumentos([semCnpj], [nota("n1", 1000), nota("n2", 1000, "2026-03-02", CNPJ_B)])
        .sugestoes
    ).toHaveLength(0);
  });
});

describe("partidas dobradas", () => {
  it("despesa com documento: débito na despesa, crédito no banco", () => {
    const { partidas, avisos } = gerarPartidas(despesa(), "com_nota", mapas);
    expect(partidas).toEqual([
      { conta_id: "mat", natureza: "D", valor: 1000, centro_custo_id: "cc1", projeto_id: "obra1" },
      {
        conta_id: "banco",
        natureza: "C",
        valor: 1000,
        centro_custo_id: "cc1",
        projeto_id: "obra1",
      },
    ]);
    expect(avisos).toHaveLength(0);
    expect(validarLancamento(partidas, contasPorId)).toEqual([]);
  });

  it("despesa sem documento ou divergente vai para a transitória", () => {
    for (const s of ["sem_documento", "divergente"]) {
      const { partidas, avisos } = gerarPartidas(despesa(), s, mapas);
      expect(partidas[0].conta_id).toBe("pend");
      expect(avisos.length).toBe(1);
    }
  });

  it("justificado e 'não exige' vão direto para a despesa", () => {
    expect(gerarPartidas(despesa(), "justificado", mapas).partidas[0].conta_id).toBe("mat");
    expect(gerarPartidas(despesa(), "nao_exige", mapas).partidas[0].conta_id).toBe("mat");
  });

  it("categoria ou banco sem mapa caem nas contas a classificar, com aviso", () => {
    const r = gerarPartidas(
      despesa({ categoria_id: "x", conta_financeira_id: "y" }),
      "com_nota",
      mapas
    );
    expect(r.partidas.map((p) => p.conta_id)).toEqual(["despx", "disp"]);
    expect(r.avisos).toHaveLength(2);
  });

  it("receita: débito no banco, crédito na receita", () => {
    const e = despesa({ tipo: "receita", categoria_id: "cat-rec" });
    expect(
      gerarPartidas(e, "nao_exige", mapas).partidas.map((p) => [p.conta_id, p.natureza])
    ).toEqual([
      ["banco", "D"],
      ["rec", "C"],
    ]);
  });

  it("transferência: débito no destino, crédito na origem", () => {
    const e = {
      tipo: "transferencia",
      valor: 200,
      conta_financeira_id: "cf-banco",
      conta_destino_id: "cf-caixa",
    };
    expect(
      gerarPartidas(e, "nao_exige", mapas).partidas.map((p) => [p.conta_id, p.natureza])
    ).toEqual([
      ["banco2", "D"],
      ["banco", "C"],
    ]);
  });

  it("regularização tira da transitória; estorno inverte", () => {
    const reg = gerarRegularizacao(despesa(), mapas).partidas;
    expect(reg.map((p) => [p.conta_id, p.natureza])).toEqual([
      ["mat", "D"],
      ["pend", "C"],
    ]);
    expect(estornar(reg).map((p) => p.natureza)).toEqual(["C", "D"]);
  });

  it("plano sem contas de apoio é erro, não lançamento torto", () => {
    expect(() => gerarPartidas(despesa(), "sem_documento", { ...mapas, funcoes: {} })).toThrow(
      /incompleto/
    );
  });

  it("valida débito = crédito, conta analítica e conta existente", () => {
    const p = (conta_id, natureza, valor) => ({ conta_id, natureza, valor });
    expect(validarLancamento([p("mat", "D", 10), p("banco", "C", 9.99)], contasPorId)[0]).toMatch(
      /diferentes/
    );
    expect(validarLancamento([p("desp", "D", 10), p("banco", "C", 10)], contasPorId)[0]).toMatch(
      /sintética/
    );
    expect(
      validarLancamento([p("nao-existe", "D", 10), p("banco", "C", 10)], contasPorId)[0]
    ).toMatch(/não existe/);
    expect(validarLancamento([p("mat", "D", 10)], contasPorId).length).toBeGreaterThan(0);
    expect(
      validarLancamento([p("mat", "D", 10), p("banco", "D", 10)], contasPorId).length
    ).toBeGreaterThan(0);
  });
});

describe("relatórios", () => {
  const p = (conta_id, natureza, valor, data, extra = {}) => ({
    conta_id,
    natureza,
    valor,
    data,
    ...extra,
  });
  const partidas = [
    // abertura em 01/01: banco 5.000 contra capital
    p("banco", "D", 5000, "2026-01-01"),
    p("capital", "C", 5000, "2026-01-01"),
    // fevereiro: recebeu 3.000 de obra
    p("banco", "D", 3000, "2026-02-10", { centro_custo_id: "cc1" }),
    p("rec", "C", 3000, "2026-02-10", { centro_custo_id: "cc1" }),
    // março: pagou 1.200 de material e 300 sem documento
    p("mat", "D", 1200, "2026-03-05", { centro_custo_id: "cc1" }),
    p("banco", "C", 1200, "2026-03-05", { centro_custo_id: "cc1" }),
    p("pend", "D", 300, "2026-03-20"),
    p("banco", "C", 300, "2026-03-20"),
  ];

  it("balancete de março: saldo anterior, movimento, saldo final e sintéticas", () => {
    const linhas = balancete(contas, partidas, { inicio: "2026-03-01", fim: "2026-03-31" });
    const de = (id) => linhas.find((l) => l.conta_id === id);
    expect(de("banco")).toMatchObject({
      saldo_anterior: 8000,
      debitos: 0,
      creditos: 1500,
      saldo_final: 6500,
    });
    expect(de("mat")).toMatchObject({ saldo_anterior: 0, debitos: 1200, saldo_final: 1200 });
    expect(de("pend").saldo_final).toBe(300);
    expect(de("rec")).toMatchObject({ saldo_anterior: 3000, saldo_final: 3000 });
    expect(de("ativo")).toMatchObject({ saldo_anterior: 8000, saldo_final: 6800, nivel: 1 });
    expect(de("banco").nivel).toBe(2);
    expect(de("forn")).toBeUndefined(); // sem movimento não aparece
    expect(conferirBalancete(linhas)).toEqual({ debitos: 1500, creditos: 1500, confere: true });
  });

  it("DRE do trimestre e por centro de custo", () => {
    const geral = dre(contas, partidas, { inicio: "2026-01-01", fim: "2026-03-31" });
    expect(geral).toMatchObject({ total_receitas: 3000, total_despesas: 1200, resultado: 1800 });
    const semObra = dre(contas, partidas, {
      inicio: "2026-01-01",
      fim: "2026-03-31",
      centroCustoId: "outro",
    });
    expect(semObra.resultado).toBe(0);
    const obra = dre(contas, partidas, {
      inicio: "2026-01-01",
      fim: "2026-03-31",
      centroCustoId: "cc1",
    });
    expect(obra.resultado).toBe(1800);
  });

  it("balanço fecha: ativo = passivo + PL + resultado", () => {
    const b = balanco(contas, partidas, { ate: "2026-03-31" });
    expect(b).toMatchObject({
      total_ativo: 6800,
      total_passivo: 0,
      total_patrimonio_liquido: 5000,
      resultado: 1800,
      confere: true,
    });
  });

  it("razão do banco com saldo corrido", () => {
    const r = razao(contasPorId.get("banco"), partidas, {
      inicio: "2026-03-01",
      fim: "2026-03-31",
    });
    expect(r.saldo_anterior).toBe(8000);
    expect(r.linhas.map((l) => l.saldo)).toEqual([6800, 6500]);
    expect(r.saldo_final).toBe(6500);
  });
});

describe("plano modelo de construtora", () => {
  it("é válido, sem código repetido e com as quatro contas de apoio", () => {
    const plano = planoModeloConstrutora();
    expect(validarPlano(plano)).toEqual([]);
    expect(plano.find((c) => c.codigo === "1.1.1.02").codigo_pai).toBe("1.1.1");
    expect(plano.find((c) => c.codigo === "3.1.1.01").codigo_pai).toBe("3.1");
    expect(plano.find((c) => c.codigo === "1").codigo_pai).toBeNull();
    expect(plano.find((c) => c.codigo === "1.2.2.01").codigo_pai).toBe("1.2.2");
    expect(plano.find((c) => c.codigo === "2.2.1.01").codigo_pai).toBe("2.2.1");
  });
  it("acusa plano sem conta de apoio e filho de conta analítica", () => {
    const plano = planoModeloConstrutora().filter((c) => c.funcao !== "pendente_documentacao");
    expect(validarPlano(plano).join(" ")).toMatch(/pendente_documentacao/);
    const torto = [
      ...planoModeloConstrutora(),
      {
        codigo: "1.1.1.01.1",
        nome: "Filho de analítica",
        natureza: "ativo",
        tipo: "analitica",
        codigo_pai: "1.1.1.01",
      },
    ];
    expect(validarPlano(torto).join(" ")).toMatch(/precisa ser sintética/);
  });
});
