import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Banco simulado: só os filtros que a contabilidade usa.
const banco = vi.hoisted(() => ({ tabelas: {}, chamadas: [] }));
vi.stubGlobal("window", { self: 1, top: 1 }); // lib/utils olha se está num iframe
vi.mock("@/api/sigoClient", () => {
  const consulta = (tabela) => {
    let linhas = [...(banco.tabelas[tabela] || [])];
    const filtro = (fn) => {
      linhas = linhas.filter(fn);
      return q;
    };
    const q = {
      select: () => q,
      order: () => q,
      or: () => q,
      eq: (c, v) => filtro((l) => l[c] === undefined || l[c] === v),
      is: (c, v) => filtro((l) => (l[c] ?? null) === v),
      in: (c, v) => filtro((l) => v.includes(l[c])),
      gte: (c, v) => filtro((l) => l[c] >= v),
      lte: (c, v) => filtro((l) => l[c] <= v),
      range: async (de, ate) => ({ data: linhas.slice(de, ate + 1), error: null }),
      maybeSingle: async () => ({ data: linhas[0] ?? null, error: null }),
      then: (ok, erro) => Promise.resolve({ data: linhas, error: null }).then(ok, erro),
    };
    return q;
  };
  return {
    sigo: { functions: { invoke: vi.fn() } },
    supabase: {
      from: consulta,
      rpc: async (nome, args) => {
        banco.chamadas.push([nome, args]);
        return { data: {}, error: null };
      },
    },
  };
});

const { carregarBase, carregarMes, sincronizarMes } = await import("@/lib/contabil/dados");
const { planoModeloConstrutora } = await import("@/lib/contabil/plano-modelo");
const { default: ConferenciaDocumentos } = await import("./ConferenciaDocumentos");
const { default: PlanoEMapeamento } = await import("./PlanoEMapeamento");

const E = "e1";
const CNPJ = "11222333000181";
const CLIENTE = "44555666000199";
const tx = (id, extra) => ({
  id,
  tipo: "Despesa",
  status: "Realizado",
  valor: 1000,
  data: "2026-03-10",
  conta_id: "cf",
  categoria_id: "mat",
  ...extra,
});
const nota = (id, extra) => ({
  id,
  tipo: "NFe_recebida",
  numero: id,
  valor_total: 1000,
  data_emissao: "2026-03-05",
  emit_cnpj: CNPJ,
  emit_nome: "Fornecedor Teste",
  status: "Conferida",
  ...extra,
});

beforeEach(() => {
  banco.chamadas = [];
  const contas = planoModeloConstrutora().map((c) => ({ ...c, id: c.codigo, ativo: true }));
  const analitica = (natureza) =>
    contas.find((c) => c.tipo === "analitica" && c.natureza === natureza && !c.funcao).id;
  banco.tabelas = {
    contabil_plano_conta: contas,
    contabil_mapa_categoria: [
      {
        id: "m1",
        categoria_id: "mat",
        conta_id: analitica("despesa"),
        regra_documento: "exige_nota",
      },
      {
        id: "m2",
        categoria_id: "obra",
        conta_id: analitica("receita"),
        regra_documento: "exige_nota",
      },
    ],
    contabil_mapa_conta_financeira: [
      { id: "b1", conta_financeira_id: "cf", conta_id: analitica("ativo") },
    ],
    categoria_financeira: [
      { id: "mat", nome: "Materiais", tipo: "Despesa" },
      { id: "obra", nome: "Medições", tipo: "Receita" },
    ],
    conta_financeira: [{ id: "cf", nome: "Banco", tipo: "corrente" }],
    empresa_config_fiscal: [{ id: "c", contabilidade_ativa: true }],
    contabil_lancamento: [
      { id: "a1", tipo: "abertura", data: "2026-01-01" },
      { id: "x1", tipo: "estorno", estorna_id: "a1", data: "2026-01-01" },
      { id: "a2", tipo: "abertura", data: "2026-01-01" },
    ],
    fornecedor: [{ id: "f", cnpj: CNPJ }],
    cliente: [{ id: "c", documento: CLIENTE }],
    transacao_financeira: [
      tx("t1", { fornecedor_id: "f", projeto_id: "obra-1" }), // ligada à n1
      tx("t2", { fornecedor_id: "f", valor: 700 }), // sem nota; a n2 bate
      tx("t3", { tipo: "Receita", categoria_id: "obra", cliente_id: "c", valor: 5000 }), // bate com v1
      tx("t4", { tipo: "Receita", categoria_id: "obra", valor: 90 }), // sem nada
    ],
    nota_fiscal_eletronica: [
      nota("n1", { transacao_id: "t1" }),
      nota("n2", { valor_total: 700, data_emissao: "2026-02-20" }),
      nota("n3", { valor_total: 55, natureza_operacao: "Remessa para conserto" }),
      nota("n4", { valor_total: 66, status: "Cancelada" }),
      nota("v1", {
        tipo: "NFSe_emitida",
        valor_total: 5000,
        dest_cnpj: CLIENTE,
        dest_nome: "Prefeitura Teste",
      }),
    ],
  };
});

const carregar = async () => {
  const base = await carregarBase(E);
  return { base, dados: await carregarMes(E, "2026-03", base) };
};

