import { describe, it, expect } from "vitest";
import { opcaoDaLista, ajustarCamposDeLista } from "./opcao-da-lista";

const INSTRUCOES = [
  "Fundamental até 5º Incompleto",
  "Fundamental 6º ao 9º",
  "Ensino Médio Completo",
  "Pós-Graduação",
];
const CAMPOS = [
  ["nome_completo", "Colaborador(a)"],
  ["data_nascimento", "Data de nascimento", "date"],
  ["estado_civil", "Estado civil", "select", ["Solteiro", "Viúvo"]],
  ["grau_instrucao", "Grau de instrução", "select", INSTRUCOES],
];

describe("opcaoDaLista", () => {
  it("o caso real: 'Ensino médio completo' vira a opção que o banco aceita", () => {
    expect(opcaoDaLista("Ensino médio completo", INSTRUCOES)).toBe("Ensino Médio Completo");
  });

  it("ignora maiúsculas, acentos, espaços, hífen e o sinal de ordinal", () => {
    expect(opcaoDaLista("  ENSINO  MEDIO COMPLETO ", INSTRUCOES)).toBe("Ensino Médio Completo");
    expect(opcaoDaLista("pos graduacao", INSTRUCOES)).toBe("Pós-Graduação");
    expect(opcaoDaLista("Fundamental 6° ao 9°", INSTRUCOES)).toBe("Fundamental 6º ao 9º");
  });

  it("não adivinha: o que não é a mesma opção volta null", () => {
    expect(opcaoDaLista("Ensino Médio", INSTRUCOES)).toBe(null);
    expect(opcaoDaLista("Técnico em Eletrotécnica", INSTRUCOES)).toBe(null);
    expect(opcaoDaLista("", INSTRUCOES)).toBe(null);
    expect(opcaoDaLista("   ", INSTRUCOES)).toBe(null);
    expect(opcaoDaLista(null, INSTRUCOES)).toBe(null);
    expect(opcaoDaLista("Solteiro", undefined)).toBe(null);
  });
});

describe("ajustarCamposDeLista", () => {
  it("troca pela opção da lista e só devolve os campos de lista preenchidos", () => {
    const r = ajustarCamposDeLista(
      {
        nome_completo: "fulano",
        estado_civil: "solteiro",
        grau_instrucao: "ensino médio completo",
      },
      CAMPOS
    );
    expect(r.valores).toEqual({
      estado_civil: "Solteiro",
      grau_instrucao: "Ensino Médio Completo",
    });
    expect(r.foraDaLista).toEqual([]);
  });

  it("aponta, com o rótulo, o que não existe na lista", () => {
    const r = ajustarCamposDeLista(
      { estado_civil: "Viúvo", grau_instrucao: "Técnico em Eletrotécnica" },
      CAMPOS
    );
    expect(r.valores).toEqual({ estado_civil: "Viúvo" });
    expect(r.foraDaLista).toEqual([
      { campo: "grau_instrucao", rotulo: "Grau de instrução", valor: "Técnico em Eletrotécnica" },
    ]);
  });

  it("campo vazio não é problema: o banco aceita em branco", () => {
    expect(ajustarCamposDeLista({ estado_civil: null, grau_instrucao: "" }, CAMPOS)).toEqual({
      valores: {},
      foraDaLista: [],
    });
    expect(ajustarCamposDeLista(null, CAMPOS)).toEqual({ valores: {}, foraDaLista: [] });
  });
});
