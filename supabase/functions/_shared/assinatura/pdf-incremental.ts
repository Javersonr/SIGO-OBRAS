/**
 * Assinatura PAdES por ATUALIZAÇÃO INCREMENTAL (spec 2026-12-15 §5): os bytes do PDF original não
 * mudam; ao fim dele entram o campo de assinatura (widget visível na página, com o carimbo), o
 * dicionário /Sig com o /Contents reservado, a página e o /AcroForm atualizados e uma nova seção de
 * referências (tabela clássica ou fluxo XRef — o mesmo tipo da última seção do arquivo) com /Prev.
 * Assim uma segunda assinatura não invalida a primeira.
 *
 * O pdf-lib (injetado) só LÊ a estrutura (raiz, páginas, AcroForm, maior número de objeto); a
 * escrita é feita aqui, à mão. Sem I/O.
 */

import { hexUtf16 } from "./aparencia.ts";

// deno-lint-ignore no-explicit-any
export type PdfLib = any;

export type Retangulo = [number, number, number, number];

export interface OpcoesAssinatura {
  /** Página (1 = primeira). */
  pagina: number;
  /** Retângulo do carimbo no espaço da página (pontos, origem embaixo à esquerda). */
  rect: Retangulo;
  /** Nome do campo (/T): só letras, números, "_" e "-". */
  nomeCampo: string;
  nomeAssinante: string;
  /** /M, ex.: "D:20261215143012-03'00'". */
  dataPdf: string;
  aparencia: { largura: number; altura: number; conteudo: string };
  /** Bytes reservados para o CMS no /Contents (padrão 16384). */
  reserva?: number;
}

export interface PdfPreparado {
  bytes: Uint8Array;
  byteRange: [number, number, number, number];
}

export type CodigoErroPdf =
  | "PDF_INVALIDO"
  | "PDF_CIFRADO"
  | "PAGINA_INEXISTENTE"
  | "PDF_CERTIFICADO"
  | "CMS_GRANDE";

export class ErroPdf extends Error {
  codigo: CodigoErroPdf;
  constructor(codigo: CodigoErroPdf, mensagem: string) {
    super(mensagem);
    this.name = "ErroPdf";
    this.codigo = codigo;
  }
}

export const RESERVA_PADRAO = 16384;

const latin1 = new TextDecoder("latin1");

function paraBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function juntar(partes: Uint8Array[]): Uint8Array {
  const total = partes.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let i = 0;
  for (const p of partes) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}

/** Abre com o pdf-lib só para ler. PDF com senha (cifrado) e PDF quebrado viram ErroPdf. */
// deno-lint-ignore no-explicit-any
export async function lerPdf(bytes: Uint8Array, pdfLib: PdfLib): Promise<any> {
  // deno-lint-ignore no-explicit-any
  let doc: any;
  try {
    doc = await pdfLib.PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    });
  } catch (e) {
    throw new ErroPdf(
      "PDF_INVALIDO",
      `Não consegui ler o PDF (${String((e as Error)?.message ?? e).slice(0, 120)})`
    );
  }
  let cifradoNoTrailer = false;
  try {
    cifradoNoTrailer = lerTrailer(bytes, ultimoStartxref(bytes)).cifrado;
  } catch {
    // sem startxref: prepararAssinatura recusa depois
  }
  if (doc.isEncrypted || cifradoNoTrailer) {
    throw new ErroPdf("PDF_CIFRADO", "O PDF está protegido por senha e não pode ser assinado");
  }
  return doc;
}

/** Último "startxref" do arquivo: deslocamento da última seção de referências. */
export function ultimoStartxref(bytes: Uint8Array): number {
  const cauda = latin1.decode(bytes.subarray(Math.max(0, bytes.length - 2048)));
  const m = [...cauda.matchAll(/startxref\s+(\d+)/g)].pop();
  if (!m) throw new ErroPdf("PDF_INVALIDO", "PDF sem startxref");
  return Number(m[1]);
}

/** A seção em `offset` é tabela clássica ("xref") ou fluxo XRef? E o /Size dela. */
export function secaoDeReferencias(
  bytes: Uint8Array,
  offset: number
): { classica: boolean; size: number | null } {
  if (!(offset >= 0 && offset < bytes.length)) return { classica: true, size: null };
  const texto = latin1.decode(bytes.subarray(offset));
  const classica = /^\s*xref/.test(texto);
  const depois = classica ? texto.slice(Math.max(0, texto.indexOf("trailer"))) : texto;
  const m = depois.match(/\/Size\s+(\d+)/);
  return { classica, size: m ? Number(m[1]) : null };
}

