import { expect, it } from "vitest";
import { carimbo } from "./carimbo.js";

it("a foto leva o dia, a hora de Brasília e o lugar, com o tamanho do erro", () => {
  const agora = "2026-03-03T01:05:00.000Z"; // 22h05 do dia 2
  expect(carimbo(agora, { lat: -15.1234567, lon: -47.5, erro: 11.2 })).toBe(
    "02/03/2026 22:05 · -15.12346, -47.50000 (±12 m)"
  );
  expect(carimbo(new Date(agora), null)).toBe("02/03/2026 22:05 · sem localização");
});
