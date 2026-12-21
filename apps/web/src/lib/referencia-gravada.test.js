import { describe, it, expect } from "vitest";
import { comContaGravada, nomeParaGravar, rotuloGravado } from "./referencia-gravada";

const contas = [
  { id: "c1", nome: "Conta A" },
  { id: "c2", nome: "Conta B" },
];

describe("nomeParaGravar", () => {
  it("usa o nome do cadastro, mesmo que o gravado seja outro", () => {
    const item = { conta_id: "c1", conta_nome: "Nome antigo" };
    expect(nomeParaGravar(contas, "c1", item, "conta")).toBe("Conta A");
  });

  it("referência fora do cadastro e não trocada mantém o nome gravado", () => {
    const item = { categoria_id: "velha", categoria_nome: "Categoria velha" };
    expect(nomeParaGravar([], "velha", item, "categoria")).toBe("Categoria velha");
  });

  it("não usa o nome antigo para outra referência", () => {
    const item = { categoria_id: "velha", categoria_nome: "Categoria velha" };
    expect(nomeParaGravar([], "outra", item, "categoria")).toBeNull();
  });

  it("campo limpo grava null (não ressuscita o nome antigo)", () => {
    const item = { projeto_id: "p1", projeto_nome: "Obra" };
    expect(nomeParaGravar([], "", item, "projeto")).toBeNull();
    expect(nomeParaGravar([], null, item, "projeto")).toBeNull();
  });

  it("lançamento novo ou lista ausente → null", () => {
    expect(nomeParaGravar(undefined, "c1", null, "conta")).toBeNull();
  });
});

describe("comContaGravada", () => {
  it("acrescenta a conta que saiu do cadastro", () => {
    const lista = comContaGravada(contas, { conta_id: "velha", conta_nome: "Banco X" });
    expect(lista).toHaveLength(3);
    expect(lista[2]).toEqual({ id: "velha", nome: "Banco X (fora do cadastro)" });
    expect(contas).toHaveLength(2);
  });

  it("conta do cadastro, lançamento sem conta ou novo → lista igual", () => {
    expect(comContaGravada(contas, { conta_id: "c2" })).toBe(contas);
    expect(comContaGravada(contas, { conta_id: null })).toBe(contas);
    expect(comContaGravada(contas, null)).toBe(contas);
  });

  it("sem nome gravado ainda mostra algo; lista ausente não quebra", () => {
    expect(comContaGravada(contas, { conta_id: "velha" })[2].nome).toBe("Conta (fora do cadastro)");
    // lista vazia (carregando) não acusa "fora do cadastro"
    expect(comContaGravada(undefined, { conta_id: "velha", conta_nome: "Banco X" })).toEqual([
      { id: "velha", nome: "Banco X" },
    ]);
  });
});

describe("rotuloGravado", () => {
  const centros = [{ id: "cc1", nome: "Obras" }];

  it("centro de custo só com o nome (importação) aparece no campo, com o aviso", () => {
    const item = { centro_custo_id: null, centro_custo_nome: "Obra" };
    expect(rotuloGravado(item, { centro_custo_id: "" }, "centro_custo", centros)).toBe(
      "Obra (sem vínculo com o cadastro)"
    );
  });

  it("id que saiu do cadastro avisa; lista ainda carregando mostra só o nome", () => {
    const item = { categoria_id: "velha", categoria_nome: "Categoria velha" };
    const form = { categoria_id: "velha" };
    expect(rotuloGravado(item, form, "categoria", centros)).toBe(
      "Categoria velha (fora do cadastro)"
    );
    expect(rotuloGravado(item, form, "categoria", [])).toBe("Categoria velha");
  });

  it("aceita o texto legado `centro_custo`", () => {
    expect(rotuloGravado({ centro_custo: "Legado" }, {}, "centro_custo")).toBe("Legado");
  });

  it("nome trocado no formulário sem id (fornecedor lido do documento) é o que aparece", () => {
    const item = { fornecedor_id: null, fornecedor_nome: "Antigo" };
    const form = { fornecedor_id: "", fornecedor_nome: "Lido" };
    expect(rotuloGravado(item, form, "fornecedor", [])).toBe("Lido");
  });

  it("some quando o campo é trocado ou o lançamento é novo", () => {
    const item = { categoria_id: "velha", categoria_nome: "Categoria velha" };
    expect(rotuloGravado(item, { categoria_id: "nova" }, "categoria")).toBeNull();
    expect(rotuloGravado(item, { categoria_id: null }, "categoria")).toBeNull();
    expect(rotuloGravado(null, { categoria_id: "" }, "categoria")).toBeNull();
  });
});

describe("o que a tela mostra é o que o salvar mantém", () => {
  for (const campo of ["categoria", "projeto"]) {
    for (const id of [null, "velha"]) {
      it(`${campo} ${id ? "fora do cadastro" : "só com o nome"}`, () => {
        const item = { [`${campo}_id`]: id, [`${campo}_nome`]: "Gravado" };
        const form = { [`${campo}_id`]: id || "" };
        expect(rotuloGravado(item, form, campo, [])).toBe("Gravado");
        expect(nomeParaGravar([], form[`${campo}_id`], item, campo)).toBe("Gravado");
      });
    }
  }
});