/**
 * Dicionário "<< … >>" que começa em `inicio` (ou no primeiro "<<" depois dele), com os
 * dicionários de dentro; strings "(…)" e "<hex>" não contam. null se não fechar.
 */
export function dicionarioEm(texto: string, inicio: number): string | null {
  const ini = texto.indexOf("<<", inicio);
  if (ini < 0) return null;
  let nivel = 0;
  for (let i = ini; i < texto.length; i++) {
    const c = texto[i];
    if (c === "(") {
      // string literal: parênteses equilibrados e escapes com "\"
      let prof = 1;
      for (i++; i < texto.length && prof > 0; i++) {
        if (texto[i] === "\\") i++;
        else if (texto[i] === "(") prof++;
        else if (texto[i] === ")") prof--;
      }
      i--;
    } else if (c === "<" && texto[i + 1] === "<") {
      nivel++;
      i++;
    } else if (c === ">" && texto[i + 1] === ">") {
      nivel--;
      i++;
      if (nivel === 0) return texto.slice(ini, i + 1);
    } else if (c === "<") {
      const fim = texto.indexOf(">", i);
      if (fim < 0) return null;
      i = fim;
    }
  }
  return null;
}

/** Dicionário do trailer (tabela clássica) ou do fluxo XRef da seção em `offset`. */
function dicionarioDaSecao(bytes: Uint8Array, offset: number): string | null {
  if (!(offset >= 0 && offset < bytes.length)) return null;
  // seções de atualização são pequenas; a tabela clássica do arquivo original pode ser grande
  let texto = latin1.decode(bytes.subarray(offset, Math.min(bytes.length, offset + 65536)));
  const classica = /^\s*xref/.test(texto);
  let onde = classica ? texto.indexOf("trailer") : 0;
  if (classica && onde < 0) {
    texto = latin1.decode(bytes.subarray(offset));
    onde = texto.indexOf("trailer");
    if (onde < 0) return null;
  }
  let dic = dicionarioEm(texto, onde);
  if (!dic && texto.length < bytes.length - offset) {
    dic = dicionarioEm(latin1.decode(bytes.subarray(offset)), onde);
  }
  return dic;
}

export interface TrailerLido {
  /** "n g R" do /Info e o "[<…> <…>]" do /ID, na primeira seção da cadeia que tiver. */
  info: string | null;
  id: string | null;
  /** Alguma seção da cadeia tem /Encrypt: PDF cifrado. */
  cifrado: boolean;
}

/**
 * Lê /Info, /ID e /Encrypt direto dos trailers, da seção em `offset` para trás (/Prev). O pdf-lib
 * 1.17 guarda o trailer do ÚLTIMO fluxo XRef na ordem do arquivo, que num PDF linearizado não é o
 * que vale: confiar nele perde o /Info e o /ID e pode não ver o /Encrypt.
 */
export function lerTrailer(bytes: Uint8Array, offset: number): TrailerLido {
  const r: TrailerLido = { info: null, id: null, cifrado: false };
  const vistos = new Set<number>();
  let atual: number | null = offset;
  for (let passo = 0; atual !== null && passo < 32 && !vistos.has(atual); passo++) {
    vistos.add(atual);
    const dic = dicionarioDaSecao(bytes, atual);
    if (!dic) break;
    if (/\/Encrypt[\s/<\d]/.test(dic)) r.cifrado = true;
    r.info ??= dic.match(/\/Info\s+(\d+\s+\d+\s+R)/)?.[1] ?? null;
    r.id ??=
      dic
        .match(/\/ID\s*(\[\s*<[0-9A-Fa-f\s]*>\s*<[0-9A-Fa-f\s]*>\s*\])/)?.[1]
        ?.replace(/\s+/g, " ") ?? null;
    const prev = dic.match(/\/Prev\s+(\d+)/);
    atual = prev ? Number(prev[1]) : null;
  }
  return r;
}

function textoDoNome(pdfLib: PdfLib, v: unknown): string {
  try {
    // deno-lint-ignore no-explicit-any
    const o = v as any;
    if (o instanceof pdfLib.PDFString || o instanceof pdfLib.PDFHexString) return o.decodeText();
  } catch {
    // nome ilegível: ignora
  }
  return "";
}

