import { describe, it, expect } from "vitest";
import { formularioAlterado } from "./alteracao-nao-salva";

const aberto = {
  conta_id: "c1",
  categoria_id: "",
  centro_custo_id: "",
  valor: "10",
  descricao: "x",
};

describe("formularioAlterado", () => {
  it("igual ao que abriu → false", () => {
    expect(formularioAlterado(aberto, { ...aberto })).toBe(false);
  });

  it("vazio, null e ausente são a mesma coisa", () => {
    expect(formularioAlterado(aberto, { ...aberto, categoria_id: null, projeto_id: null })).toBe(
      false
    );
  });

  it("trocar conta, categoria ou centro de custo → true", () => {
    expect(formularioAlterado(aberto, { ...aberto, conta_id: "c2" })).toBe(true);
    expect(
      formularioAlterado(aberto, { ...aberto, categoria_id: "k", categoria_nome: "Material" })
    ).toBe(true);
    expect(formularioAlterado(aberto, { ...aberto, centro_custo_id: "cc" })).toBe(true);
  });

  it("reescolher o mesmo item (só o nome aparece) não é alteração", () => {
    const antes = { categoria_id: "k" };
    expect(formularioAlterado(antes, { categoria_id: "k", categoria_nome: "Material" })).toBe(
      false
    );
  });

  it("nome trocado sem id é alteração", () => {
    expect(
      formularioAlterado(
        { fornecedor_id: "", fornecedor_nome: "A" },
        { fornecedor_id: "", fornecedor_nome: "B" }
      )
    ).toBe(true);
  });
});
