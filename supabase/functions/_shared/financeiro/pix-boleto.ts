/**
 * pix-boleto — leitura do PIX copia e cola (BR Code), da linha digitável de boleto e da chave PIX no texto.
 * Porte das regras do Anexo B.1 a B.3 da especificação do agente de Despesas. Puro: sem rede, sem Deno.
 * `soDigitos` e `validarCpf` vêm de `_shared/documentos/formatos.ts`; `validarCnpj` não existia e nasce aqui.
 */
import { soDigitos, validarCpf } from "../documentos/formatos.ts";

// ------------------------------------------------------------------ utilidades

/** Troca cada letra acentuada pela sem acento, sem mudar o tamanho do texto (posições preservadas). */
export function semAcento(s: string): string {
  let r = "";
  for (const c of s) {
    const n = c.normalize("NFD");
    r += n.length > 1 && n.charCodeAt(0) < 0x250 ? n[0] : c.length === 1 || n.length === 1 ? c : c;
  }
  return r;
}

/** Troca o trecho [inicio, fim) por espaços, mantendo as quebras de linha e o tamanho do texto. */
export function mascarar(texto: string, inicio: number, fim: number): string {
  const meio = texto.slice(inicio, fim).replace(/[^\n]/g, " ");
  return texto.slice(0, inicio) + meio + texto.slice(fim);
}

export function validarCnpj(cnpj: unknown): boolean {
  const texto = String(cnpj ?? "").trim();
  if (/[^\d.\-/\s]/.test(texto)) return false;
  const d = soDigitos(texto);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (base: string): number => {
    const pesos =
      base.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let soma = 0;
    for (let i = 0; i < base.length; i++) soma += Number(base[i]) * pesos[i];
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(d.slice(0, 12)) === Number(d[12]) && dv(d.slice(0, 13)) === Number(d[13]);
}

// ------------------------------------------------------------------ chaves (B.3)

export type TipoChave = "cpf" | "cnpj" | "email" | "telefone" | "aleatoria";

export interface ChavePix {
  tipo: TipoChave;
  chave: string;
  normalizada: string;
  inicio: number;
  fim: number;
  avisos: string[];
}

export function normalizarChavePix(tipo: TipoChave, chave: string): string {
  const t = String(chave ?? "").trim();
  if (tipo === "email" || tipo === "aleatoria") return t.toLowerCase();
  if (tipo === "cpf" || tipo === "cnpj") return soDigitos(t);
  let d = soDigitos(t);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  return "+55" + d;
}

const RE_EMAIL =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9-])/g;
const RE_UUID =
  /(?<![0-9A-Fa-f-])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}(?![0-9A-Fa-f-])/g;
// a pontuação pode vir trocada ("12.345-678/0001-95"): quem decide é o dígito verificador
const RE_CNPJ = /\d{2}[.\-/]?\d{3}[.\-/]?\d{3}[.\-/]?\d{4}[.\-/]?\d{2}(?!\d)/y;
const RE_CPF = /\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/y;
const RE_TEL = /(?:\+?55[\s.-]?)?\(?\d{2}\)?[\s.-]?\d{4,5}[\s.-]?\d{4}(?!\d)/y;

