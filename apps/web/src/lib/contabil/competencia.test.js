import { describe, it, expect } from "vitest";
import {
  casarRecebimentos,
  classificacaoDaNota,
  consumoDasNotas,
  notaLancavel,
  pareceSoCirculacao,
  saldoDasNotas,
} from "./competencia";
import { montarDesejados, exigirLigacaoDosAnexos, resumoDoMes, soTemAnexo } from "./montagem";
import { totais } from "./partidas";
import { planejarSincronizacao } from "./sincronizacao";
import { contasQueFaltam, planoModeloConstrutora, validarPlano } from "./plano-modelo";

const F = "11222333000181";
const CL = "44555666000199";
const mapas = {
  contaDaCategoria: new Map([
    ["cat-mat", "mat"],
    ["cat-obra", "receita"],
    ["cat-rend", "rend"],
  ]),
  contaDoBanco: new Map([["cf", "banco"]]),
  funcoes: {
    pendente_documentacao: "pend",
    despesa_a_classificar: "despx",
    receita_a_classificar: "recx",
    disponivel_a_classificar: "disp",
    fornecedores: "forn",
    clientes: "cli",
    recebimento_a_identificar: "ident",
  },
};
const compra = (extra = {}) => ({
  id: "n1",
  tipo: "NFe_recebida",
  numero: "10",
  valor_total: 1000,
  data_emissao: "2026-03-20",
  emit_cnpj: F,
  emit_nome: "Fornecedor",
  status: "Pendente Conferencia",
  ...extra,
});
const venda = (extra = {}) =>
  compra({ id: "v1", tipo: "NFSe_emitida", emit_cnpj: "0", dest_cnpj: CL, ...extra });
const pg = (extra = {}) => ({
  id: "t1",
  tipo: "Despesa",
  status: "Realizado",
  valor: 1000,
  data: "2026-04-10",
  conta_id: "cf",
  categoria_id: "cat-mat",
  fornecedor_id: "f",
  ...extra,
});
const rec = (extra = {}) =>
  pg({ tipo: "Receita", categoria_id: "cat-obra", fornecedor_id: null, ...extra });

const montar = ({ nota, ligada = true, valorVinculo, ...resto }) =>
  montarDesejados({
    cnpjPorFornecedor: new Map([["f", F]]),
    mapas,
    notas: nota ? [{ nota, classificacao: { categoria_id: "cat-mat" } }] : [],
    notaPorId: new Map(nota ? [[nota.id, nota]] : []),
    vinculosPorChave:
      nota && ligada
        ? new Map([
            [
              "sigo_financeiro:t1",
              [{ tipo: "nota", nota_id: nota.id, valor: valorVinculo ?? 1000 }],
            ],
          ])
        : new Map(),
    ...resto,
  });

// saldo por conta (débito - crédito) de tudo que foi calculado
const saldos = (desejados) => {
  const s = {};
  for (const d of desejados) {
    const t = totais(d.partidas);
    expect(t.debito).toBe(t.credito);
    for (const p of d.partidas)
      s[p.conta_id] = (s[p.conta_id] || 0) + (p.natureza === "D" ? p.valor : -p.valor);
  }
  return Object.fromEntries(Object.entries(s).filter(([, v]) => v !== 0));
};

describe("compra", () => {
  it("custo entra uma vez só, na emissão; o pagamento baixa o fornecedor", () => {
    const d = montar({ nota: compra(), transacoes: [pg()] });
    expect(d.map((x) => [x.evento.tipo, x.evento.data])).toEqual([
      ["nota_recebida", "2026-03-20"],
      ["despesa", "2026-04-10"],
    ]);
    expect(saldos(d)).toEqual({ mat: 1000, banco: -1000 });
  });
  it("nota ainda não paga fica devendo ao fornecedor", () => {
    expect(saldos(montar({ nota: compra() }))).toEqual({ mat: 1000, forn: -1000 });
  });
  it("parcela baixa só a parte paga", () => {
    const d = montar({ nota: compra(), valorVinculo: 400, transacoes: [pg({ valor: 400 })] });
    expect(saldos(d)).toEqual({ mat: 1000, forn: -600, banco: -400 });
  });
  it("juros justificados vão para a categoria; sem justificar, fica tudo pendente", () => {
    const args = { nota: compra(), transacoes: [pg({ valor: 1050 })] };
    expect(saldos(montar(args))).toEqual({ mat: 1000, forn: -1000, pend: 1050, banco: -1050 });
    const j = montar({ ...args, justificados: new Set(["sigo_financeiro:t1"]) });
    expect(saldos(j)).toEqual({ mat: 1050, banco: -1050 });
  });
  it("categoria que não exige nota, mas com nota ligada, também não duplica", () => {
    const d = montar({
      nota: compra(),
      transacoes: [pg()],
      regraDaCategoria: new Map([["cat-mat", "nao_exige"]]),
    });
    expect(saldos(d)).toEqual({ mat: 1000, banco: -1000 });
  });
  it("nota de antes da abertura não lança custo: o pagamento só baixa o saldo", () => {
    const d = montar({
      nota: compra({ data_emissao: "2025-12-20" }),
      transacoes: [pg()],
      dataAbertura: "2026-01-01",
    });
    expect(saldos(d)).toEqual({ forn: 1000, banco: -1000 });
  });
  it("nota marcada como não sendo compra: o pagamento volta a lançar o custo", () => {
    const d = montar({
      nota: compra(),
      transacoes: [pg()],
      tratamentoPorNota: new Map([["n1", { lancar: false }]]),
    });
    expect(saldos(d)).toEqual({ mat: 1000, banco: -1000 });
    expect(d).toHaveLength(1);
  });
});

