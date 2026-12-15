import { describe, it, expect, vi } from "vitest";
import { PAGINAS_LIDAS_LOTE, textoDoPdf } from "./habilitacao-lote-pdf";

/** pdf.js falso: cada página devolve um item de texto "pagina N". */
function pdfjsFalso(numPages, { falhaAoAbrir = false } = {}) {
  const lidas = [];
  const destroy = vi.fn();
  const pdfjs = {
    getDocument: () => ({
      promise: falhaAoAbrir
        ? Promise.reject(new Error("Invalid PDF structure"))
        : Promise.resolve({
            numPages,
            destroy,
            getPage: async (n) => {
              lidas.push(n);
              return {
                getTextContent: async () => ({
                  items: [{ str: `pagina ${n}`, transform: [1, 0, 0, 1, 0, 0], hasEOL: true }],
                }),
                cleanup: () => {},
              };
            },
          }),
    }),
  };
  return { pdfjs, lidas, destroy };
}

const pdf = (nome = "a.pdf", tipo = "application/pdf") =>
  new File(["%PDF-1.4"], nome, { type: tipo });

describe("textoDoPdf", () => {
  it(`lê só as ${PAGINAS_LIDAS_LOTE} primeiras páginas e junta o texto`, async () => {
    const f = pdfjsFalso(5);
    const texto = await textoDoPdf(pdf(), { pdfjs: f.pdfjs });
    expect(f.lidas).toEqual([1, 2]);
    expect(texto).toContain("pagina 1");
    expect(texto).toContain("pagina 2");
    expect(texto).not.toContain("pagina 3");
    expect(f.destroy).toHaveBeenCalledTimes(1);
  });

  it("PDF de uma página", async () => {
    const f = pdfjsFalso(1);
    expect(await textoDoPdf(pdf(), { pdfjs: f.pdfjs })).toContain("pagina 1");
    expect(f.lidas).toEqual([1]);
  });

  it("imagem não é lida", async () => {
    const f = pdfjsFalso(1);
    expect(await textoDoPdf(pdf("a.png", "image/png"), { pdfjs: f.pdfjs })).toBe("");
    expect(f.lidas).toEqual([]);
  });

  it("PDF com tipo vazio do navegador é lido pela extensão", async () => {
    const f = pdfjsFalso(1);
    expect(await textoDoPdf(pdf("a.PDF", ""), { pdfjs: f.pdfjs })).toContain("pagina 1");
  });

  it("PDF que não abre vira texto vazio (o lote continua)", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = pdfjsFalso(1, { falhaAoAbrir: true });
    expect(await textoDoPdf(pdf(), { pdfjs: f.pdfjs })).toBe("");
    expect(aviso).toHaveBeenCalled();
    aviso.mockRestore();
  });

  it("sem arquivo → texto vazio", async () => {
    expect(await textoDoPdf(null)).toBe("");
  });
});
