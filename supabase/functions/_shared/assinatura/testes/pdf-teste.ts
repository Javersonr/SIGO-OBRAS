/**
 * Apoio dos testes da assinatura: PDFs sintéticos (pdf-lib) e conferências independentes do
 * pdf-lib (que acha os objetos varrendo o arquivo e não pela tabela de referências).
 */
import * as pdfLib from "pdf-lib";
import { createHash } from "node:crypto";
import { forge } from "./certificados-teste.ts";

export { pdfLib };

const latin1 = new TextDecoder("latin1");

/** PDF A4 com `paginas` páginas; `fluxo` = tabela de referências em fluxo XRef (objetos comprimidos). */
export async function pdfDeTeste(
  o: {
    paginas?: number;
    fluxo?: boolean;
    comCampo?: boolean;
    textos?: string[];
    comId?: boolean;
  } = {}
): Promise<Uint8Array> {
  const doc = await pdfLib.PDFDocument.create();
  const n = o.paginas ?? 2;
  for (let i = 0; i < n; i++) {
    const p = doc.addPage([595.28, 841.89]);
    p.drawText(o.textos?.[i] ?? `Pagina ${i + 1}`, { x: 50, y: 780, size: 12 });
  }
  if (o.comCampo) {
    const campo = doc.getForm().createTextField("observacao");
    campo.addToPage(doc.getPage(0), { x: 50, y: 600, width: 200, height: 20 });
  }
  if (o.comId) {
    // o pdf-lib não grava /ID sozinho; PDFs de outros programas quase sempre têm
    const id = pdfLib.PDFHexString.of("0A1B2C3D4E5F60718293A4B5C6D7E8F9");
    doc.context.trailerInfo.ID = doc.context.obj([id, id]);
  }
  return await doc.save({ useObjectStreams: o.fluxo === true });
}

/**
 * Confere a ÚLTIMA seção de referências pelo caminho que um leitor estrito usa: startxref →
 * seção (tabela ou fluxo) → cada entrada aponta para "N G obj". Devolve os números e o /Prev.
 */
export function conferirUltimaSecao(bytes: Uint8Array): { numeros: number[]; prev: number } {
  const cauda = latin1.decode(bytes.subarray(bytes.length - 64));
  const sx = Number([...cauda.matchAll(/startxref\s+(\d+)/g)].pop()![1]);
  const texto = latin1.decode(bytes.subarray(sx));
  const entradas: { n: number; off: number; g: number }[] = [];
  let prev: number;
  if (texto.startsWith("xref")) {
    const linhas = texto.split(/\r?\n/);
    let i = 1;
    while (!linhas[i].startsWith("trailer")) {
      const [ini, qtd] = linhas[i].trim().split(/\s+/).map(Number);
      for (let k = 0; k < qtd; k++) {
        const m = linhas[i + 1 + k].match(/^(\d{10}) (\d{5}) n\s*$/);
        if (!m) throw new Error(`entrada inválida: ${JSON.stringify(linhas[i + 1 + k])}`);
        entradas.push({ n: ini + k, off: Number(m[1]), g: Number(m[2]) });
      }
      i += 1 + qtd;
    }
    prev = Number(texto.match(/\/Prev (\d+)/)![1]);
  } else {
    const cab = texto.match(/^(\d+) 0 obj\n<<([\s\S]*?)>>\nstream\n/)!;
    const dic = cab[2];
    const w = dic
      .match(/\/W \[(\d+) (\d+) (\d+)\]/)!
      .slice(1)
      .map(Number);
    const indice = dic
      .match(/\/Index \[([\d ]+)\]/)![1]
      .split(" ")
      .map(Number);
    const comprimento = Number(dic.match(/\/Length (\d+)/)![1]);
    const dados = bytes.subarray(sx + cab[0].length, sx + cab[0].length + comprimento);
    let p = 0;
    const ler = (largura: number) => {
      let v = 0;
      for (let k = 0; k < largura; k++) v = v * 256 + dados[p++];
      return v;
    };
    for (let j = 0; j < indice.length; j += 2) {
      for (let k = 0; k < indice[j + 1]; k++) {
        const tipo = ler(w[0]);
        const off = ler(w[1]);
        const g = ler(w[2]);
        if (tipo !== 1) throw new Error("entrada que não é objeto comum");
        entradas.push({ n: indice[j] + k, off, g });
      }
    }
    prev = Number(dic.match(/\/Prev (\d+)/)![1]);
  }
  for (const e of entradas) {
    const inicio = latin1.decode(bytes.subarray(e.off, e.off + 24));
    if (!inicio.startsWith(`${e.n} ${e.g} obj`)) {
      throw new Error(`objeto ${e.n} não está em ${e.off}: ${JSON.stringify(inicio)}`);
    }
  }
  return { numeros: entradas.map((e) => e.n), prev };
}

/** Campo de assinatura pelo nome: /ByteRange, bytes do /Contents e o dicionário /Sig. */
export async function campoAssinado(bytes: Uint8Array, nome: string) {
  const doc = await pdfLib.PDFDocument.load(bytes, { updateMetadata: false });
  const { PDFName, PDFArray, PDFDict } = pdfLib;
  const ctx = doc.context;
  const acro = ctx.lookup(doc.catalog.get(PDFName.of("AcroForm"))) as pdfLib.PDFDict;
  const campos = ctx.lookup(acro.get(PDFName.of("Fields"))) as pdfLib.PDFArray;
  for (const r of campos.asArray()) {
    const w = ctx.lookup(r) as pdfLib.PDFDict;
    const t = w.get(PDFName.of("T")) as pdfLib.PDFString | undefined;
    if (!t || t.decodeText() !== nome) continue;
    const sig = ctx.lookup(w.get(PDFName.of("V"))) as pdfLib.PDFDict;
    const br = (ctx.lookup(sig.get(PDFName.of("ByteRange"))) as pdfLib.PDFArray)
      .asArray()
      .map((x) => (x as pdfLib.PDFNumber).asNumber());
    const contents = (sig.get(PDFName.of("Contents")) as pdfLib.PDFHexString).asBytes();
    const rect = (w.get(PDFName.of("Rect")) as pdfLib.PDFArray)
      .asArray()
      .map((x) => (x as pdfLib.PDFNumber).asNumber());
    return { br, contents, sig, widget: w, rect, acro, doc, PDFDict, PDFArray };
  }
  return null;
}

/** messageDigest do CMS (DER) em hexadecimal. */
export function messageDigestDoCms(der: Uint8Array): string {
  let bin = "";
  for (const b of der) bin += String.fromCharCode(b);
  // o /Contents vem completado com zeros: o fromDer lê só o primeiro objeto
  const raiz = forge.asn1.fromDer(bin, { decodeBitStrings: false, parseAllBytes: false });
  const si = raiz.value[1].value[0].value[4].value[0];
  for (const a of si.value[3].value) {
    if (forge.asn1.derToOid(a.value[0].value) === "1.2.840.113549.1.9.4") {
      return forge.util.bytesToHex(a.value[1].value[0].value);
    }
  }
  throw new Error("sem messageDigest");
}

export function sha256Hex(...partes: Uint8Array[]): string {
  const h = createHash("sha256");
  for (const p of partes) h.update(p);
  return h.digest("hex");
}
