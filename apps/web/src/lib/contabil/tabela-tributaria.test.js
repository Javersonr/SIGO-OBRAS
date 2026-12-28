import { describe, it, expect } from "vitest";
import { ATIVIDADES, aliquotasDaLei, beneficiosDas } from "./tabela-tributaria";

const todas = ATIVIDADES.map((a) => a.id);
const vigente = (atividade, imposto, dia, faixa = "normal") =>
  aliquotasDaLei([atividade]).filter(
    (l) =>
      l.imposto === imposto &&
      l.chave_tabela.includes(`:${faixa}:`) &&
      l.data_inicio <= dia &&
      (!l.data_fim || l.data_fim >= dia)
  );
const uma = (...args) => {
  const v = vigente(...args);
  expect(v).toHaveLength(1);
  return v[0].aliquota;
};

describe("tabela tributária", () => {
  it("IRPJ e CSLL sobre a receita, com o acréscimo só na faixa excedente", () => {
    expect(uma("servicos", "IRPJ", "2026-06-01")).toBe(4.8);
    expect(uma("obra_material", "IRPJ", "2026-06-01")).toBe(1.2);
    expect(uma("obra_material", "CSLL", "2026-06-01")).toBe(1.08);
    expect(uma("servicos", "IRPJ", "2026-06-01", "excedente")).toBe(5.28);
    expect(uma("servicos", "IRPJ", "2027-01-01", "excedente")).toBe(5.76);
    expect(vigente("servicos", "CSLL", "2026-03-31", "excedente")).toHaveLength(0);
    expect(uma("servicos", "CSLL", "2027-02-28", "excedente")).toBe(3.168);
    expect(uma("servicos", "CSLL", "2027-03-01", "excedente")).toBe(3.456);
  });
  it("PIS e COFINS acabam na véspera da CBS, sem dia vago nem dia dobrado", () => {
    for (const a of todas) {
      expect(uma(a, "COFINS", "2027-02-28")).toBe(3);
      expect(vigente(a, "CBS", "2027-02-28")).toHaveLength(0);
      expect(vigente(a, "PIS", "2027-03-01")).toHaveLength(0);
      expect(vigente(a, "CBS", "2027-03-01")).toHaveLength(1);
    }
  });
  it("CBS e IBS com a redução de cada atividade", () => {
    expect(uma("servicos", "CBS", "2027-03-01")).toBe(10.4);
    expect(uma("obra_material", "CBS", "2027-03-01")).toBe(5.2);
    expect(uma("locacao_imoveis", "CBS", "2027-03-01")).toBe(3.12);
    expect(uma("locacao_imoveis", "IBS", "2027-03-01")).toBe(0.03);
  });
  it("não inventa a CBS de 2028", () => {
    expect(vigente("servicos", "CBS", "2028-01-01")).toHaveLength(0);
  });
  it("chaves únicas, base legal em tudo, e nada se repete ao preencher de novo", () => {
    const l = aliquotasDaLei(todas);
    expect(new Set(l.map((x) => x.chave_tabela)).size).toBe(l.length);
    expect(l.every((x) => x.base_legal && x.situacao_legal)).toBe(true);
    expect(aliquotasDaLei(todas, l)).toHaveLength(0);
  });
  it("ISS e ICMS nunca são preenchidos", () => {
    expect(aliquotasDaLei(todas).some((l) => ["ISS", "ICMS"].includes(l.imposto))).toBe(false);
  });
  it("benefícios só da atividade marcada, mais os gerais", () => {
    const t = beneficiosDas(["locacao_bens"]).map((b) => b.base);
    expect(t).toContain("Súmula Vinculante 31 do STF");
    expect(t).not.toContain("Convênio ICMS 106/1996");
  });
});
