import { describe, it, expect } from "vitest";
import { centroCustoDoItem, centroCustoParaGravar } from "./receita-centro-custo";

// Bug: o campo "Centro de custo" aparecia no formulário da Receita, mas nada
// era gravado em transacao_financeira (centro_custo_id / centro_custo_nome).
// Estas funções montam o par que vai para o banco e o valor do formulário na
// edição, no mesmo padrão da Despesa.

describe("centroCustoParaGravar", () => {
  it("id + nome → grava os dois", () => {
    expect(
      centroCustoParaGravar({ centro_custo_id: "cc-1", centro_custo_nome: "Obra Alfa" })
    ).toEqual({ centro_custo_id: "cc-1", centro_custo_nome: "Obra Alfa" });
  });

  it("string vazia nos dois → null nos dois", () => {
    expect(centroCustoParaGravar({ centro_custo_id: "", centro_custo_nome: "" })).toEqual({
      centro_custo_id: null,
      centro_custo_nome: null,
    });
  });

  it("campos ausentes (formulário antigo) → null nos dois", () => {
    expect(centroCustoParaGravar({})).toEqual({ centro_custo_id: null, centro_custo_nome: null });
    expect(centroCustoParaGravar(undefined)).toEqual({
      centro_custo_id: null,
      centro_custo_nome: null,
    });
    expect(centroCustoParaGravar(null)).toEqual({
      centro_custo_id: null,
      centro_custo_nome: null,
    });
  });

  it("combobox limpo (null) → null nos dois, para o update apagar o vínculo", () => {
    expect(centroCustoParaGravar({ centro_custo_id: null, centro_custo_nome: null })).toEqual({
      centro_custo_id: null,
      centro_custo_nome: null,
    });
  });

  it("só o nome (receita antiga sem id) → mantém o nome e não inventa id", () => {
    expect(
      centroCustoParaGravar({ centro_custo_id: "", centro_custo_nome: "Texto antigo" })
    ).toEqual({ centro_custo_id: null, centro_custo_nome: "Texto antigo" });
  });

  it("sempre devolve exatamente as duas chaves (o update precisa enviar null para limpar)", () => {
    expect(Object.keys(centroCustoParaGravar({})).sort()).toEqual([
      "centro_custo_id",
      "centro_custo_nome",
    ]);
  });
});

describe("centroCustoDoItem", () => {
  it("lê id e nome gravados", () => {
    expect(centroCustoDoItem({ centro_custo_id: "cc-1", centro_custo_nome: "Obra Alfa" })).toEqual({
      centro_custo_id: "cc-1",
      centro_custo_nome: "Obra Alfa",
    });
  });

  it("sem centro de custo → strings vazias (valor controlado do combobox)", () => {
    expect(centroCustoDoItem({})).toEqual({ centro_custo_id: "", centro_custo_nome: "" });
    expect(centroCustoDoItem({ centro_custo_id: null, centro_custo_nome: null })).toEqual({
      centro_custo_id: "",
      centro_custo_nome: "",
    });
    expect(centroCustoDoItem(undefined)).toEqual({ centro_custo_id: "", centro_custo_nome: "" });
  });

  it("receita legada: o texto livre `centro_custo` vira o nome", () => {
    expect(centroCustoDoItem({ centro_custo: "Texto legado" })).toEqual({
      centro_custo_id: "",
      centro_custo_nome: "Texto legado",
    });
  });

  it("centro_custo_nome tem prioridade sobre o texto legado", () => {
    expect(
      centroCustoDoItem({
        centro_custo_id: "cc-2",
        centro_custo_nome: "Nome novo",
        centro_custo: "Texto legado",
      })
    ).toEqual({ centro_custo_id: "cc-2", centro_custo_nome: "Nome novo" });
  });

  it("ida e volta: editar e salvar sem mexer preserva o centro de custo", () => {
    const item = { centro_custo_id: "cc-3", centro_custo_nome: "Obra Beta" };
    expect(centroCustoParaGravar(centroCustoDoItem(item))).toEqual(item);
  });
});