describe("PDF da nota anexado", () => {
  const args = {
    transacoes: [pg()],
    anexosPorTransacao: new Map([["t1", [{ tipo: "nota_fiscal" }, { tipo: "nota_fiscal" }]]]),
  };
  const sug = (confianca) => new Map([["sigo_financeiro:t1", { confianca, vinculos: [] }]]);

  it("sem nota cadastrada, lança o custo no pagamento", () => {
    const d = montar(args);
    expect(d[0].situacao).toBe("com_nota");
    expect(soTemAnexo(d[0])).toBe(true);
    expect(saldos(d)).toEqual({ mat: 1000, banco: -1000 });
  });
  it("com nota igual cadastrada, exige ligar antes (não conta o custo duas vezes)", () => {
    const d = montar({ ...args, nota: compra(), ligada: false });
    const r = exigirLigacaoDosAnexos(d, sug("alta"), mapas);
    expect(r[1].situacao).toBe("divergente");
    expect(saldos(r)).toEqual({ mat: 1000, forn: -1000, pend: 1000, banco: -1000 });
    expect(exigirLigacaoDosAnexos(d, sug("baixa"), mapas)[1].situacao).toBe("com_nota");
  });
  it("depois de ligar, o PDF não soma com a nota", () => {
    const d = montar({ ...args, nota: compra() });
    expect(d[1].situacao).toBe("com_nota");
    expect(saldos(d)).toEqual({ mat: 1000, banco: -1000 });
  });
});

describe("venda", () => {
  const nota = venda();
  const args = {
    notas: [{ nota, classificacao: { categoria_id: "cat-obra" } }],
    notaPorId: new Map([["v1", nota]]),
    mapas,
  };
  it("receita na emissão; o recebimento baixa o cliente", () => {
    const d = montarDesejados({
      ...args,
      transacoes: [rec()],
      notasPorTransacao: new Map([["t1", [nota]]]),
    });
    expect(saldos(d)).toEqual({ banco: 1000, receita: -1000 });
  });
  it("recebimento menor (retenção) deixa o resto em aberto no cliente", () => {
    const d = montarDesejados({
      ...args,
      transacoes: [rec({ valor: 890 })],
      notasPorTransacao: new Map([["t1", [nota]]]),
    });
    expect(saldos(d)).toEqual({ banco: 890, cli: 110, receita: -1000 });
  });
  it("sem nota: a identificar, e cada escolha vai para a conta certa", () => {
    const com = (destino) =>
      montarDesejados({
        transacoes: [rec()],
        mapas,
        destinoPorChave: new Map(destino ? [["sigo_financeiro:t1", destino]] : []),
      });
    expect(com(null)[0].situacao).toBe("sem_documento");
    expect(saldos(com(null))).toEqual({ banco: 1000, ident: -1000 });
    expect(saldos(com("saldo_anterior"))).toEqual({ banco: 1000, cli: -1000 });
    expect(saldos(com("receita"))).toEqual({ banco: 1000, receita: -1000 });
    expect(resumoDoMes(com(null))).toMatchObject({ recebimentos_pendentes: 1, sem_documento: 0 });
  });
  it("rendimento (não exige nota) é receita direto", () => {
    const d = montarDesejados({
      transacoes: [rec({ categoria_id: "cat-rend" })],
      mapas,
      regraDaCategoria: new Map([["cat-rend", "nao_exige"]]),
    });
    expect(saldos(d)).toEqual({ banco: 1000, rend: -1000 });
  });
  it("sugere a nota pelo CNPJ do cliente", () => {
    const r = casarRecebimentos(
      [{ id: "r", tipo: "receita", valor: 1000, data: "2026-04-10", contraparte_cnpj: CL }],
      [nota, venda({ id: "v2", valor_total: 77 })]
    );
    expect(r.sugestoes[0]).toMatchObject({
      evento_id: "r",
      confianca: "alta",
      vinculos: [{ nota_id: "v1", valor: 1000 }],
    });
    expect(r.notasSemRecebimento.map((n) => n.id)).toEqual(["v2"]);
    expect(r.notasSemRecebimento[0].emit_cnpj).toBe("0");
  });
  it("nota emitida ligada por engano a um pagamento não baixa fornecedor", () => {
    const d = montar({ nota, transacoes: [pg()], notas: [] });
    expect(saldos(d)).toEqual({ mat: 1000, banco: -1000 });
  });
});