/** Tenta ler uma chave numérica (cnpj, cpf, telefone) começando exatamente em `pos`. */
function lerNumerica(
  texto: string,
  pos: number
): { tipo: TipoChave; fim: number; avisos: string[] } | null {
  if (pos > 0 && /\d/.test(texto[pos - 1] ?? "")) return null;
  RE_CNPJ.lastIndex = pos;
  const mj = RE_CNPJ.exec(texto);
  if (mj && validarCnpj(mj[0])) return { tipo: "cnpj", fim: pos + mj[0].length, avisos: [] };
  RE_CPF.lastIndex = pos;
  const mc = RE_CPF.exec(texto);
  if (mc && validarCpf(mc[0])) {
    const solto = /^\d{11}$/.test(mc[0]);
    return {
      tipo: "cpf",
      fim: pos + mc[0].length,
      avisos: solto ? ["cpf_ou_telefone_ambiguo"] : [],
    };
  }
  RE_TEL.lastIndex = pos;
  const mt = RE_TEL.exec(texto);
  if (mt) {
    const bruto = mt[0];
    const so = soDigitos(bruto);
    const semPais = so.length >= 12 && so.startsWith("55") ? so.slice(2) : so;
    const ddd = semPais.slice(0, 2);
    if (ddd.startsWith("0") || semPais.length < 10) return null;
    const formatado = /[^\d]/.test(bruto.replace(/^\+/, "")) || bruto.startsWith("+");
    if (!formatado && semPais.length === 11 && semPais[2] !== "9") return null;
    const comPais = so.length > semPais.length || bruto.startsWith("+");
    if (!formatado && !comPais && semPais.length === 11 && validarCpf(semPais)) return null;
    return { tipo: "telefone", fim: pos + bruto.length, avisos: [] };
  }
  return null;
}

const FILLER = "(?:[\\s:=\\-)]|\\((?!\\d)|\\b(?:pix|chave|cpf|cnpj|celular|telefone|tel|fone)\\b)*";

/** Classifica uma chave isolada (sem a regra de rótulo): usada na chave que o copia e cola traz e na da IA. */
export function classificarChave(chave: string): TipoChave | null {
  const t = String(chave ?? "").trim();
  if (!t) return null;
  const mEmail = new RegExp(RE_EMAIL.source).exec(t);
  if (mEmail && mEmail[0] === t) return "email";
  const mUuid = new RegExp(RE_UUID.source).exec(t);
  if (mUuid && mUuid[0] === t) return "aleatoria";
  const r = lerNumerica(t, 0);
  if (r && r.fim === t.length) return r.tipo;
  return null;
}

export function extrairChavesPix(texto: string): ChavePix[] {
  const original = String(texto ?? "");
  const copia = lerPixCopiaECola(original);
  const linha = lerLinhaDigitavel(original);
  let t = original;
  if (copia) t = mascarar(t, copia.inicio, copia.fim);
  if (linha) t = mascarar(t, linha.inicio, linha.fim);

  const achadas: Omit<ChavePix, "normalizada">[] = [];
  for (const m of t.matchAll(RE_EMAIL)) {
    achadas.push({
      tipo: "email",
      chave: m[0],
      inicio: m.index!,
      fim: m.index! + m[0].length,
      avisos: [],
    });
  }
  for (const m of t.matchAll(RE_UUID)) {
    achadas.push({
      tipo: "aleatoria",
      chave: m[0],
      inicio: m.index!,
      fim: m.index! + m[0].length,
      avisos: [],
    });
  }
  // Numéricas com rótulo (na mesma linha, depois de "pix" ou "chave").
  const sa = semAcento(t);
  const reRot = new RegExp(`\\b(?:pix|chave)\\b${FILLER}`, "gi");
  let temRotulada = false;
  for (const m of sa.matchAll(reRot)) {
    const pos = m.index! + m[0].length;
    // o texto entre o rótulo e o número tem de estar na mesma linha
    if (m[0].includes("\n")) continue;
    const r = lerNumerica(t, pos);
    if (r) {
      achadas.push({
        tipo: r.tipo,
        chave: t.slice(pos, r.fim),
        inicio: pos,
        fim: r.fim,
        avisos: r.avisos,
      });
      temRotulada = true;
    }
  }
  // Numérica sozinha na linha: só quando não há nenhuma outra chave nem copia e cola válido.
  const temOutra =
    achadas.length > 0 &&
    (temRotulada || achadas.some((a) => a.tipo === "email" || a.tipo === "aleatoria"));
  if (!temOutra && !(copia && copia.ok)) {
    let off = 0;
    for (const ln of t.split("\n")) {
      const ini = ln.length - ln.trimStart().length;
      const corpo = ln.trim().replace(/[.,;:)]+$/, "");
      if (corpo) {
        const pos = off + ini;
        const r = lerNumerica(t, pos);
        if (r && r.fim - pos === corpo.length) {
          achadas.push({
            tipo: r.tipo,
            chave: t.slice(pos, r.fim),
            inicio: pos,
            fim: r.fim,
            avisos: r.avisos,
          });
        }
      }
      off += ln.length + 1;
    }
  }
  achadas.sort((a, b) => a.inicio - b.inicio);
  const vistas = new Set<string>();
  const out: ChavePix[] = [];
  for (const a of achadas) {
    const normalizada = normalizarChavePix(a.tipo, a.chave);
    const id = `${a.tipo}:${normalizada}`;
    if (vistas.has(id)) continue;
    vistas.add(id);
    out.push({ ...a, normalizada });
  }
  return out;
}