/** Nomes (/T) dos campos do formulário do PDF, inclusive filhos (Kids). */
// deno-lint-ignore no-explicit-any
export function nomesDosCampos(doc: any, pdfLib: PdfLib): string[] {
  const { PDFName, PDFArray, PDFDict } = pdfLib;
  const ctx = doc.context;
  const acro = ctx.lookup(doc.catalog.get(PDFName.of("AcroForm")));
  if (!(acro instanceof PDFDict)) return [];
  const nomes: string[] = [];
  const vistos = new Set<unknown>();
  const visitar = (v: unknown, prof: number) => {
    if (prof > 20) return;
    const arr = ctx.lookup(v);
    if (!(arr instanceof PDFArray)) return;
    for (const item of arr.asArray()) {
      const campo = ctx.lookup(item);
      if (!(campo instanceof PDFDict) || vistos.has(campo)) continue;
      vistos.add(campo);
      const t = textoDoNome(pdfLib, campo.get(PDFName.of("T")));
      if (t) nomes.push(t);
      visitar(campo.get(PDFName.of("Kids")), prof + 1);
    }
  };
  visitar(acro.get(PDFName.of("Fields")), 0);
  return nomes;
}

/** Documento certificado com DocMDP P=1 (nenhuma alteração permitida, nem nova assinatura)? */
// deno-lint-ignore no-explicit-any
function travadoPorDocMdp(doc: any, pdfLib: PdfLib): boolean {
  try {
    const { PDFName, PDFDict, PDFArray, PDFNumber } = pdfLib;
    const ctx = doc.context;
    const perms = ctx.lookup(doc.catalog.get(PDFName.of("Perms")));
    if (!(perms instanceof PDFDict)) return false;
    const sig = ctx.lookup(perms.get(PDFName.of("DocMDP")));
    if (!(sig instanceof PDFDict)) return false;
    const refs = ctx.lookup(sig.get(PDFName.of("Reference")));
    if (!(refs instanceof PDFArray)) return false;
    for (const r of refs.asArray()) {
      const sr = ctx.lookup(r);
      if (!(sr instanceof PDFDict)) continue;
      const tp = ctx.lookup(sr.get(PDFName.of("TransformParams")));
      if (!(tp instanceof PDFDict)) continue;
      const p = ctx.lookup(tp.get(PDFName.of("P")));
      if (p instanceof PDFNumber && p.asNumber() === 1) return true;
    }
  } catch {
    return false;
  }
  return false;
}

const num = (n: number) => String(Math.round(n * 100) / 100);
const campoSeguro = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 100) || "Assinatura";

/**
 * Acrescenta ao PDF o campo de assinatura com o /Contents em branco (zeros) e o /ByteRange já
 * preenchido. O CMS entra depois com `embutirAssinatura`.
 */