describe("quais notas entram", () => {
  it("remessa e devolução ficam de fora; venda com remessa entra; a pessoa decide por cima", () => {
    const n = (natureza_operacao) => compra({ natureza_operacao });
    expect(pareceSoCirculacao(n("Remessa para conserto"))).toBe(true);
    expect(notaLancavel(n("DEVOLUÇÃO DE MERCADORIA"))).toBe(false);
    expect(notaLancavel(n("Venda com remessa futura"))).toBe(true);
    expect(notaLancavel(n("Remessa"), { lancar: true })).toBe(true);
    expect(notaLancavel(n(null), { lancar: null })).toBe(true);
  });
  it("cancelada, sem valor ou sem data não entra", () => {
    expect(notaLancavel(compra({ status: "Cancelada" }))).toBe(false);
    expect(notaLancavel(compra({ valor_total: null }))).toBe(false);
    expect(notaLancavel(compra({ data_emissao: null }))).toBe(false);
    expect(notaLancavel(compra({ tipo: "NFCe" }))).toBe(false);
  });
  it("herda a categoria do maior pagamento; a escolha da pessoa prevalece", () => {
    const m = [
      { id: "b", valor: 10, categoria_id: "x", projeto_id: "p1" },
      { id: "a", valor: 90, categoria_id: "y", projeto_id: "p2" },
    ];
    expect(classificacaoDaNota(m)).toEqual({
      categoria_id: "y",
      centro_custo_id: null,
      projeto_id: "p2",
    });
    expect(classificacaoDaNota(m, { categoria_id: "z" }).categoria_id).toBe("z");
    expect(classificacaoDaNota([]).categoria_id).toBeNull();
  });
  it("nota cancelada depois de lançada é estornada", () => {
    const [lancada] = montar({ nota: compra() });
    const r = planejarSincronizacao({
      desejados: montar({ nota: compra({ status: "Cancelada" }) }),
      gravados: [
        {
          evento: { ...lancada.evento, situacao_documento: "com_nota", removido: false },
          partidas: lancada.partidas.map((p) => ({ ...p, data: "2026-03-20" })),
        },
      ],
      mesesFechados: new Set(),
      dataAjuste: "2026-05-01",
    });
    expect(r.resumo.removidos).toBe(1);
  });
});

describe("contas que faltam no plano", () => {
  const modelo = planoModeloConstrutora();
  const NOVAS = ["1.2.2", "1.2.2.01", "2.1.5.90", "2.2", "2.2.1", "2.2.1.01", "2.2.1.02"];

  it("plano do modelo antigo recebe as contas novas e as funções", () => {
    const antigo = modelo
      .filter((c) => !NOVAS.includes(c.codigo))
      .map((c) => (["fornecedores", "clientes"].includes(c.funcao) ? { ...c, funcao: null } : c));
    const faltam = contasQueFaltam(antigo);
    expect(faltam.map((c) => c.codigo).sort()).toEqual(["1.1.2.01", "2.1.1.01", ...NOVAS].sort());
    const codigos = new Set(faltam.map((c) => c.codigo));
    expect(validarPlano([...antigo.filter((c) => !codigos.has(c.codigo)), ...faltam])).toEqual([]);
    expect(contasQueFaltam(modelo)).toEqual([]);
  });
  it("plano do contador recebe só as transitórias, sem mexer nas contas dele", () => {
    const contador = [
      { codigo: "1", nome: "ATIVO", natureza: "ativo", tipo: "sintetica", funcao: null },
      {
        codigo: "2.1.1.01",
        nome: "Salários",
        natureza: "passivo",
        tipo: "analitica",
        funcao: null,
      },
    ];
    const faltam = contasQueFaltam(contador);
    expect(faltam).toHaveLength(5);
    expect(faltam.every((c) => c.codigo_pai === null)).toBe(true);
    expect(faltam.some((c) => c.funcao === "fornecedores")).toBe(false);
  });
});

