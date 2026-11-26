import { describe, it, expect } from "vitest";
import {
  MAX_BYTES_SENHA,
  MIN_CARACTERES_SENHA,
  TEXTO_REGRA_SENHA,
  conferirNovaSenha,
  motivoSenhaFraca,
} from "./politica-senha";

describe("motivoSenhaFraca (site)", () => {
  it("senha boa passa (null)", () => {
    expect(motivoSenhaFraca("Abcdefg1")).toBeNull();
    expect(motivoSenhaFraca("Obra-Nova-2026")).toBeNull();
  });

  it("6 caracteres não passam mais (o mínimo é 8)", () => {
    expect(MIN_CARACTERES_SENHA).toBe(8);
    expect(motivoSenhaFraca("Abc123")).toBe("Senha deve ter ao menos 8 caracteres");
  });

  it("exige minúscula, maiúscula e número", () => {
    expect(motivoSenhaFraca("ABCDEFG1")).toBe("Senha precisa de pelo menos 1 letra minúscula");
    expect(motivoSenhaFraca("abcdefg1")).toBe("Senha precisa de pelo menos 1 letra maiúscula");
    expect(motivoSenhaFraca("Abcdefgh!")).toBe("Senha precisa de pelo menos 1 número");
  });

  it("recusa trechos previsíveis e o que passa de 72 bytes", () => {
    expect(motivoSenhaFraca("MinhaSENHA1")).toBe("Senha muito previsível, escolha outra");
    expect(MAX_BYTES_SENHA).toBe(72);
    expect(motivoSenhaFraca("Aa1" + "ç".repeat(37))).toMatch(/72/);
  });

  it("texto único da regra nas telas", () => {
    expect(TEXTO_REGRA_SENHA).toBe(
      "Mínimo de 8 caracteres, com letra maiúscula, minúscula e número."
    );
  });
});

describe("conferirNovaSenha", () => {
  it("regra primeiro, depois a confirmação", () => {
    expect(conferirNovaSenha("abc", "abc")).toBe("Senha deve ter ao menos 8 caracteres");
    expect(conferirNovaSenha("Abcdefg1", "Abcdefg2")).toBe("As senhas não conferem");
    expect(conferirNovaSenha("Abcdefg1", "Abcdefg1")).toBeNull();
  });
});