// ------------------------------------------------------------------ CRC e copia e cola (B.1)

export function crc16Pix(texto: string): string {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(texto)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export type PixCopiaECola =
  | {
      ok: true;
      bruto: string;
      inicio: number;
      fim: number;
      chave: string | null;
      tipoChave: TipoChave | null;
      valor: number | null;
      nome: string | null;
      cidade: string | null;
      txid: string | null;
      dinamico: boolean;
      descricao: string | null;
      avisos: string[];
    }
  | { ok: false; bruto: string; inicio: number; fim: number; erro: string };

function lerCampos(s: string): { id: string; valor: string }[] | null {
  const campos: { id: string; valor: string }[] = [];
  let p = 0;
  while (p < s.length) {
    const id = s.slice(p, p + 2);
    const len = s.slice(p + 2, p + 4);
    if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(len)) return null;
    const n = Number(len);
    if (p + 4 + n > s.length) return null;
    campos.push({ id, valor: s.slice(p + 4, p + 4 + n) });
    p += 4 + n;
  }
  return campos;
}

function tentarCopiaECola(texto: string, inicio: number): PixCopiaECola {
  // parte do início até achar o campo 63 (a leitura é por tamanho, não por quebra de linha)
  const resto = texto.slice(inicio);
  const falha = (erro: string, fim = inicio + 6): PixCopiaECola => ({
    ok: false,
    bruto: texto.slice(inicio, fim),
    inicio,
    fim,
    erro,
  });
  let p = 0;
  const campos: { id: string; valor: string }[] = [];
  let posCrc = -1;
  while (true) {
    if (p + 4 > resto.length) return falha("campo 63 ausente", inicio + resto.length);
    const id = resto.slice(p, p + 2);
    const len = resto.slice(p + 2, p + 4);
    if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(len)) return falha("campo mal formado", inicio + p);
    const n = Number(len);
    if (id === "63") {
      if (len !== "04") return falha("campo 63 com tamanho diferente de 04", inicio + p + 4);
      if (p + 8 > resto.length) return falha("CRC incompleto", inicio + resto.length);
      posCrc = p + 4;
      campos.push({ id, valor: resto.slice(p + 4, p + 8) });
      p += 8;
      break;
    }
    if (p + 4 + n > resto.length)
      return falha("campo com tamanho que não cabe", inicio + resto.length);
    campos.push({ id, valor: resto.slice(p + 4, p + 4 + n) });
    p += 4 + n;
  }
  const fim = inicio + p;
  const bruto = texto.slice(inicio, fim);
  const erroBase = { ok: false as const, bruto, inicio, fim };
  const crcLido = resto.slice(posCrc, posCrc + 4);
  if (crc16Pix(resto.slice(0, posCrc)) !== crcLido.toUpperCase()) {
    return { ...erroBase, erro: "CRC não confere" };
  }
  const get = (id: string) => campos.find((c) => c.id === id)?.valor ?? null;
  if (get("00") !== "01") return { ...erroBase, erro: "formato do código diferente de 01" };
  if (get("53") !== "986") return { ...erroBase, erro: "moeda diferente de real" };
  let conta: { id: string; valor: string }[] | null = null;
  for (const c of campos) {
    const idn = Number(c.id);
    if (idn < 26 || idn > 51) continue;
    const sub = lerCampos(c.valor);
    if (!sub) continue;
    const gui = sub.find((x) => x.id === "00")?.valor ?? "";
    if (gui.toLowerCase() === "br.gov.bcb.pix") {
      conta = sub;
      break;
    }
  }
  if (!conta) return { ...erroBase, erro: "sem conta PIX" };
  const avisos: string[] = [];
  const url = conta.find((x) => x.id === "25")?.valor ?? null;
  const chaveBruta = conta.find((x) => x.id === "01")?.valor ?? null;
  const dinamico = url !== null;
  const chave = dinamico ? null : chaveBruta;
  let valor: number | null = null;
  const v54 = get("54");
  if (v54 !== null) {
    if (/^\d+(\.\d{1,2})?$/.test(v54) && Number(v54) > 0) valor = Number(v54);
    else avisos.push("valor_do_codigo_invalido");
  }
  const add = campos.find((c) => c.id === "62");
  const sub62 = add ? lerCampos(add.valor) : null;
  return {
    ok: true,
    bruto,
    inicio,
    fim,
    chave,
    tipoChave: chave ? classificarChave(chave) : null,
    valor,
    nome: get("59"),
    cidade: get("60"),
    txid: sub62?.find((x) => x.id === "05")?.valor ?? null,
    dinamico,
    descricao: conta.find((x) => x.id === "02")?.valor ?? null,
    avisos,
  };
}

