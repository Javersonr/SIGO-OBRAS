/**
 * Assina um PDF com um ou mais certificados, um depois do outro (spec 2026-12-15 §5): cada
 * assinatura é uma atualização incremental sobre a anterior. O campo que já existe no PDF (o mesmo
 * certificado já assinou este arquivo pelo SIGO) é pulado. O carimbo fica dentro da área visível
 * da página (CropBox) e não cai em cima de outra assinatura que a página já tenha: se cruzar, vai
 * para o lado, para cima ou para baixo. Sem I/O: forge e pdf-lib injetados; o
 * SHA-256 é o do WebCrypto (Deno e Node).
 */
import {
  ALTURA_CARIMBO,
  conteudoDoCarimbo,
  dataCarimbo,
  dataPdf,
  LARGURA_CARIMBO,
} from "./aparencia.ts";
import type { CertificadoAberto, Forge } from "./certificado.ts";
import { montarCms } from "./cms.ts";
import {
  embutirAssinatura,
  ErroPdf,
  lerPdf,
  nomesDosCampos,
  prepararAssinatura,
  trechosAssinados,
  type PdfLib,
  type Retangulo,
} from "./pdf-incremental.ts";

export interface Assinante {
  /** Nome do campo (/T); o SIGO usa "SIGO_<id do certificado>". */
  nomeCampo: string;
  /** Página (1 = primeira); null = a última. */
  pagina: number | null;
  /** Retângulo do carimbo; null = canto inferior direito da página. */
  rect: Retangulo | null;
  certificado: CertificadoAberto;
}

