/**
 * Envio de vários documentos de uma vez: o texto das primeiras páginas de cada PDF, lido no navegador
 * com o pdf.js que o site já usa (leitura do edital), para sugerir o tipo e as datas
 * (lib/habilitacao-lote.js). Falha ao abrir vira texto vazio: o lote segue só com o nome do arquivo.
 */
import { carregarPdfjs } from "@/lib/pdfjs";
import { textoDaPaginaPdf } from "@/lib/edital-ia";

/** As certidões trazem tipo, emissão e validade na primeira página; a segunda cobre o SICAF. */
export const PAGINAS_LIDAS_LOTE = 2;

const ehPdf = (file) =>
  file?.type === "application/pdf" || (!file?.type && /\.pdf$/i.test(String(file?.name ?? "")));

/** Texto das primeiras páginas do PDF ("" para imagem, arquivo ausente ou PDF que não abre). `pdfjs` só no teste. */
export async function textoDoPdf(file, opcoes = {}) {
  if (!file || !ehPdf(file)) return "";
  try {
    const pdfjs = opcoes.pdfjs || (await carregarPdfjs());
    const dados = new Uint8Array(await file.arrayBuffer());
    const doc = await pdfjs.getDocument({ data: dados, isEvalSupported: false }).promise;
    try {
      const partes = [];
      for (let n = 1; n <= Math.min(doc.numPages, PAGINAS_LIDAS_LOTE); n++) {
        const page = await doc.getPage(n);
        partes.push(textoDaPaginaPdf(await page.getTextContent()));
        page.cleanup?.();
      }
      return partes.join("\n");
    } finally {
      doc.destroy?.();
    }
  } catch (e) {
    console.warn("[Habilitação] leitura do PDF no envio em lote:", e?.message || e);
    return "";
  }
}
