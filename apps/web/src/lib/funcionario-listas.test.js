import { describe, it, expect } from "vitest";
import {
  CAMPOS_DE_LISTA,
  ESTADOS_CIVIS,
  INSTRUCOES,
  RACAS,
  TIPOS_CONTA,
  ajustarListasDaLinha,
  motivoDaFalha,
} from "./funcionario-listas";

describe("listas do cadastro de funcionário", () => {
  it("são as quatro do CHECK da tabela funcionario, com o texto exato", () => {
    expect(CAMPOS_DE_LISTA.map(([campo]) => campo)).toEqual([
      "estado_civil",
      "raca_cor",
      "grau_instrucao",
      "banco_tipo_conta",
    ]);
    // cópia literal do CHECK da migração 0009: mudar uma letra aqui faz o banco recusar a linha
    expect(ESTADOS_CIVIS).toEqual([
      "Solteiro",
      "Casado",
      "Divorciado",
      "Viúvo",
      "União Estável",
      "Outros",
    ]);
    expect(RACAS).toEqual(["Indígena", "Branca", "Negra", "Amarela", "Parda", "Outros"]);
    expect(INSTRUCOES).toEqual([
      "Analfabeto",
      "Fundamental até 5º Incompleto",
      "Fundamental 5º Completo",
      "Fundamental 6º ao 9º",
      "Fundamental Completo",
      "Ensino Médio Incompleto",
      "Ensino Médio Completo",
      "Superior Incompleto",
      "Superior Completo",
      "Pós-Graduação",
      "Mestrado",
      "Doutorado",
    ]);
    expect(TIPOS_CONTA).toEqual(["Conta Corrente", "Conta Poupança"]);
  });

  it("nenhuma opção se confunde com outra da mesma lista depois de normalizada", () => {
    // em maiúsculas e sem o "º", cada opção tem de voltar para ela mesma, nunca para uma vizinha
    for (const [campo, , , opcoes] of CAMPOS_DE_LISTA) {
      for (const opcao of opcoes) {
        const r = ajustarListasDaLinha({ [campo]: opcao.toUpperCase().replace(/º/g, "") }, 2);
        expect(r.erros).toEqual([]);
        expect(r.linha[campo]).toBe(opcao);
      }
    }
  });
});

describe("ajustarListasDaLinha", () => {
  it("o caso real: escrita diferente vira a opção da lista, sem erro", () => {
    const r = ajustarListasDaLinha(
      { nome_completo: "Fulano", grau_instrucao: "ensino médio completo", raca_cor: "PARDA" },
      7
    );
    expect(r.linha).toEqual({
      nome_completo: "Fulano",
      grau_instrucao: "Ensino Médio Completo",
      raca_cor: "Parda",
    });
    expect(r.erros).toEqual([]);
  });

  it("o que não existe na lista vira erro da prévia, com a linha e as opções", () => {
    const r = ajustarListasDaLinha({ estado_civil: "Solteira", banco_tipo_conta: "Salário" }, 3);
    expect(r.erros).toEqual([
      'Linha 3: Estado civil "Solteira" não está na lista. Use: Solteiro, Casado, Divorciado, Viúvo, União Estável ou Outros.',
      'Linha 3: Tipo de conta "Salário" não está na lista. Use: Conta Corrente ou Conta Poupança.',
    ]);
  });

  it("não muda a linha recebida nem os campos que não são de lista", () => {
    const original = { cpf: "000", estado_civil: "casado" };
    const r = ajustarListasDaLinha(original, 2);
    expect(original.estado_civil).toBe("casado");
    expect(r.linha).toEqual({ cpf: "000", estado_civil: "Casado" });
  });
});

describe("motivoDaFalha", () => {
  it("traduz o CHECK de lista para o nome do campo", () => {
    const e = new Error(
      'new row for relation "funcionario" violates check constraint "funcionario_grau_instrucao_check"'
    );
    expect(motivoDaFalha(e)).toBe("Grau de instrução fora da lista");
  });

  it("qualquer outro erro passa como veio, e erro vazio tem texto", () => {
    expect(motivoDaFalha(new Error("sem permissão"))).toBe("sem permissão");
    expect(motivoDaFalha(null)).toBe("erro desconhecido");
  });
});