export async function prepararAssinatura(
  original: Uint8Array,
  op: OpcoesAssinatura,
  pdfLib: PdfLib,
  /** O mesmo PDF já aberto com `lerPdf` (evita ler duas vezes). */
  // deno-lint-ignore no-explicit-any
  docLido?: any
): Promise<PdfPreparado> {
  const { PDFName, PDFArray, PDFDict, PDFRef, PDFNumber } = pdfLib;
  const doc = docLido ?? (await lerPdf(original, pdfLib));
  if (travadoPorDocMdp(doc, pdfLib)) {
    throw new ErroPdf(
      "PDF_CERTIFICADO",
      "O PDF foi certificado de um jeito que não aceita novas assinaturas"
    );
  }
  const ctx = doc.context;
  const paginas = doc.getPages();
  if (!Number.isInteger(op.pagina) || op.pagina < 1 || op.pagina > paginas.length) {
    throw new ErroPdf("PAGINA_INEXISTENTE", `O PDF não tem a página ${op.pagina}`);
  }
  const pagina = paginas[op.pagina - 1];
  const reserva = op.reserva ?? RESERVA_PADRAO;

  const prev = ultimoStartxref(original);
  const secao = secaoDeReferencias(original, prev);
  const trailer = lerTrailer(original, prev);
  if (trailer.cifrado) {
    throw new ErroPdf("PDF_CIFRADO", "O PDF está protegido por senha e não pode ser assinado");
  }
  let proximo = Math.max(secao.size ?? 0, ctx.largestObjectNumber + 1);
  const novo = () => proximo++;

  const objetos: { n: number; g: number; corpo: string }[] = [];
  const escrever = (n: number, g: number, corpo: string) => objetos.push({ n, g, corpo });

  // fontes e aparência (carimbo)
  const f1 = novo();
  const f2 = novo();
  const ap = novo();
  const sig = novo();
  const widget = novo();
  escrever(
    f1,
    0,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
  );
  escrever(
    f2,
    0,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
  );
  const conteudo = op.aparencia.conteudo;
  escrever(
    ap,
    0,
    `<< /Type /XObject /Subtype /Form /BBox [0 0 ${num(op.aparencia.largura)} ${num(op.aparencia.altura)}] ` +
      `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Length ${conteudo.length} >>\nstream\n` +
      `${conteudo}\nendstream`
  );
  const MARCA_BR = "/ByteRange [";
  const ESPACO_BR = 40;
  escrever(
    sig,
    0,
    `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached ` +
      `${MARCA_BR}${" ".repeat(ESPACO_BR)}] /Contents <${"0".repeat(reserva * 2)}> ` +
      `/M (${op.dataPdf}) /Name ${hexUtf16(op.nomeAssinante)} >>`
  );
  const [x1, y1, x2, y2] = op.rect;
  escrever(
    widget,
    0,
    `<< /Type /Annot /Subtype /Widget /FT /Sig /T (${campoSeguro(op.nomeCampo)}) /V ${sig} 0 R /F 132 ` +
      `/Rect [${num(x1)} ${num(y1)} ${num(x2)} ${num(y2)}] /P ${pagina.ref.toString()} /AP << /N ${ap} 0 R >> >>`
  );
  const refWidget = PDFRef.of(widget, 0);

  // página: /Annots com o widget (atualiza o array indireto, se for o caso, ou a página)
  const annots = pagina.node.get(PDFName.of("Annots"));
  if (annots instanceof PDFRef) {
    const arr = ctx.lookup(annots);
    const novoArr = arr instanceof PDFArray ? arr.clone() : PDFArray.withContext(ctx);
    novoArr.push(refWidget);
    escrever(annots.objectNumber, annots.generationNumber, novoArr.toString());
  } else {
    const novaPagina = pagina.node.clone();
    const novoArr = annots instanceof PDFArray ? annots.clone() : PDFArray.withContext(ctx);
    novoArr.push(refWidget);
    novaPagina.set(PDFName.of("Annots"), novoArr);
    escrever(pagina.ref.objectNumber, pagina.ref.generationNumber, novaPagina.toString());
  }

  // AcroForm: /Fields com o campo novo e /SigFlags 3 (há assinaturas; só acrescentar)
  const refRaiz = ctx.trailerInfo.Root;
  const acroBruto = doc.catalog.get(PDFName.of("AcroForm"));
  const acroAtual = ctx.lookup(acroBruto);
  const novoAcro = acroAtual instanceof PDFDict ? acroAtual.clone() : PDFDict.withContext(ctx);
  const camposAtuais = ctx.lookup(novoAcro.get(PDFName.of("Fields")));
  const campos =
    camposAtuais instanceof PDFArray ? camposAtuais.clone() : PDFArray.withContext(ctx);
  campos.push(refWidget);
  novoAcro.set(PDFName.of("Fields"), campos);
  novoAcro.set(PDFName.of("SigFlags"), PDFNumber.of(3));
  if (acroBruto instanceof PDFRef) {
    escrever(acroBruto.objectNumber, acroBruto.generationNumber, novoAcro.toString());
  } else {
    const novaRaiz = doc.catalog.clone();
    novaRaiz.set(PDFName.of("AcroForm"), novoAcro);
    escrever(refRaiz.objectNumber, refRaiz.generationNumber, novaRaiz.toString());
  }

  // ---- monta a seção nova ------------------------------------------------------------------
  // o original pode não terminar em quebra de linha: a seção nova começa numa linha própria
  const precisaQuebra =
    original.length > 0 && ![0x0a, 0x0d].includes(original[original.length - 1]);
  let texto = precisaQuebra ? "\n" : "";
  const offsets = new Map<number, { off: number; g: number }>();
  for (const o of objetos) {
    offsets.set(o.n, { off: original.length + texto.length, g: o.g });
    texto += `${o.n} ${o.g} obj\n${o.corpo}\nendobj\n`;
  }

  // /Info e /ID lidos do próprio trailer (o do pdf-lib pode ser o de outra seção); o dele fica de reserva
  const infoTexto = trailer.info ?? ctx.trailerInfo.Info?.toString() ?? null;
  const idTexto = trailer.id ?? ctx.trailerInfo.ID?.toString() ?? null;
  const info = infoTexto ? ` /Info ${infoTexto}` : "";
  const id = idTexto ? ` /ID ${idTexto}` : "";
  const raiz = ` /Root ${refRaiz.toString()}`;

  if (secao.classica) {
    const inicioXref = original.length + texto.length;
    const nums = [...offsets.keys()].sort((a, b) => a - b);
    let tabela = "xref\n";
    for (let i = 0; i < nums.length; ) {
      let j = i;
      while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
      tabela += `${nums[i]} ${j - i + 1}\n`;
      for (let k = i; k <= j; k++) {
        const e = offsets.get(nums[k])!;
        tabela += `${String(e.off).padStart(10, "0")} ${String(e.g).padStart(5, "0")} n\r\n`;
      }
      i = j + 1;
    }
    texto +=
      tabela +
      `trailer\n<< /Size ${proximo}${raiz}${info}${id} /Prev ${prev} >>\nstartxref\n${inicioXref}\n%%EOF\n`;
  } else {
    const xrefNum = novo();
    const inicioXref = original.length + texto.length;
    offsets.set(xrefNum, { off: inicioXref, g: 0 });
    const nums = [...offsets.keys()].sort((a, b) => a - b);
    const indice: number[] = [];
    let dados = "";
    for (let i = 0; i < nums.length; ) {
      let j = i;
      while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
      indice.push(nums[i], j - i + 1);
      for (let k = i; k <= j; k++) {
        const e = offsets.get(nums[k])!;
        dados +=
          String.fromCharCode(1) +
          String.fromCharCode(
            (e.off >>> 24) & 0xff,
            (e.off >>> 16) & 0xff,
            (e.off >>> 8) & 0xff,
            e.off & 0xff
          ) +
          String.fromCharCode((e.g >>> 8) & 0xff, e.g & 0xff);
      }
      i = j + 1;
    }
    texto +=
      `${xrefNum} 0 obj\n<< /Type /XRef /Size ${proximo} /W [1 4 2] /Index [${indice.join(" ")}]` +
      `${raiz}${info}${id} /Prev ${prev} /Length ${dados.length} >>\nstream\n${dados}\nendstream\nendobj\n` +
      `startxref\n${inicioXref}\n%%EOF\n`;
  }

  // ---- /ByteRange: tudo menos o valor do /Contents (de "<" a ">") ---------------------------
  const inicioBr = texto.indexOf(MARCA_BR);
  const inicioContents = texto.indexOf("/Contents <", inicioBr) + "/Contents ".length;
  const fimContents = inicioContents + reserva * 2 + 2;
  const total = original.length + texto.length;
  const absInicio = original.length + inicioContents;
  const absFim = original.length + fimContents;
  const byteRange: [number, number, number, number] = [0, absInicio, absFim, total - absFim];
  const brTexto = byteRange.join(" ").padEnd(ESPACO_BR, " ");
  if (brTexto.length > ESPACO_BR) throw new ErroPdf("PDF_INVALIDO", "PDF grande demais");
  const posBr = inicioBr + MARCA_BR.length;
  texto = texto.slice(0, posBr) + brTexto + texto.slice(posBr + ESPACO_BR);

  return { bytes: juntar([original, paraBytes(texto)]), byteRange };
}

/** Os dois trechos cobertos pelo /ByteRange (é sobre eles que se calcula o hash). */
export function trechosAssinados(p: PdfPreparado): Uint8Array {
  const [a, b, c, d] = p.byteRange;
  return juntar([p.bytes.subarray(a, a + b), p.bytes.subarray(c, c + d)]);
}

/** Grava o CMS (DER) no /Contents reservado. */
export function embutirAssinatura(p: PdfPreparado, cms: Uint8Array): Uint8Array {
  const [, inicio, fim] = p.byteRange;
  const capacidade = (fim - inicio - 2) / 2;
  if (cms.length > capacidade) {
    throw new ErroPdf("CMS_GRANDE", `A assinatura (${cms.length} bytes) não cabe na reserva`);
  }
  let hex = "";
  for (const b of cms) hex += b.toString(16).padStart(2, "0");
  hex = hex.toUpperCase().padEnd(capacidade * 2, "0");
  const out = p.bytes.slice();
  out.set(paraBytes(hex), inicio + 1);
  return out;
}
