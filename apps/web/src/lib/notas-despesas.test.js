import { describe, it, expect } from "vitest";
import { indiceDasNotas, planejarConciliacao, situacaoDaDespesa } from "./notas-despesas";

const CNPJ = "11222333000181";
const desp = (id, extra) => ({
  id,
  tipo: "Despesa",
  status: "em_aberto",
  valor: 100,
  data: "2026-03-10",
  fornecedor_id: "f",
  ...extra,
});
const nota = (id, extra) => ({
  id,
  tipo: "NFe_recebida",
  status: "Pendente Conferencia",
  emit_cnpj: CNPJ,
  valor_total: 100,
  data_emissao: "2026-03-01",
  chave_nfe: `chave-${id}`,
  ...extra,
});
const planejar = (despesas, notas, extra = {}) =>
  planejarConciliacao({
    despesas,
    indice: indiceDasNotas({ notas, ...extra }),
    cnpjPorFornecedor: new Map([["f", "11.222.333/0001-81"]]),
  });

describe("situação da despesa", () => {
  const situacao = (d, extra = {}, regra) => situacaoDaDespesa(d, indiceDasNotas(extra), regra);
  it("sem nada fica sem nota; cancelada e receita não entram", () => {
    expect(situacao(desp("a"))).toBe("sem_nota");
    expect(situacao(desp("a", { status: "Cancelado" }))).toBeNull();
    expect(situacao(desp("a", { tipo: "receita" }))).toBeNull();
  });
  it("nota ligada, chave, PDF da nota e vínculo da Contabilidade valem como nota", () => {
    expect(situacao(desp("a"), { notas: [nota("n", { transacao_id: "a" })] })).toBe("com_nota");
    expect(situacao(desp("a", { chave_nfe: "x" }))).toBe("com_nota");
    expect(situacao(desp("a"), { anexos: [{ transacao_id: "a", tipo: "nota_fiscal" }] })).toBe(
      "com_nota"
    );
    expect(
      situacao(desp("a"), { notas: [nota("n")], vinculos: [{ nota_id: "n", transacao_id: "a" }] })
    ).toBe("com_nota");
  });
  it("comprovante de pagamento e nota cancelada não valem", () => {
    expect(situacao(desp("a"), { anexos: [{ transacao_id: "a", tipo: "comprovante" }] })).toBe(
      "sem_nota"
    );
    expect(
      situacao(desp("a", { chave_nfe: "chave-n" }), {
        notas: [nota("n", { transacao_id: "a", status: "Cancelada" })],
      })
    ).toBe("sem_nota");
  });
  it("autorizada sai do vermelho; revogada volta", () => {
    expect(situacao(desp("a"), { autorizacoes: [{ transacao_id: "a" }] })).toBe("autorizada");
    expect(
      situacao(desp("a"), { autorizacoes: [{ transacao_id: "a", revogado_em: "2026-03-11" }] })
    ).toBe("sem_nota");
  });
  it("categoria que não exige nota não fica vermelha", () => {
    expect(situacao(desp("a", { categoria_id: "t" }), {}, new Map([["t", "nao_exige"]]))).toBe(
      "nao_exige"
    );
  });
});

describe("plano da conciliação", () => {
  it("liga sozinho o par único de mesmo CNPJ e valor", () => {
    const p = planejar([desp("a")], [nota("n")]);
    expect(p.ligar).toHaveLength(1);
    expect(p.ligar[0]).toMatchObject({ transacao_id: "a", notas: [{ id: "n" }] });
    expect(p.criar).toHaveLength(0);
  });
  it("duas despesas iguais para uma nota: não escolhe sozinho", () => {
    const p = planejar([desp("a"), desp("b")], [nota("n")]);
    expect(p.ligar).toHaveLength(0);
    expect(p.revisar).toHaveLength(1);
  });
  it("duas notas iguais para uma despesa: não escolhe sozinho", () => {
    const p = planejar([desp("a")], [nota("n"), nota("m")]);
    expect(p.ligar).toHaveLength(0);
    expect(p.revisar).toHaveLength(1);
  });
  it("despesa igual sem CNPJ também gera dúvida", () => {
    const p = planejar([desp("a"), desp("b", { fornecedor_id: null })], [nota("n")]);
    expect(p.ligar).toHaveLength(0);
  });
  it("parcela de nota maior vai para revisão, sem ligar", () => {
    const p = planejar([desp("a", { valor: 50 })], [nota("n")]);
    expect(p.ligar).toHaveLength(0);
    expect(p.revisar).toHaveLength(1);
  });
  it("nota sem despesa entra em criar; cancelada, remessa e já lançada não", () => {
    const p = planejar(
      [desp("a", { valor: 7, chave_nfe: "chave-j" })],
      [
        nota("n"),
        nota("c", { status: "Cancelada" }),
        nota("r", { natureza_operacao: "Remessa para conserto" }),
        nota("j", { valor_total: 7 }),
      ]
    );
    expect(p.criar.map((c) => c.nota.id)).toEqual(["n"]);
  });
  it("avisa quando a nota a criar tem despesa de mesmo valor", () => {
    const p = planejar([desp("a"), desp("b", { fornecedor_id: null })], [nota("n"), nota("m")]);
    for (const c of p.criar) expect(c.parecidas).toBeGreaterThan(0);
  });
});
