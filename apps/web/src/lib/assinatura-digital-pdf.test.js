import { describe, expect, it } from "vitest";
import { itensDaPagina, localizarNoPdf, sha256Hex } from "./assinatura-digital-pdf";

const item = (str, x, y, width, altura = 10) => ({
  str,
  transform: [altura, 0, 0, altura, x, y],
  width,
  height: altura,
});

/** pdf.js de mentira: cada página com view e itens. */
function pdfjsFalso(paginas) {
  let destruido = false;
  let dados = null;
  const pdfjs = {
    getDocument: (o) => ({
      _: (dados = o.data),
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
  return { pdfjs, destruido: () => destruido, dados: () => dados };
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

describe("itensDaPagina: texto girado", () => {
  it("ignora texto que não está na horizontal", () => {
    expect(
      itensDaPagina({
        items: [
          { str: "GIRADO", transform: [0, 10, -10, 0, 100, 100], width: 40, height: 10 },
          item("RETO", 10, 10, 20),
        ],
      }).map((i) => i.texto)
    ).toEqual(["RETO"]);
  });
});

describe("sha256Hex", () => {
  it("vetor conhecido", async () => {
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });
});

describe("localizarNoPdf", () => {
  it("acha o bloco na página 2 e fecha o documento", async () => {
    const f = pdfjsFalso([
      [item("Texto da primeira página", 70, 700, 200)],
      [item("FULANA DE TAL TESTE", 245, 442, 105), item("CPF: 123.456.789-09", 252, 414, 92)],
    ]);
    const bytes = new Uint8Array([1]);
    const r = await localizarNoPdf(
      bytes,
      [{ id: "c1", titular_nome: "Fulana de Tal Teste", titular_cpf: "12345678909" }],
      { pdfjs: f.pdfjs }
    );
    expect(r.paginas).toBe(2);
    expect(r.achados.c1).toMatchObject({ pagina: 2, por: "nome" });
    expect(f.destruido()).toBe(true);
    expect(f.dados()).not.toBe(bytes);
  });
});
