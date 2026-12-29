import fs from "node:fs";
import path from "node:path";
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Os componentes importam utilitários que leem `window` ao carregar; o ambiente de teste não tem DOM.
const { popover } = vi.hoisted(() => {
  const janela = {};
  janela.self = janela;
  janela.top = janela;
  globalThis.window = janela;
  return { popover: vi.fn() };
});
vi.mock("@/components/ui/popover", async (original) => {
  const ui = await original();
  const Popover = (props) => {
    popover(props);
    return <ui.Popover {...props} />;
  };
  return { ...ui, Popover };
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

// Dentro de uma janela (Sheet/Dialog), a lista que não é modal não rola com a roda do rato nem com o dedo, e o
// clique na área escura fecha a janela junto.
describe("lista com busca dentro de uma janela", () => {
  it("abre como modal", () => {
    html({ value: "a" });
    expect(popover.mock.lastCall[0].modal).toBe(true);
  });

  it("as listas com busca montadas à mão também", () => {
    const RAIZ = path.resolve(import.meta.dirname, "../..");
    const semModal = fs
      .readdirSync(RAIZ, { recursive: true })
      .filter((arquivo) => /\.jsx$/.test(arquivo) && !/\.test\.jsx$/.test(arquivo))
      .map((arquivo) => [String(arquivo), fs.readFileSync(path.join(RAIZ, arquivo), "utf8")])
      .filter(([, codigo]) => codigo.includes("<CommandList"))
      .filter(([, codigo]) =>
        (codigo.match(/<Popover\b(?:=>|[^>])*>/g) || []).some((marca) => !/\bmodal\b/.test(marca))
      )
      .map(([arquivo]) => arquivo);
    expect(semModal).toEqual([]);
  });
});