describe("do banco até a tela", () => {
  it("monta notas, pagamentos e sugestões do mês", async () => {
    const { base, dados } = await carregar();
    expect(base.planoCompleto).toBe(true);
    expect(base.abertura.id).toBe("a2"); // a primeira foi estornada
    expect(dados.desejados.map((d) => [d.evento.origem_id, d.situacao])).toEqual([
      ["n1", "com_nota"],
      ["v1", "com_nota"],
      ["t1", "com_nota"],
      ["t2", "sem_documento"],
      ["t3", "sem_documento"],
      ["t4", "sem_documento"],
    ]);
    // a nota herda a categoria e a obra do pagamento ligado
    expect(dados.desejados[0].evento).toMatchObject({ categoria_id: "mat", projeto_id: "obra-1" });
    const fornecedores = base.mapas.funcoes.fornecedores;
    const saldo = dados.desejados
      .flatMap((d) => d.partidas)
      .filter((p) => p.conta_id === fornecedores)
      .reduce((s, p) => s + (p.natureza === "D" ? p.valor : -p.valor), 0);
    expect(saldo).toBe(0);
    expect(dados.sugestoes.get("sigo_financeiro:t2").vinculos[0].nota_id).toBe("n2");
    expect(dados.sugestoes.get("sigo_financeiro:t3").confianca).toBe("alta");
    expect(dados.saldoDaNota.get("n1")).toBe(0);
  });

  it("vínculo e parcela gravados em outro mês contam; decisão do recebimento vale", async () => {
    const ev = (id, origem_id, extra) => ({
      id,
      origem: "sigo_financeiro",
      origem_id,
      tipo: "despesa",
      data: "2026-03-10",
      ...extra,
    });
    banco.tabelas.contabil_evento = [
      ev("e4", "t4", { tipo: "receita", recebimento_destino: "saldo_anterior" }),
      ev("e9", "t9", { data: "2026-04-10" }),
    ];
    banco.tabelas.transacao_financeira.push(tx("t9", { data: "2026-04-10", valor: 300 }));
    banco.tabelas.contabil_vinculo_documento = [
      { id: "l1", evento_id: "e9", tipo: "nota", nota_id: "n2", valor: 300 },
    ];
    const { base, dados } = await carregar();
    expect(dados.saldoDaNota.get("n2")).toBe(400);
    const t4 = dados.desejados.find((d) => d.evento.origem_id === "t4");
    expect(t4.situacao).toBe("justificado");
    expect(t4.partidas[1].conta_id).toBe(base.mapas.funcoes.clientes);
  });

  it("pago em minúscula, parcela de outro mês e nota ligada pela chave", async () => {
    banco.tabelas.transacao_financeira = [
      tx("t1", { tipo: "despesa", status: "pago", fornecedor_id: "f", chave_nfe: "K1" }),
      tx("t5", {
        status: "pendente",
        parcelado: true,
        parcelas: [
          { valor: 10, status: "pago", data_pagamento: "2026-02-10" },
          { valor: 20, status: "pago", data_pagamento: "2026-03-10" },
        ],
      }),
      tx("t6", { status: "em_aberto" }),
    ];
    for (const t of banco.tabelas.transacao_financeira) t.empresa_id = E;
    banco.tabelas.nota_fiscal_eletronica = [nota("n1", { chave_nfe: "K1", empresa_id: E })];
    const ev = (id, origem_parcela, data) => ({
      id,
      origem: "sigo_financeiro",
      origem_id: "t5",
      origem_parcela,
      tipo: "despesa",
      valor: 10,
      data,
    });
    banco.tabelas.contabil_evento = [ev("p1", 1, "2026-02-10"), ev("p2", 2, "2026-03-10")];
    const { dados } = await carregar();
    expect(dados.desejados.map((d) => [d.evento.origem_id, d.evento.valor, d.situacao])).toEqual([
      ["n1", 1000, "com_nota"],
      ["t1", 1000, "com_nota"],
      ["t5", 20, "sem_documento"],
    ]);
    // a parcela de fevereiro não pode ser estornada ao lançar março
    expect(dados.gravados.map((g) => g.evento.id)).toEqual(["p2"]);
    expect(dados.saldoDaNota.get("n1")).toBe(0);
  });

  it("lança o mês e recusa mês anterior à abertura", async () => {
    const { base, dados } = await carregar();
    const r = await sincronizarMes(E, "2026-03", base, dados);
    expect(r.novos).toBe(6);
    expect(banco.chamadas[0][0]).toBe("contabil_gravar_lancamentos");
    await expect(sincronizarMes(E, "2025-12", base)).rejects.toThrow(/anterior aos saldos/);
  });

  it("as telas desenham com esses dados", async () => {
    const { base, dados } = await carregar();
    const comum = { empresaId: E, base, executar: () => Promise.resolve(), ocupado: false };
    const doc = renderToStaticMarkup(<ConferenciaDocumentos {...comum} dados={dados} />);
    for (const t of [
      "Aceitar nota sugerida",
      "2 para identificar",
      "Receita nova, sem nota",
      "Notas emitidas no mês (3)",
      "Lançar como compra",
      "Buscar notas na Receita",
    ])
      expect(doc).toContain(t);
    expect(renderToStaticMarkup(<PlanoEMapeamento {...comum} />)).toContain(
      "Desfazer saldos de abertura"
    );
    const semAbertura = { ...comum, base: { ...base, abertura: null } };
    const plano = renderToStaticMarkup(<PlanoEMapeamento {...semAbertura} />);
    expect(plano).toContain("Saldo de Clientes a receber");
    expect(plano).toContain("Saldo de Fornecedores a pagar");
    expect(plano).not.toContain("Saldo de Recebimentos a identificar");
  });
});
