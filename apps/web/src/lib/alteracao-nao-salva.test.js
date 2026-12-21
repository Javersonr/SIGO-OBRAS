import { describe, it, expect } from "vitest";
import { assinaturaDasParcelas, formularioAlterado } from "./alteracao-nao-salva";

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

describe("assinaturaDasParcelas", () => {
  it("percebe a edição feita no próprio objeto da parcela", () => {
    const parcelas = [{ data_vencimento: "2026-12-21", valor: 10 }];
    const antes = assinaturaDasParcelas(parcelas);
    expect(assinaturaDasParcelas(parcelas)).toBe(antes);
    parcelas[0].valor = 20;
    expect(assinaturaDasParcelas(parcelas)).not.toBe(antes);
  });

  it("pagar a parcela não conta (já foi gravado); valor em texto é o mesmo valor", () => {
    const antes = assinaturaDasParcelas([{ data_vencimento: "2026-12-21", valor: "10" }]);
    const paga = [
      { data_vencimento: "2026-12-21", valor: 10, status: "pago", data_pagamento: "x" },
    ];
    expect(assinaturaDasParcelas(paga)).toBe(antes);
  });

  it("ligar o parcelamento conta; lista ausente é igual a vazia", () => {
    expect(assinaturaDasParcelas([{ valor: 1 }])).not.toBe(assinaturaDasParcelas([]));
    expect(assinaturaDasParcelas(undefined)).toBe(assinaturaDasParcelas([]));
  });
});
