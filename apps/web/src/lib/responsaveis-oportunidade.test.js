import { describe, expect, it } from "vitest";
import { emailsDosResponsaveis } from "./responsaveis-oportunidade";

const PESSOAS = [
  { id: "v-ana", usuario_email: "ana@exemplo.com" },
  { id: "v-caio", usuario_email: "caio@exemplo.com" },
];

describe("emailsDosResponsaveis", () => {
  it("quem criou (guardado pelo id) e quem foi escolhido na lista (guardado pelo e-mail)", () => {
    expect(emailsDosResponsaveis(["v-ana", "caio@exemplo.com"], PESSOAS)).toEqual([
      "ana@exemplo.com",
      "caio@exemplo.com",
    ]);
  });

  it("a mesma pessoa guardada dos dois jeitos conta uma vez", () => {
    expect(emailsDosResponsaveis('["v-ana","ana@exemplo.com"]', PESSOAS)).toEqual([
      "ana@exemplo.com",
    ]);
  });

  it("id de quem não está mais na lista não vira responsável; lista vazia ou estragada não quebra", () => {
    expect(emailsDosResponsaveis(["v-saiu"], PESSOAS)).toEqual([]);
    expect(emailsDosResponsaveis(null, PESSOAS)).toEqual([]);
    expect(emailsDosResponsaveis("{}", PESSOAS)).toEqual([]);
  });
});