export function lerPixCopiaECola(texto: string): PixCopiaECola | null {
  const t = String(texto ?? "");
  const linha = lerLinhaDigitavel(t);
  const dentroDeLinha = (i: number) => !!linha && linha.ok && i >= linha.inicio && i < linha.fim;
  let primeiraRuim: PixCopiaECola | null = null;
  let i = t.indexOf("000201");
  while (i !== -1) {
    if (!dentroDeLinha(i)) {
      let fimLinha = t.indexOf("\n", i);
      if (fimLinha === -1) fimLinha = t.length;
      if (/br\.gov\.bcb\.pix/i.test(t.slice(i, fimLinha))) {
        const r = tentarCopiaECola(t, i);
        if (r.ok) return r;
        if (!primeiraRuim) primeiraRuim = r;
      }
    }
    i = t.indexOf("000201", i + 1);
  }
  return primeiraRuim;
}

// ------------------------------------------------------------------ linha digitável (B.2)

export type LinhaDigitavel =
  | {
      ok: true;
      bruto: string;
      inicio: number;
      fim: number;
      digitos: string;
      tipo: "bancario" | "arrecadacao";
      valor: number | null;
      vencimento: string | null;
      avisos: string[];
    }
  | { ok: false; bruto: string; inicio: number; fim: number; erro: string };

/** Fator de 4 dígitos → AAAA-MM-DD (ciclo novo, 1000 = 22/02/2025); "0000" ou inválido → null. */
export function vencimentoDoFator(fator: string): string | null {
  if (!/^\d{4}$/.test(String(fator))) return null;
  const n = Number(fator);
  if (n < 1000) return null;
  const d = new Date(Date.UTC(2025, 1, 22 + (n - 1000)));
  return d.toISOString().slice(0, 10);
}

function mod10(s: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = s.length - 1; i >= 0; i--) {
    const p = Number(s[i]) * peso;
    soma += p >= 10 ? Math.floor(p / 10) + (p % 10) : p;
    peso = peso === 2 ? 1 : 2;
  }
  return (10 - (soma % 10)) % 10;
}

