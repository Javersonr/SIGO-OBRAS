import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import process from "node:process";

// O RDO é documento de obra: data e dia da semana têm de ser os do diário, não os da véspera.
const pdf = vi.hoisted(() => ({ textos: [], arquivo: "" }));
vi.mock("@/api/sigoClient", () => ({ resolveStorageUrl: async () => null }));
vi.mock("jspdf", () => ({
  default: function JsPDFFalso() {
    const alvo = {
      text: (t) => pdf.textos.push(...[].concat(t)),
      save: (nome) => {
        pdf.arquivo = nome;
      },
      splitTextToSize: (t) => [String(t)],
      getTextWidth: () => 10,
    };
    return new Proxy(alvo, { get: (o, p) => (p in o ? o[p] : () => {}) });
  },
}));

import { gerarRelatorioDiarioPDF, imprimirDiario } from "./RelatorioPDFDiario";

const fusoOriginal = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/Sao_Paulo";
});
afterAll(() => {
  if (fusoOriginal === undefined) delete process.env.TZ;
  else process.env.TZ = fusoOriginal;
  vi.unstubAllGlobals();
});
beforeEach(() => {
  pdf.textos = [];
  pdf.arquivo = "";
});

const diario = {
  data: "2026-12-21", // segunda-feira
  created_date: "2026-12-22T02:30:00+00:00", // 23h30 de 21/12 em Brasília
  obra_nome: "Obra Teste",
  atividades: "Concretagem",
};

describe("RDO", () => {
  it("PDF sai com a data e o dia da semana do diário, também no nome do arquivo", async () => {
    await gerarRelatorioDiarioPDF(diario, { nome: "Empresa Teste" });
    const texto = pdf.textos.join("\n");
    expect(texto).toContain("21/12/2026");
    expect(texto).toContain("segunda-feira");
    expect(texto).not.toContain("20/12/2026");
    expect(pdf.arquivo).toBe("RDO_Obra_Teste_21-12-2026.pdf");
  });

  it("impressão sai com a mesma data e o mesmo dia da semana", async () => {
    let html = "";
    const janela = {
      document: { write: (t) => (html += t), close: () => {} },
      focus: () => {},
      print: () => {},
    };
    vi.stubGlobal("window", { open: () => janela });
    await imprimirDiario(diario, { nome: "Empresa Teste" });
    expect(html).toContain("21/12/2026");
    expect(html).toContain("segunda-feira");
    expect(html).not.toContain("20/12/2026");
  });
});