export interface Caixa {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MARGEM = 36;
const ACIMA_DO_RODAPE = 42;
const FOLGA = 4;

/** Canto inferior direito, acima do rodapé. */
export function retanguloPadrao(mb: Caixa): Retangulo {
  const x2 = mb.x + mb.width - MARGEM;
  const y1 = mb.y + ACIMA_DO_RODAPE;
  return ajustarRetangulo([x2 - LARGURA_CARIMBO, y1, x2, y1 + ALTURA_CARIMBO], mb);
}

/** Mantém o carimbo inteiro dentro da página (encolhe se a página for menor que ele). */
export function ajustarRetangulo(r: Retangulo, mb: Caixa): Retangulo {
  const fin = (n: number, padrao: number) => (Number.isFinite(n) ? n : padrao);
  let [x1, y1, x2, y2] = [fin(r[0], mb.x), fin(r[1], mb.y), fin(r[2], mb.x), fin(r[3], mb.y)];
  if (x2 < x1) [x1, x2] = [x2, x1];
  if (y2 < y1) [y1, y2] = [y2, y1];
  const maxL = Math.max(10, mb.width - 2 * FOLGA);
  const maxA = Math.max(10, mb.height - 2 * FOLGA);
  const largura = Math.min(Math.max(x2 - x1, 10), maxL);
  const altura = Math.min(Math.max(y2 - y1, 10), maxA);
  x1 = Math.min(Math.max(x1, mb.x + FOLGA), mb.x + mb.width - FOLGA - largura);
  y1 = Math.min(Math.max(y1, mb.y + FOLGA), mb.y + mb.height - FOLGA - altura);
  return [x1, y1, x1 + largura, y1 + altura];
}

const cruza = (a: Retangulo, b: Retangulo) =>
  a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Retângulos das assinaturas (campos /Sig visíveis) que a página já tem. */
// deno-lint-ignore no-explicit-any
export function retangulosDeAssinatura(pagina: any, ctx: any, pdfLib: PdfLib): Retangulo[] {
  const { PDFName, PDFArray, PDFDict, PDFNumber } = pdfLib;
  const annots = ctx.lookup(pagina.node.get(PDFName.of("Annots")));
  if (!(annots instanceof PDFArray)) return [];
  const out: Retangulo[] = [];
  for (let i = 0; i < annots.size(); i++) {
    const a = ctx.lookup(annots.get(i));
    if (!(a instanceof PDFDict)) continue;
    let ft = a.get(PDFName.of("FT"));
    if (!ft) {
      const pai = ctx.lookup(a.get(PDFName.of("Parent")));
      if (pai instanceof PDFDict) ft = pai.get(PDFName.of("FT"));
    }
    if (ft !== PDFName.of("Sig")) continue;
    const r = ctx.lookup(a.get(PDFName.of("Rect")));
    if (!(r instanceof PDFArray) || r.size() !== 4) continue;
    const n = [0, 1, 2, 3].map((k) => {
      const v = ctx.lookup(r.get(k));
      return v instanceof PDFNumber ? v.asNumber() : NaN;
    });
    if (n.some((x) => !Number.isFinite(x))) continue;
    const ret: Retangulo = [
      Math.min(n[0], n[2]),
      Math.min(n[1], n[3]),
      Math.max(n[0], n[2]),
      Math.max(n[1], n[3]),
    ];
    if (ret[2] - ret[0] > 1 && ret[3] - ret[1] > 1) out.push(ret); // assinatura invisível não ocupa
  }
  return out;
}

/**
 * `r` sem cruzar nenhum dos `ocupados`: tenta à direita, à esquerda, acima e abaixo de quem
 * atrapalha, sempre dentro da caixa. Sem lugar livre, fica onde estava.
 */
export function posicaoLivre(r: Retangulo, ocupados: Retangulo[], caixa: Caixa): Retangulo {
  if (!ocupados.some((o) => cruza(r, o))) return r;
  const w = r[2] - r[0];
  const h = r[3] - r[1];
  const e = 0.01;
  const dentro = (a: Retangulo) =>
    a[0] >= caixa.x + FOLGA - e &&
    a[2] <= caixa.x + caixa.width - FOLGA + e &&
    a[1] >= caixa.y + FOLGA - e &&
    a[3] <= caixa.y + caixa.height - FOLGA + e;
  const mover: ((a: Retangulo, o: Retangulo) => Retangulo)[] = [
    (a, o) => [o[2] + FOLGA, a[1], o[2] + FOLGA + w, a[3]],
    (a, o) => [o[0] - FOLGA - w, a[1], o[0] - FOLGA, a[3]],
    (a, o) => [a[0], o[3] + FOLGA, a[2], o[3] + FOLGA + h],
    (a, o) => [a[0], o[1] - FOLGA - h, a[2], o[1] - FOLGA],
  ];
  for (const m of mover) {
    let a = r;
    for (let passo = 0; passo < 12; passo++) {
      const o = ocupados.find((x) => cruza(a, x));
      if (!o) return a;
      a = m(a, o);
      if (!dentro(a)) break;
    }
  }
  return r;
}

export async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

export async function assinarPdf(
  pdf: Uint8Array,
  assinantes: Assinante[],
  libs: { forge: Forge; pdfLib: PdfLib },
  agora: Date = new Date()
): Promise<{ bytes: Uint8Array; assinados: string[]; pulados: string[] }> {
  let atual = pdf;
  const assinados: string[] = [];
  const pulados: string[] = [];
  for (const a of assinantes) {
    const doc = await lerPdf(atual, libs.pdfLib);
    if (nomesDosCampos(doc, libs.pdfLib).includes(a.nomeCampo)) {
      pulados.push(a.nomeCampo);
      continue;
    }
    const paginas = doc.getPages();
    const numero = a.pagina ?? paginas.length;
    const pagina = paginas[numero - 1];
    if (!pagina || !Number.isInteger(numero)) {
      throw new ErroPdf("PAGINA_INEXISTENTE", `O PDF não tem a página ${numero}`);
    }
    // área visível (CropBox; sem ela, a MediaBox), a mesma que o pdf.js usa no navegador
    const caixa: Caixa = pagina.getCropBox();
    const rect = posicaoLivre(
      a.rect ? ajustarRetangulo(a.rect, caixa) : retanguloPadrao(caixa),
      retangulosDeAssinatura(pagina, doc.context, libs.pdfLib),
      caixa
    );
    const largura = rect[2] - rect[0];
    const altura = rect[3] - rect[1];
    const t = a.certificado.titular;
    const preparado = await prepararAssinatura(
      atual,
      {
        pagina: numero,
        rect,
        nomeCampo: a.nomeCampo,
        nomeAssinante: t.nome,
        dataPdf: dataPdf(agora),
        aparencia: {
          largura,
          altura,
          conteudo: conteudoDoCarimbo({
            nome: t.nome,
            quando: dataCarimbo(agora),
            largura,
            altura,
          }),
        },
      },
      libs.pdfLib,
      doc
    );
    const hash = await sha256(trechosAssinados(preparado));
    const cms = montarCms({
      forge: libs.forge,
      hash,
      certificadoDer: a.certificado.certificadoDer,
      cadeiaDer: a.certificado.cadeiaDer,
      chavePrivada: a.certificado.chavePrivada,
    });
    atual = embutirAssinatura(preparado, cms);
    assinados.push(a.nomeCampo);
  }
  return { bytes: atual, assinados, pulados };
}
