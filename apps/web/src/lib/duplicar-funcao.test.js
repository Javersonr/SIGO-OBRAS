import { describe, expect, it } from "vitest";
import { bancoDeTeste, colunasDe } from "./banco-de-teste";
import { duplicarFuncao } from "./duplicar-funcao";

/** Todo modelo que a tabela tiver, para a cópia não esquecer nenhum (as opções da autorização formal ficavam). */
const MODELOS = Object.fromEntries(
  [...colunasDe("funcao").keys()].filter((c) => c.startsWith("modelo_")).map((c) => [c, `["${c}"]`])
);
const FUNCAO = {
  id: "f1",
  empresa_id: "e1",
  nome: "Eletricista",
  categoria: "Operacional",
  salario: 2500,
  ativo: true,
  ...MODELOS,
};
const treinamento = (id, resto = {}) => ({
  id,
  empresa_id: "e1",
  funcao_id: "f1",
  nome: `Treinamento ${id}`,
  carga_horaria: 40,
  validade_meses: 24,
  obrigatorio: true,
  ativo: true,
  ...resto,
});
const duplicar = async (treinamentos) => {
  const { sigo, linhas } = bancoDeTeste({ funcao: [FUNCAO], treinamento: treinamentos });
  const nova = await duplicarFuncao(sigo, FUNCAO, "e1");
  return { nova, copias: linhas("treinamento").filter((t) => t.funcao_id === nova.id) };
};

describe("duplicarFuncao", () => {
  it("copia a função com todos os modelos e os treinamentos que ela exige", async () => {
    const { nova, copias } = await duplicar([
      treinamento("t1", { modelo_treinamento_id: "m1" }),
      treinamento("t2"),
      treinamento("t3", { funcao_id: "outra" }),
    ]);
    expect(nova).toMatchObject({ ...FUNCAO, id: nova.id, nome: "Eletricista (cópia)" });
    expect(nova.id).not.toBe("f1");
    expect(copias).toMatchObject([
      {
        nome: "Treinamento t1",
        carga_horaria: 40,
        validade_meses: 24,
        modelo_treinamento_id: "m1",
      },
      { nome: "Treinamento t2", obrigatorio: true, ativo: true },
    ]);
  });

  it("não leva o certificado importado de uma pessoa, que fica na mesma tabela", async () => {
    const { copias } = await duplicar([
      treinamento("t1", { aluno_nome: "" }),
      treinamento("t2", { aluno_nome: "Pessoa Teste", arquivo_pdf_url: "x.pdf" }),
    ]);
    expect(copias.map((t) => t.nome)).toEqual(["Treinamento t1"]);
  });

  it("função sem treinamento também duplica", async () => {
    expect((await duplicar([])).copias).toEqual([]);
  });

  it("junta as assinaturas dos instrutores quando a do treinamento está vazia", async () => {
    const instrutor_nome = JSON.stringify([
      { nome: "A", assinatura_url: "a.png" },
      { nome: "B", assinatura_url: "b.png" },
    ]);
    const { copias } = await duplicar([
      treinamento("t1", { instrutor_nome }),
      treinamento("t2", { instrutor_nome, instrutor_assinatura_url: "propria.png" }),
    ]);
    expect(copias.map((t) => t.instrutor_assinatura_url)).toEqual(["a.png|b.png", "propria.png"]);
  });
});
