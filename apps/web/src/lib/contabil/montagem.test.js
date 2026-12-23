import { describe, it, expect } from "vitest";
import { montarDesejados, vinculosImplicitos, resumoDoMes, regraPadrao } from "./montagem";

const mapas = {
  contaDaCategoria: new Map([["cat-mat", "mat"]]),
  contaDoBanco: new Map([["cf-banco", "banco"]]),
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
const tx = (id, extra = {}) => ({
  id,
  tipo: "Despesa",
  status: "Realizado",
  valor: 500,
  data: "2026-03-05",
  conta_id: "cf-banco",
  categoria_id: "cat-mat",
  fornecedor_id: "f1",
  ...extra,
});
const cnpjPorFornecedor = new Map([["f1", "11222333000181"]]);

describe("regra padrão", () => {
  it("pagamento e recebimento pedem nota (competência)", () => {
    expect(regraPadrao()).toBe("exige_nota");
  });
});

describe("documentos que o Financeiro já tem", () => {
  const evento = { tipo: "despesa", valor: 500 };
  it("nota ligada à transação vale; nota maior é pagamento parcial", () => {
    const v = vinculosImplicitos(evento, {
      notas: [{ id: "n1", valor_total: 1000, emit_cnpj: "11222333000181" }],
    });
    expect(v).toEqual([
      { tipo: "nota", nota_id: "n1", valor: 500, emit_cnpj: "11222333000181", implicito: true },
    ]);
  });
  it("PDF de nota anexado vale como nota; recibo vale como outro documento", () => {
    expect(vinculosImplicitos(evento, { anexos: [{ tipo: "nota_fiscal" }] })[0].tipo).toBe("nota");
    expect(vinculosImplicitos(evento, { anexos: [{ tipo: "recibo" }] })[0].tipo).toBe("outro");
  });
  it("comprovante de PIX não é documento da despesa", () => {
    expect(vinculosImplicitos(evento, { anexos: [{ tipo: "comprovante" }] })).toEqual([]);
  });
});

describe("montar desejados", () => {
  it("pagamento sem nada vai para a transitória; com nota vai para a despesa", () => {
    const d = montarDesejados({
      transacoes: [tx("t1"), tx("t2")],
      cnpjPorFornecedor,
      mapas,
      notasPorTransacao: new Map([
        ["t2", [{ id: "n1", valor_total: 500, emit_cnpj: "11222333000181" }]],
      ]),
    });
    expect(d.map((x) => x.situacao)).toEqual(["sem_documento", "com_nota"]);
    expect(d.map((x) => x.partidas[0].conta_id)).toEqual(["pend", "mat"]);
  });

  it("vínculo feito na conferência e justificativa mudam a situação", () => {
    const d = montarDesejados({
      transacoes: [tx("t1"), tx("t2")],
      cnpjPorFornecedor,
      mapas,
      vinculosPorChave: new Map([
        ["sigo_financeiro:t1", [{ tipo: "nota", valor: 500, emit_cnpj: "11222333000181" }]],
      ]),
      justificados: new Set(["sigo_financeiro:t2"]),
    });
    expect(d.map((x) => x.situacao)).toEqual(["com_nota", "justificado"]);
  });

  it("regra da categoria manda; previsto fica de fora; transferência entra", () => {
    const d = montarDesejados({
      transacoes: [tx("t1"), tx("t2", { status: "Previsto" })],
      transferencias: [
        {
          id: "x1",
          valor: 100,
          data: "2026-03-02",
          conta_origem_id: "cf-banco",
          conta_destino_id: "outra",
        },
      ],
      mapas,
      regraDaCategoria: new Map([["cat-mat", "nao_exige"]]),
    });
    expect(d).toHaveLength(2);
    expect(d[0].situacao).toBe("nao_exige");
    expect(d[1].evento.tipo).toBe("transferencia");
  });

  it("resumo conta as pendências e o que falta mapear", () => {
    const d = montarDesejados({
      transacoes: [tx("t1"), tx("t2", { categoria_id: "nova", conta_id: "cf-novo", valor: 200 })],
      mapas,
      regraDaCategoria: new Map([["nova", "nao_exige"]]),
    });
    expect(resumoDoMes(d)).toMatchObject({
      movimentos: 2,
      sem_documento: 1,
      valor_pendente: 500,
      sem_categoria_mapeada: 1,
      sem_banco_mapeado: 1,
    });
  });
});
