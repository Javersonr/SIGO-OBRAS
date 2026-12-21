import React from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Os componentes importam utilitários que leem `window` ao carregar; o ambiente de teste não tem DOM.
vi.hoisted(() => {
  const janela = {};
  janela.self = janela;
  janela.top = janela;
  globalThis.window = janela;
});

import EntityCombobox from "./EntityCombobox";

const itens = [{ id: "a", nome: "Item A" }];
const html = (props) =>
  renderToStaticMarkup(<EntityCombobox items={itens} placeholder="Selecione" {...props} />);

describe("EntityCombobox — valor salvo fora da lista", () => {
  it("mostra o texto gravado em vez do placeholder", () => {
    const saida = html({ value: "apagado", rotuloGravado: "Item antigo" });
    expect(saida).toContain("Item antigo");
    expect(saida).not.toContain("Selecione");
  });

  it("item da lista tem prioridade; sem texto gravado fica o placeholder", () => {
    expect(html({ value: "a", rotuloGravado: "Item antigo" })).toContain("Item A");
    expect(html({ value: "", rotuloGravado: null })).toContain("Selecione");
  });
});
