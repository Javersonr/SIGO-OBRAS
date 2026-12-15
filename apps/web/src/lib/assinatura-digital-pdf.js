/**
 * Assinatura digital: lê o texto do PDF com posição (pdf.js) e acha o bloco de cada assinante
 * (regra pura em lib/assinatura-digital.js). Roda no navegador, antes de pedir a assinatura.
 */
import { carregarPdfjs } from "@/lib/pdfjs";
import { localizarAssinaturas } from "@/lib/assinatura-digital";

/** SHA-256 (hex) dos bytes: o servidor só assina o mesmo arquivo que a janela leu. */
export async function sha256Hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Documentos de habilitação têm poucas páginas; o bloco fica no fim. Lê no máximo as últimas 40. */
export const MAX_PAGINAS_LIDAS = 40;

/** Itens do pdf.js → { texto, x, y, largura, altura } no espaço da página. */
export function itensDaPagina(conteudo) {
  const out = [];
  for (const it of conteudo?.items || []) {
    if (typeof it?.str !== "string" || !it.str.trim()) continue;
    const t = it.transform || [1, 0, 0, 1, 0, 0];
    // só texto na horizontal: o bloco de assinatura é assim; texto girado não forma linha
    if (
      Math.abs(t[1] || 0) > 0.01 * Math.abs(t[0] || 1) ||
      Math.abs(t[2] || 0) > 0.01 * Math.abs(t[3] || 1)
    ) {
      continue;
    }
    const altura = Math.abs(it.height || Math.hypot(t[2] || 0, t[3] || 0)) || 10;
    out.push({
      texto: it.str,
      x: t[4] || 0,
      y: t[5] || 0,
      largura: Math.abs(it.width || 0),
      altura,
    });
  }
  return out;
}

/**
 * Baixa o PDF (bytes) e devolve { paginas, achados } — achados por id de certificado
 * ({ pagina, rect, por } ou null). `pdfjs` só no teste.
 */
export async function localizarNoPdf(bytes, certificados, opcoes = {}) {
  const pdfjs = opcoes.pdfjs || (await carregarPdfjs());
  // cópia: o pdf.js entrega o buffer ao worker e o original fica vazio
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  try {
    const paginas = [];
    const primeira = Math.max(1, doc.numPages - MAX_PAGINAS_LIDAS + 1);
    for (let n = primeira; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const [x0, y0, x1, y1] = page.view || [0, 0, 595.28, 841.89];
      paginas.push({
        numero: n,
        x0,
        y0,
        largura: x1 - x0,
        altura: y1 - y0,
        itens: itensDaPagina(await page.getTextContent()),
      });
      page.cleanup?.();
    }
    return { paginas: doc.numPages, achados: localizarAssinaturas(paginas, certificados) };
  } finally {
    doc.destroy?.();
  }
}