describe("saldo das notas", () => {
  it("soma parcelas de qualquer mês e não conta a mesma ligação duas vezes", () => {
    const notas = [compra({ transacao_id: "t1" }), compra({ id: "n2" })];
    const txs = new Map([["t1", { id: "t1", valor: 300 }]]);
    const v = [
      { nota_id: "n1", valor: 300, origem_id: "t1" },
      { nota_id: "n1", valor: 250.5, origem_id: "t9" },
    ];
    const saldo = saldoDasNotas(notas, consumoDasNotas(notas, v, txs));
    expect([...saldo]).toEqual([
      ["n1", 449.5],
      ["n2", 1000],
    ]);
    expect(saldoDasNotas(notas, consumoDasNotas(notas, [], txs)).get("n1")).toBe(700);
    // transação apagada não consome a nota
    expect(saldoDasNotas(notas, consumoDasNotas(notas, [], new Map())).get("n1")).toBe(1000);
  });
});

describe("PDF justificado e códigos ocupados", () => {
  it("justificar que são notas diferentes libera o pagamento", () => {
    const d = montar({
      transacoes: [pg()],
      anexosPorTransacao: new Map([["t1", [{ tipo: "nota_fiscal" }]]]),
    });
    const sug = new Map([["sigo_financeiro:t1", { confianca: "alta", vinculos: [] }]]);
    const just = new Set(["sigo_financeiro:t1"]);
    expect(exigirLigacaoDosAnexos(d, sug, mapas, just)[0].situacao).toBe("com_nota");
  });
  it("transitória com código ocupado pelo contador ganha outro código", () => {
    const ocupado = planoModeloConstrutora().find((c) => c.funcao === "pendente_documentacao");
    const faltam = contasQueFaltam([{ ...ocupado, nome: "Conta do contador", funcao: null }]);
    expect(faltam).toHaveLength(5);
    expect(faltam.find((c) => c.funcao === "pendente_documentacao").codigo).toBe("9.99.01");
  });
});

describe("como o Financeiro grava de verdade", () => {
  it("medição: nota cheia, recebimento líquido e impostos retidos zeram o cliente", () => {
    const nf = venda();
    const m = {
      ...mapas,
      funcoes: { ...mapas.funcoes, iss_retido: "iss", inss_retido: "inss" },
    };
    const imposto = (id, valor, descricao) =>
      pg({
        id,
        valor,
        descricao,
        status: "pago",
        categoria_id: null,
        conta_id: "cf",
        referencia_tipo: "medicao_obra_imposto",
      });
    const d = montarDesejados({
      mapas: m,
      notas: [{ nota: nf, classificacao: { categoria_id: "cat-obra" } }],
      notaPorId: new Map([["v1", nf]]),
      transacoes: [
        rec({ valor: 840, status: "Pago" }),
        imposto("i1", 50, "ISS retido 5%"),
        imposto("i2", 110, "INSS retido 11%"),
      ],
      notasPorTransacao: new Map([["t1", [nf]]]),
    });
    expect(saldos(d)).toEqual({ banco: 840, iss: 50, inss: 110, receita: -1000 });
    expect(resumoDoMes(d)).toMatchObject({ sem_documento: 0, recebimentos_pendentes: 0 });
  });
  it("parcelas com duas notas: cada parcela é coberta e o fornecedor zera", () => {
    const a = compra({ id: "a", valor_total: 600 });
    const b = compra({ id: "b", valor_total: 400 });
    const d = montarDesejados({
      mapas,
      notas: [a, b].map((nota) => ({ nota, classificacao: { categoria_id: "cat-mat" } })),
      notaPorId: new Map([
        ["a", a],
        ["b", b],
      ]),
      transacoes: [
        pg({
          parcelado: true,
          parcelas: [
            { valor: 500, status: "pago", data_pagamento: "2026-04-01" },
            { valor: 500, status: "pago", data_pagamento: "2026-05-01" },
          ],
        }),
      ],
      notasPorTransacao: new Map([["t1", [a, b]]]),
    });
    expect(d.slice(2).map((x) => x.situacao)).toEqual(["com_nota", "com_nota"]);
    expect(saldos(d)).toEqual({ mat: 1000, banco: -1000 });
  });
  it("despesa criada pelo XML da nota não fica sem documento", () => {
    const d = montarDesejados({ mapas, transacoes: [pg({ chave_nfe: "3126" })] });
    expect(d[0].situacao).toBe("com_nota");
  });
});
