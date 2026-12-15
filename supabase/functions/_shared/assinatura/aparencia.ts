/**
 * Carimbo visível da assinatura (spec 2026-12-15 §5), no estilo do gov.br:
 *   Documento assinado digitalmente
 *   NOME DO TITULAR
 *   Data: 15/12/2026 14:30:12-0300
 *   Verifique em https://validar.iti.gov.br
 * Só texto (Helvetica e Helvetica-Bold, WinAnsi) e um filete azul à esquerda. Puro.
 */

export const LARGURA_CARIMBO = 190;
export const ALTURA_CARIMBO = 44;
/** Hora de Brasília (sem horário de verão desde 2019). */
const FUSO_MIN = -180;

const dois = (n: number) => String(n).padStart(2, "0");

function partesBrasilia(agora: Date) {
  const d = new Date(agora.getTime() + FUSO_MIN * 60000);
  return {
    a: d.getUTCFullYear(),
    m: dois(d.getUTCMonth() + 1),
    d: dois(d.getUTCDate()),
    h: dois(d.getUTCHours()),
    mi: dois(d.getUTCMinutes()),
    s: dois(d.getUTCSeconds()),
  };
}

/** Data do /M: "D:20261215143012-03'00'". */
export function dataPdf(agora: Date): string {
  const p = partesBrasilia(agora);
  return `D:${p.a}${p.m}${p.d}${p.h}${p.mi}${p.s}-03'00'`;
}

/** Data do carimbo: "15/12/2026 14:30:12-0300". */
export function dataCarimbo(agora: Date): string {
  const p = partesBrasilia(agora);
  return `${p.d}/${p.m}/${p.a} ${p.h}:${p.mi}:${p.s}-0300`;
}

/** Caracteres fora do Latin-1 que o WinAnsi tem em 0x80–0x9F. */
const WINANSI_EXTRA: Record<string, number> = {
  "€": 0x80,
  "‚": 0x82,
  "„": 0x84,
  "…": 0x85,
  "‘": 0x91,
  "’": 0x92,
  "“": 0x93,
  "”": 0x94,
  "•": 0x95,
  "–": 0x96,
  "—": 0x97,
};

/** Texto → corpo de string literal PDF em WinAnsi (sem os parênteses); o que não existe vira "?". */
export function literalWinAnsi(texto: string): string {
  let s = "";
  for (const ch of texto) {
    const c = ch.codePointAt(0) ?? 63;
    let b: number;
    if (ch === "(" || ch === ")" || ch === "\\") {
      s += "\\" + ch;
      continue;
    } else if (c >= 0x20 && c <= 0x7e) {
      s += ch;
      continue;
    } else if (c >= 0xa0 && c <= 0xff) {
      b = c;
    } else if (WINANSI_EXTRA[ch] !== undefined) {
      b = WINANSI_EXTRA[ch];
    } else {
      s += "?";
      continue;
    }
    s += "\\" + b.toString(8).padStart(3, "0");
  }
  return s;
}

/** Texto → string hexadecimal UTF-16BE com BOM ("<FEFF...>"), para /Name e /T. */
export function hexUtf16(texto: string): string {
  let h = "FEFF";
  for (let i = 0; i < texto.length; i++) {
    h += texto.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  return `<${h}>`;
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

/** Tamanho da letra do nome para caber na largura (Helvetica-Bold, maiúsculas ~0,72 em). */
export function tamanhoDoNome(nome: string, largura = LARGURA_CARIMBO): number {
  const util = largura - 12;
  const n = Math.max(1, [...nome].length);
  return Math.max(4.5, Math.min(9, util / (n * 0.72)));
}

/** Content stream do carimbo (Form XObject de largura × altura; fontes /F1 normal e /F2 negrito). */
export function conteudoDoCarimbo(p: {
  nome: string;
  quando: string;
  largura?: number;
  altura?: number;
}): string {
  const largura = p.largura ?? LARGURA_CARIMBO;
  const altura = p.altura ?? ALTURA_CARIMBO;
  const nome = p.nome.toUpperCase();
  const linha = (fonte: string, tam: number, y: number, texto: string, cinza: number) =>
    `BT /${fonte} ${fmt(tam)} Tf ${fmt(cinza)} g 7 ${fmt(y)} Td (${literalWinAnsi(texto)}) Tj ET`;
  return [
    "q",
    "0.11 0.33 0.64 RG 1.5 w",
    `2.5 3 m 2.5 ${fmt(altura - 3)} l S`,
    linha("F2", 7, altura - 10, "Documento assinado digitalmente", 0.25),
    linha("F2", tamanhoDoNome(nome, largura), altura - 21, nome, 0),
    linha("F1", 6.5, altura - 31, `Data: ${p.quando}`, 0.25),
    linha("F1", 6.5, altura - 40, "Verifique em https://validar.iti.gov.br", 0.25),
    "Q",
  ].join("\n");
}
