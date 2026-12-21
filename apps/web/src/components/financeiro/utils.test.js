import { describe, it, expect } from "vitest";
import { estaVencido, formatarDataBR } from "./utils";

describe("formatarDataBR", () => {
  it("data sem hora sai no próprio dia, em qualquer fuso", () => {
    expect(formatarDataBR("2026-12-21")).toBe("21/12/2026");
    expect(formatarDataBR("2026-01-01")).toBe("01/01/2026");
  });

  it("vazio vira traço; data com hora continua funcionando", () => {
    expect(formatarDataBR(null)).toBe("-");
    expect(formatarDataBR("")).toBe("-");
    expect(formatarDataBR("2026-12-21T15:00:00Z")).toBe("21/12/2026");
  });
});

describe("estaVencido", () => {
  it("vence hoje não está atrasado; ontem está", () => {
    expect(estaVencido("2026-12-21", "2026-12-21")).toBe(false);
    expect(estaVencido("2026-12-20", "2026-12-21")).toBe(true);
    expect(estaVencido("2026-12-22", "2026-12-21")).toBe(false);
  });

  it("sem vencimento não conta como atrasado", () => {
    expect(estaVencido(null, "2026-12-21")).toBe(false);
  });
});
