import { describe, it, expect } from "vitest";
import {
  classificacaoDosDados,
  classificacaoParaGravar,
  contaDoPreLancamento,
} from "./pre-lancamento-classificacao";

const categorias = [{ id: "k1", nome: "Material" }];
const contas = [{ id: "c1" }, { id: "c2" }];

describe("classificação do pré-lançamento", () => {
  it("o que foi salvo volta igual ao reabrir (inclusive passando por JSON)", () => {
    const form = { categoria_id: "k1", centro_custo_id: "cc1", centro_custo_nome: "Obras" };
    const gravado = JSON.parse(JSON.stringify(classificacaoParaGravar(form, categorias)));
    expect(gravado.categoria_nome).toBe("Material");
    expect(classificacaoDosDados(gravado, categorias)).toEqual(form);
  });

  it("pré-lançamento antigo, sem as chaves → campos em branco", () => {
    const vazio = { categoria_id: "", centro_custo_id: "", centro_custo_nome: "" };
    expect(classificacaoDosDados({ valor: 10 }, categorias)).toEqual(vazio);
    expect(classificacaoDosDados(null, undefined)).toEqual(vazio);
  });

  it("categoria fora do cadastro não volta selecionada", () => {
    expect(classificacaoDosDados({ categoria_id: "velha" }, categorias).categoria_id).toBe("");
  });
});

describe("contaDoPreLancamento", () => {
  it("usa a conta do pré-lançamento quando ela existe", () => {
    expect(contaDoPreLancamento({ conta_financeira_id: "c2" }, contas)).toBe("c2");
  });

  it("conta apagada → em branco (obriga a escolher), nunca outra conta no lugar", () => {
    expect(contaDoPreLancamento({ conta_financeira_id: "velha" }, contas)).toBe("");
  });

  it("sem conta no pré-lançamento → a primeira, como antes", () => {
    expect(contaDoPreLancamento({}, contas)).toBe("c1");
    expect(contaDoPreLancamento(null, undefined)).toBe("");
  });
});
