import { describe, it, expect } from "vitest";
import React from "react";
import {
  textoDoNo,
  coletarItens,
  filtrarItens,
  acharItem,
  mostraPlaceholder,
  blocosPorGrupo,
} from "./select-busca";

const h = React.createElement;

// Componentes de mentira só para marcar os tipos (a lib compara por identidade de tipo).
const Item = () => null;
const Grupo = () => null;
const Rotulo = () => null;
const Separador = () => null;
const Gatilho = () => null;
const Valor = () => null;
const Conteudo = () => null;
const Icone = () => null;
const TIPOS = { item: Item, grupo: Grupo, rotulo: Rotulo };

describe("textoDoNo", () => {
  it("devolve vazio para nulo, indefinido e booleano", () => {
    expect(textoDoNo(null)).toBe("");
    expect(textoDoNo(undefined)).toBe("");
    expect(textoDoNo(false)).toBe("");
    expect(textoDoNo(true)).toBe("");
  });

  it("converte texto e número (inclusive zero)", () => {
    expect(textoDoNo("Todos Status")).toBe("Todos Status");
    expect(textoDoNo(0)).toBe("0");
    expect(textoDoNo(2026)).toBe("2026");
  });

  it("junta arrays de texto sem inventar espaço", () => {
    expect(textoDoNo(["R$ ", 10, ",00"])).toBe("R$ 10,00");
    expect(textoDoNo(["Obra", " - ", "Centro"])).toBe("Obra - Centro");
  });

  it("lê o texto de elementos aninhados e ignora ícones sem texto", () => {
    const no = h("div", { className: "flex" }, h(Icone, { className: "w-3 h-3" }), "Pendente");
    expect(textoDoNo(no)).toBe("Pendente");
  });

  it("separa elementos vizinhos com espaço", () => {
    const no = h("div", null, h("div", null, "JS"), h("span", null, "contato@exemplo.test"));
    expect(textoDoNo(no)).toBe("JS contato@exemplo.test");
    const placa = [h("span", { key: "p" }, "ABC1D23"), " — Marca Modelo"];
    expect(textoDoNo(placa)).toBe("ABC1D23 — Marca Modelo");
  });

  it("atravessa Fragment e normaliza espaços sobrando", () => {
    const no = h(React.Fragment, null, "  Este ", h("b", null, "Mês"), "\n  ");
    expect(textoDoNo(no)).toBe("Este Mês");
  });
});

describe("coletarItens", () => {
  it("lê value, rótulo (o próprio nó), texto e disabled dos itens diretos", () => {
    const rotulo = h("span", null, "Recebido");
    const itens = coletarItens(
      [
        h(Item, { key: "a", value: "all" }, "Todos Status"),
        h(Item, { key: "b", value: "pago", disabled: true }, rotulo),
      ],
      TIPOS
    );
    expect(itens).toHaveLength(2);
    expect(itens[0]).toMatchObject({
      value: "all",
      label: "Todos Status",
      texto: "Todos Status",
      disabled: false,
      grupo: null,
      indice: 0,
    });
    expect(itens[1].label).toBe(rotulo);
    expect(itens[1]).toMatchObject({ value: "pago", texto: "Recebido", disabled: true, indice: 1 });
  });

  it("acha itens dentro de .map, Fragment, condicionais e elementos HTML", () => {
    const projetos = [
      { id: "p1", nome: "Praça Central" },
      { id: "p2", nome: "Estádio" },
    ];
    const filhos = [
      h(Item, { key: "all", value: "all" }, "Todos Projetos"),
      false,
      null,
      projetos.map((p) => h(Item, { key: p.id, value: p.id }, p.nome)),
      h(
        React.Fragment,
        { key: "f" },
        h("div", null, h(Item, { value: "extra" }, "Extra")),
        undefined
      ),
    ];
    const itens = coletarItens(filhos, TIPOS);
    expect(itens.map((i) => i.value)).toEqual(["all", "p1", "p2", "extra"]);
    expect(itens.map((i) => i.indice)).toEqual([0, 1, 2, 3]);
  });

  it("coleta a partir da árvore inteira do Select (gatilho + conteúdo)", () => {
    const arvore = [
      h(Gatilho, { key: "t", className: "w-[180px]" }, h(Valor, { placeholder: "Status" })),
      h(
        Conteudo,
        { key: "c" },
        h(Item, { value: "em_aberto" }, "Em aberto"),
        h(Item, { value: "atrasado" }, "Atrasado")
      ),
    ];
    expect(coletarItens(arvore, TIPOS).map((i) => i.texto)).toEqual(["Em aberto", "Atrasado"]);
  });

  it("marca o grupo e o rótulo de cada item (SelectGroup + SelectLabel)", () => {
    const itens = coletarItens(
      [
        h(Item, { key: "solto", value: "solto" }, "Solto"),
        h(
          Grupo,
          { key: "g1" },
          h(Rotulo, null, "Fiscal"),
          h(Item, { value: "cnd" }, "CND Federal"),
          h(Item, { value: "fgts" }, "FGTS")
        ),
        h(Separador, { key: "s" }),
        h(Grupo, { key: "g2" }, h(Rotulo, null, "Técnica"), h(Item, { value: "cat" }, "CAT")),
      ],
      TIPOS
    );
    expect(itens.map((i) => i.value)).toEqual(["solto", "cnd", "fgts", "cat"]);
    expect(itens[0].grupo).toBeNull();
    expect(itens[1].grupo).toBe(itens[2].grupo);
    expect(itens[1].grupo.rotulo).toBe("Fiscal");
    expect(itens[3].grupo.rotulo).toBe("Técnica");
    expect(itens[3].grupo.id).not.toBe(itens[1].grupo.id);
  });

  it("converte value para texto e usa vazio quando falta", () => {
    const itens = coletarItens(
      [h(Item, { key: "n", value: 2026 }, "2026"), h(Item, { key: "u" }, "Sem valor")],
      TIPOS
    );
    expect(itens[0].value).toBe("2026");
    expect(itens[1].value).toBe("");
  });

  it("textValue manda no texto da busca; sem texto nenhum, busca pelo value", () => {
    const itens = coletarItens(
      [
        h(Item, { key: "a", value: "x", textValue: "Caminhão" }, h(Icone)),
        h(Item, { key: "b", value: "so-icone" }, h(Icone)),
      ],
      TIPOS
    );
    expect(itens[0].texto).toBe("Caminhão");
    expect(itens[1].texto).toBe("so-icone");
  });

  it("guarda a className do item e não entra nos filhos dele", () => {
    const itens = coletarItens(
      [h(Item, { key: "a", value: "a", className: "text-red-600" }, h(Item, { value: "b" }, "B"))],
      TIPOS
    );
    expect(itens).toHaveLength(1);
    expect(itens[0].className).toBe("text-red-600");
  });

  it("sem filhos ou sem tipo de item devolve lista vazia", () => {
    expect(coletarItens(null, TIPOS)).toEqual([]);
    expect(coletarItens(undefined, TIPOS)).toEqual([]);
    expect(coletarItens([h(Item, { key: "a", value: "a" }, "A")], {})).toEqual([]);
  });
});