function mod11Barras(s: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = s.length - 1; i >= 0; i--) {
    soma += Number(s[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const dv = 11 - (soma % 11);
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

function mod11Arrecadacao(s: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = s.length - 1; i >= 0; i--) {
    soma += Number(s[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const r = soma % 11;
  return r === 0 || r === 1 ? 0 : 11 - r;
}

function validarBancario(
  l: string
): { valor: number | null; vencimento: string | null; avisos: string[] } | null {
  if (mod10(l.slice(0, 9)) !== Number(l[9])) return null;
  if (mod10(l.slice(10, 20)) !== Number(l[20])) return null;
  if (mod10(l.slice(21, 31)) !== Number(l[31])) return null;
  const barras =
    l.slice(0, 4) + l[32] + l.slice(33, 47) + l.slice(4, 9) + l.slice(10, 20) + l.slice(21, 31);
  const sem = barras.slice(0, 4) + barras.slice(5);
  if (mod11Barras(sem) !== Number(l[32])) return null;
  const avisos: string[] = [];
  const fator = l.slice(33, 37);
  const vencimento = vencimentoDoFator(fator);
  if (vencimento === null && fator !== "0000") avisos.push("fator_de_vencimento_invalido");
  const cent = Number(l.slice(37, 47));
  return { valor: cent > 0 ? cent / 100 : null, vencimento, avisos };
}

function validarArrecadacao(
  l: string
): { valor: number | null; vencimento: null; avisos: string[] } | null {
  const blocos = [0, 12, 24, 36].map((i) => l.slice(i, i + 12));
  const cb = blocos.map((b) => b.slice(0, 11)).join("");
  const ref = cb[2];
  let calc: (s: string) => number;
  if (ref === "6" || ref === "7") calc = mod10;
  else if (ref === "8" || ref === "9") calc = mod11Arrecadacao;
  else return null;
  for (const b of blocos) if (calc(b.slice(0, 11)) !== Number(b[11])) return null;
  if (calc(cb.slice(0, 3) + cb.slice(4)) !== Number(cb[3])) return null;
  const avisos: string[] = [];
  let valor: number | null = null;
  if (ref === "6" || ref === "8") {
    const c = Number(cb.slice(4, 15));
    valor = c > 0 ? c / 100 : null;
  } else avisos.push("valor_de_referencia");
  return { valor, vencimento: null, avisos };
}

export function lerLinhaDigitavel(texto: string): LinhaDigitavel | null {
  const t = String(texto ?? "");
  let primeiraRuim: LinhaDigitavel | null = null;
  for (const m of t.matchAll(/\d(?:[ \t.\-]*\d)*/g)) {
    const base = m.index!;
    const posicoes: number[] = [];
    for (let i = 0; i < m[0].length; i++) if (/\d/.test(m[0][i])) posicoes.push(base + i);
    const ds = posicoes.map((p) => t[p]).join("");
    const n = ds.length;
    const recorte = (s: number, len: number) => ({
      inicio: posicoes[s],
      fim: posicoes[s + len - 1] + 1,
    });
    for (let s = 0; s + 47 <= n; s++) {
      const tentativas: number[] = [47];
      if (ds[s] === "8" && s + 48 <= n) tentativas.push(48);
      for (const len of tentativas) {
        const l = ds.slice(s, s + len);
        const r = len === 47 ? validarBancario(l) : validarArrecadacao(l);
        if (r) {
          const { inicio, fim } = recorte(s, len);
          return {
            ok: true,
            bruto: t.slice(inicio, fim),
            inicio,
            fim,
            digitos: l,
            tipo: len === 47 ? "bancario" : "arrecadacao",
            valor: r.valor,
            vencimento: r.vencimento,
            avisos: r.avisos,
          };
        }
      }
    }
    if (!primeiraRuim && (n === 47 || (n === 48 && ds[0] === "8"))) {
      const { inicio, fim } = recorte(0, n);
      primeiraRuim = {
        ok: false,
        bruto: t.slice(inicio, fim),
        inicio,
        fim,
        erro: "dígito verificador não confere",
      };
    }
  }
  return primeiraRuim;
}
