import { describe, expect, it } from "vitest";
import { itensDaPagina, localizarNoPdf } from "./assinatura-digital-pdf";

const item = (str, x, y, width, altura = 10) => ({
  str,
  transform: [altura, 0, 0, altura, x, y],
  width,
  height: altura,
});

/** pdf.js de mentira: cada página com view e itens. */
function pdfjsFalso(paginas) {
  let destruido = false;
  const pdfjs = {
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: paginas.length,
        getPage: async (n) => ({
          view: [0, 0, 595.28, 841.89],
          getTextContent: async () => ({ items: paginas[n - 1] }),
          cleanup() {},
        }),
        destroy() {
          destruido = true;
        },
      }),
    }),
  };
  return { pdfjs, destruido: () => destruido };
}

describe("itensDaPagina", () => {
  it("posição pela matriz; altura pela altura do item ou pela matriz", () => {
    expect(
      itensDaPagina({
        items: [
          item("NOME", 100, 400, 50, 9),
          { str: "  " },
          { type: "beginMarkedContent" },
          { str: "SEM ALTURA", transform: [0, 0, 0, 8, 10, 20], width: 40 },
        ],
      })
    ).toEqual([
      { texto: "NOME", x: 100, y: 400, largura: 50, altura: 9 },
      { texto: "SEM ALTURA", x: 10, y: 20, largura: 40, altura: 8 },
    ]);
  });
});

describe("localizarNoPdf", () => {
  it("acha o bloco na página 2 e fecha o documento", async () => {
    const f = pdfjsFalso([
      [item("Texto da primeira página", 70, 700, 200)],
      [item("FULANA DE TAL TESTE", 245, 442, 105), item("CPF: 123.456.789-09", 252, 414, 92)],
    ]);
    const r = await localizarNoPdf(
      new Uint8Array([1]),
      [{ id: "c1", titular_nome: "Fulana de Tal Teste", titular_cpf: "12345678909" }],
      { pdfjs: f.pdfjs }
    );
    expect(r.paginas).toBe(2);
    expect(r.achados.c1).toMatchObject({ pagina: 2, por: "nome" });
    expect(f.destruido()).toBe(true);
  });
});