describe("filtrarItens", () => {
  const itens = coletarItens(
    [
      h(Item, { key: "1", value: "todos" }, "Todos Projetos"),
      h(Item, { key: "2", value: "mes" }, "Este Mês"),
      h(Item, { key: "3", value: "sj" }, "São João del-Rei"),
      h(Item, { key: "4", value: "led" }, "Iluminação LED"),
    ],
    TIPOS
  );

  it("busca vazia ou só com espaço devolve a mesma lista", () => {
    expect(filtrarItens(itens, "")).toBe(itens);
    expect(filtrarItens(itens, "   ")).toBe(itens);
    expect(filtrarItens(itens, undefined)).toBe(itens);
  });

  it("não diferencia maiúscula nem acento, dos dois lados", () => {
    expect(filtrarItens(itens, "MES").map((i) => i.value)).toEqual(["mes"]);
    expect(filtrarItens(itens, "sao joao").map((i) => i.value)).toEqual(["sj"]);
    expect(filtrarItens(itens, "iluminaçâo").map((i) => i.value)).toEqual(["led"]);
  });

  it("vários termos valem em qualquer ordem (todos precisam aparecer)", () => {
    expect(filtrarItens(itens, "proj todos").map((i) => i.value)).toEqual(["todos"]);
    expect(filtrarItens(itens, "todos led")).toEqual([]);
  });

  it("mantém a ordem e os mesmos objetos", () => {
    const r = filtrarItens(itens, "o");
    expect(r.map((i) => i.value)).toEqual(["todos", "sj", "led"]);
    expect(r[0]).toBe(itens[0]);
  });
});

describe("acharItem e mostraPlaceholder", () => {
  const itens = coletarItens(
    [h(Item, { key: "a", value: "all" }, "Todos"), h(Item, { key: "b", value: "7" }, "Sete")],
    TIPOS
  );

  it("acha pelo value comparado como texto", () => {
    expect(acharItem(itens, "all").texto).toBe("Todos");
    expect(acharItem(itens, 7).texto).toBe("Sete");
    expect(acharItem(itens, "x")).toBeNull();
    expect(acharItem(itens, undefined)).toBeNull();
    expect(acharItem(itens, null)).toBeNull();
  });

  it("placeholder só com value vazio ou indefinido (igual ao Radix)", () => {
    expect(mostraPlaceholder("")).toBe(true);
    expect(mostraPlaceholder(undefined)).toBe(true);
    expect(mostraPlaceholder(null)).toBe(false);
    expect(mostraPlaceholder("all")).toBe(false);
  });
});

describe("blocosPorGrupo", () => {
  it("agrupa itens consecutivos do mesmo grupo e preserva a ordem", () => {
    const itens = coletarItens(
      [
        h(Item, { key: "a", value: "a" }, "A"),
        h(Grupo, { key: "g" }, h(Rotulo, null, "G"), h(Item, { value: "b" }, "B")),
        h(Grupo, { key: "g" }, h(Item, { value: "c" }, "C"), h(Item, { value: "d" }, "D")),
        h(Item, { key: "e", value: "e" }, "E"),
      ],
      TIPOS
    );
    const blocos = blocosPorGrupo(itens);
    expect(blocos.map((b) => b.itens.map((i) => i.value))).toEqual([
      ["a"],
      ["b"],
      ["c", "d"],
      ["e"],
    ]);
    expect(blocos.map((b) => b.chave)).toEqual(["solto-0", "grupo-0", "grupo-1", "solto-1"]);
    expect(blocos[1].rotulo).toBe("G");
    expect(blocos[2].rotulo).toBeNull();
    expect(blocos[0].rotulo).toBeNull();
  });

  it("lista vazia devolve nenhum bloco", () => {
    expect(blocosPorGrupo([])).toEqual([]);
  });
});
