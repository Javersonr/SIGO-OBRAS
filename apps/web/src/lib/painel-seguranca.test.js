import { describe, expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import { contarAso, contarCursos } from "./painel-seguranca";

const HOJE = new Date(2026, 11, 24, 10); // 24/12/2026

describe("contarAso", () => {
  it("aso_vencimento já é o dia em que o exame vence: vencido, ou vencendo em até 30 dias", async () => {
    const { sigo } = bancoDeTeste({
      funcionario: [
        "2026-12-23", // venceu ontem
        "2026-01-10", // venceu em janeiro
        "2026-12-24", // vence hoje: ainda vale
        "2027-01-23", // 30 dias
        "2027-01-24", // 31 dias
        null,
      ].map((aso_vencimento, i) => ({ id: `f${i}`, aso_vencimento })),
    });
    expect(contarAso(await sigo.entities.Funcionario.filter({}), HOJE)).toEqual({
      vencidos: 2,
      vencendo: 2,
    });
  });
});

describe("contarCursos", () => {
  it("vence no fim do curso mais a validade em meses, ou 12 meses sem validade", async () => {
    const { sigo } = bancoDeTeste({
      treinamento: [
        { id: "t1", data_fim: "2024-12-01", validade_meses: 24 }, // 01/12/2026
        { id: "t2", data_fim: "2025-12-31", validade_meses: null }, // 31/12/2026
        { id: "t3", data_fim: "2025-12-31", validade_meses: 24 },
        { id: "t4", data_fim: null, validade_meses: 12 },
      ],
    });
    expect(contarCursos(await sigo.entities.Treinamento.filter({}), HOJE)).toEqual({
      vencidos: 1,
      vencendo: 1,
    });
  });
});
