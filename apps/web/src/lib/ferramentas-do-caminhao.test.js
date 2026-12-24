import { describe, expect, it } from "vitest";
import { listaDoCaminhao } from "./ferramentas-do-caminhao";

const FERRAMENTAS = [
  { id: "f1", descricao: "Alicate universal", tipo: "Ferramenta" },
  { id: "f2", descricao: "Luva isolante", tipo: "EPI" },
];
const nomes = (campos) => listaDoCaminhao(campos, FERRAMENTAS).map((i) => i.descricao);

describe("listaDoCaminhao", () => {
  it("mostra o nome do cadastro, uma linha por ferramenta", () => {
    const campos = [
      { nome_campo: "ALICATE", ferramenta_ids: ["f1"] },
      { nome_campo: "LUVA", ferramenta_ids: '["f2","f1"]' },
    ];
    expect(listaDoCaminhao(campos, FERRAMENTAS)).toEqual([
      { ferramenta_id: "f1", descricao: "Alicate universal", tipo: "Ferramenta", quantidade: 1 },
      { ferramenta_id: "f2", descricao: "Luva isolante", tipo: "EPI", quantidade: 1 },
    ]);
  });

  it("a ferramenta que saiu do cadastro aparece pelo nome da lista, para procurar outra no estoque", () => {
    const [item] = listaDoCaminhao(
      [{ nome_campo: "Trena de 5 m", ferramenta_ids: ["sumiu"] }],
      FERRAMENTAS
    );
    expect(item).toMatchObject({ ferramenta_id: null, descricao: "Trena de 5 m" });
  });

  it("nunca mostra código no lugar do nome", () => {
    expect(nomes([{ nome_campo: "", ferramenta_ids: ["sumiu"] }])).toEqual(["Ferramenta sem nome"]);
  });
});
