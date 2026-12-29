import { describe, it, expect } from "vitest";
import { numeroBr } from "./numero-br";

describe("numeroBr: lê o número como o banco", () => {
  it("vírgula = formato brasileiro, ponto sozinho = decimal", () => {
    expect(numeroBr("1.234,56")).toBe(1234.56);
    expect(numeroBr("100,5")).toBe(100.5);
    expect(numeroBr("100.5")).toBe(100.5);
    expect(numeroBr(49.5)).toBe(49.5);
    expect(numeroBr("")).toBeNull();
    expect(numeroBr("R$ 10,00")).toBeNull();
    expect(numeroBr(null)).toBeNull();
  });
});
