/**
 * Paridade da regra de senha: o que a tela aceita (politica-senha.js) é exatamente o que o servidor
 * aceita (supabase/functions/_shared/politica-senha.ts), com as mesmas mensagens. Sem isso a tela
 * deixaria passar uma senha que o servidor recusa (ou o contrário).
 */
import { describe, it, expect } from "vitest";
import * as tela from "./politica-senha";
import * as servidor from "../../../../supabase/functions/_shared/politica-senha.ts";

const AMOSTRAS = [
  undefined,
  null,
  12345678,
  {},
  "",
  "Abc123",
  "Abc1234",
  "Abcdefg1",
  "ABCDEFG1",
  "abcdefg1",
  "Abcdefgh!",
  "Obra-Nova-2026",
  "Xy12345678",
  "ABCDEFGHa1",
  "QwertyuiX1",
  "PassWord99",
  "MinhaSENHA1",
  "Aa1" + "x".repeat(69),
  "Aa1" + "x".repeat(70),
  "Aa1" + "ç".repeat(37),
  "Aa1" + "ç".repeat(34),
  "  Espaços 1a  ",
  "Ünïcödé1x",
];

describe("politica-senha: paridade site × servidor", () => {
  it("mesmas constantes", () => {
    expect(tela.MIN_CARACTERES_SENHA).toBe(servidor.MIN_CARACTERES_SENHA);
    expect(tela.MAX_BYTES_SENHA).toBe(servidor.MAX_BYTES_SENHA);
    expect(tela.TRECHOS_PROIBIDOS).toEqual(servidor.TRECHOS_PROIBIDOS);
  });

  it.each(AMOSTRAS.map((s) => [JSON.stringify(s) ?? String(s), s]))(
    "mesmo veredito e mesma mensagem: %s",
    (_rotulo, senha) => {
      expect(tela.motivoSenhaFraca(senha)).toBe(servidor.motivoSenhaFraca(senha));
    }
  );

  it("cada trecho proibido dá o mesmo veredito", () => {
    for (const t of servidor.TRECHOS_PROIBIDOS) {
      const s = `Aa1${t.toUpperCase()}`;
      expect(tela.motivoSenhaFraca(s)).toBe(servidor.motivoSenhaFraca(s));
    }
  });
});
