/**
 * pedido-texto — leitura determinística (sem IA) de um pedido de pagamento escrito em texto: valores, CPF/CNPJ,
 * nome do favorecido, vencimento, palavras de pressão e a combinação do Anexo B.4 da especificação do agente de
 * Despesas. Puro: sem rede, sem Deno.
 */
import { soDigitos, validarCpf } from "../documentos/formatos.ts";
import {
  extrairChavesPix,
  lerLinhaDigitavel,
  lerPixCopiaECola,
  mascarar,
  semAcento,
  validarCnpj,
  type ChavePix,
  type LinhaDigitavel,
  type PixCopiaECola,
} from "./pix-boleto.ts";

// ------------------------------------------------------------------ máscaras

// a pontuação pode vir trocada ("12.345-678/0001-95"): quem decide é o dígito verificador
const RE_CNPJ = /(?<!\d)\d{2}[.\-/]?\d{3}[.\-/]?\d{3}[.\-/]?\d{4}[.\-/]?\d{2}(?!\d)/g;
const RE_CPF = /(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g;

interface DocAchado {
  digitos: string;
  inicio: number;
  fim: number;
}

function acharDocumentos(texto: string): DocAchado[] {
  const out: DocAchado[] = [];
  let t = texto;
  for (const m of t.matchAll(RE_CNPJ)) {
    if (validarCnpj(m[0]))
      out.push({ digitos: soDigitos(m[0]), inicio: m.index!, fim: m.index! + m[0].length });
  }
  for (const d of out) t = mascarar(t, d.inicio, d.fim);
  for (const m of t.matchAll(RE_CPF)) {
    if (validarCpf(m[0]))
      out.push({ digitos: soDigitos(m[0]), inicio: m.index!, fim: m.index! + m[0].length });
  }
  return out.sort((a, b) => a.inicio - b.inicio);
}

/** CPF/CNPJ com DV válido, só dígitos, na ordem, sem repetir. */
export function extrairDocumentos(texto: string): string[] {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const d of acharDocumentos(String(texto ?? ""))) {
    if (!vistos.has(d.digitos)) {
      vistos.add(d.digitos);
      out.push(d.digitos);
    }
  }
  return out;
}

function mascararCodigos(texto: string): string {
  let t = texto;
  const copia = lerPixCopiaECola(t);
  if (copia) t = mascarar(t, copia.inicio, copia.fim);
  const linha = lerLinhaDigitavel(t);
  if (linha) t = mascarar(t, linha.inicio, linha.fim);
  return t;
}

// ------------------------------------------------------------------ valores (B.5)

const NUM = "(?:\\d{1,3}(?:\\.\\d{3})+|\\d+)(?:,\\d{1,2})?(?:\\.\\d{1,2}(?!\\d))?";
const FORA = "(?<![\\d.,])";
/**
 * Depois de um número com rótulo ("pix", "total"): colado em letra ("1k") não é valor; sem centavos e colado em traço
 * ou barra, ou seguido de outro grupo de 3 dígitos, é pedaço de documento digitado errado ("pix 12.345-678/0001-00"),
 * nunca valor. Com centavos (",5", ",00") é sempre dinheiro: documento não tem vírgula.
 */
const NAO_DOCUMENTO =
  "(?![\\d.,]*\\d)(?![a-z])(?:(?<=,\\d{1,2}|\\.\\d{2})|(?![-/]\\d)(?! \\d{3}(?!\\d)))";

function lerNumero(s: string): number | null {
  let m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(s);
  let inteiro: string;
  let dec = "";
  if (m) {
    inteiro = m[1].replace(/\./g, "");
    dec = m[2] ?? "";
  } else {
    m = /^(\d+)\.(\d{1,2})$/.exec(s);
    if (!m) return null;
    inteiro = m[1];
    dec = m[2];
  }
  if (inteiro.length > 8) return null;
  return Number(inteiro) * 100 + Number(dec.padEnd(2, "0"));
}

/** Códigos, chaves PIX e CPF/CNPJ mascarados, no texto inteiro (a chave numérica sozinha na linha depende das outras). */
function mascararPagamento(texto: string): string {
  let t = mascararCodigos(String(texto ?? ""));
  for (const c of extrairChavesPix(t)) t = mascarar(t, c.inicio, c.fim);
  for (const d of acharDocumentos(t)) t = mascarar(t, d.inicio, d.fim);
  return t;
}

/**
 * Como `mascararPagamento`, mas tapando com "#": o rótulo "pix" nunca pula a chave mascarada para pegar o número que
 * vem depois dela ("PIX 12.345.678/0001-95 100 sacos").
 */
export function taparPagamento(texto: string): string {
  const base = String(texto ?? "");
  const espacos = mascararPagamento(base);
  let out = "";
  for (let i = 0; i < base.length; i++)
    out += espacos[i] === " " && base[i] !== " " ? "#" : espacos[i];
  return out;
}

/** Datas, horas e porcentagens mascaradas e sem acento: o texto pronto para os padrões de valor. */
function prepararValores(texto: string): string {
  let t = texto;
  const mascaras = [
    /(?<!\d)\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/g,
    /\d{1,2}:\d{2}/g,
    /\d+(?:[.,]\d+)?\s*%/g,
  ];
  for (const re of mascaras)
    for (const m of t.matchAll(re)) t = mascarar(t, m.index!, m.index! + m[0].length);
  return semAcento(t);
}

const PADROES_VALOR: Array<[RegExp, boolean]> = [
  [new RegExp(`${FORA}R\\$\\s*(${NUM})(?![kK]\\b)(\\s*mil\\b)?`, "gi"), false],
  [new RegExp(`${FORA}(${NUM})\\s*reais?\\b`, "gi"), false],
  [new RegExp(`${FORA}(${NUM})\\s*mil\\b`, "gi"), true],
  [
    new RegExp(
      `\\b(?:no valor de|valor de|valor|total|pagar|pix de|pix)\\b[^\\S\\n]*[:=]?[^\\S\\n]*(${NUM})${NAO_DOCUMENTO}(\\s*mil\\b)?`,
      "gi"
    ),
    false,
  ],
  // o rótulo sozinho numa linha e SÓ o número na de baixo ("Valor:\n5.170,00"); quantidade com texto não conta
  [
    new RegExp(
      `\\b(?:no valor de|valor de|valor|total|pagar)\\b[^\\S\\n]*[:=]?[^\\S\\n]*\\n[^\\S\\n]*(${NUM})(?![\\d.,]*\\d)([^\\S\\n]*mil\\b)?[^\\S\\n]*(?=\\n|$)`,
      "gi"
    ),
    false,
  ],
];

/** Valores que os padrões acham em `t` (já preparado), em centavos, na ordem, sem repetir. */
function acharValores(t: string, padroes: Array<[RegExp, boolean]>): number[] {
  const achados: Array<{ pos: number; centavos: number }> = [];
  const registrar = (pos: number, num: string, mil: boolean) => {
    const c = lerNumero(num);
    if (c === null) return;
    const v = mil ? c * 1000 : c;
    if (v <= 0 || v >= 1_000_000_000) return; // R$ 10.000.000,00 em centavos
    achados.push({ pos, centavos: v });
  };
  for (const [re, forcaMil] of padroes) {
    for (const m of t.matchAll(re)) {
      const mil = forcaMil || (m[2] !== undefined && /mil/i.test(m[2]));
      registrar(m.index!, m[1], mil);
    }
  }
  achados.sort((a, b) => a.pos - b.pos);
  const vistos = new Set<number>();
  const out: number[] = [];
  for (const a of achados) {
    if (!vistos.has(a.centavos)) {
      vistos.add(a.centavos);
      out.push(a.centavos);
    }
  }
  return out;
}

/** Valores do texto comum, em centavos, na ordem, sem repetir (regras do Anexo B.5). */
export function extrairValores(texto: string): number[] {
  return acharValores(prepararValores(taparPagamento(texto)), PADROES_VALOR);
}

/**
 * Só os valores escritos como dinheiro, em centavos, na ordem, sem repetir: com R$, "reais", "mil", ou rótulo de
 * pagamento com centavos ("Pagar 2000,00", "Valor: 1.250,00"). Número sem esse formato ("pagar 3", "pix 350",
 * "2.000 tijolos", "cabo 2,50", "Material 1.200,00") e "N mil e M" não entram: esses só a IA lê, conferida. É o que
 * vale quando a IA não leu o texto e o que impede um documento de passar na frente de um valor escrito (§7.4, 07/12).
 */
/** unidade de medida logo depois do número: "área total 320,00 m²", "10.000 km" não são dinheiro */
const UNIDADE =
  "(?![^\\S\\n]*(?:mm2|mm|cm|km|m2|m²|m3|m³|m|kg|ml|lt|l|t|ton|toneladas?|un|und|pc|pcs|kwh|kw|kva|metros?|litros?|quilos?|horas?|polegadas?)(?![a-z0-9]))";

const PADROES_DINHEIRO: Array<[RegExp, boolean]> = [
  // "R$ 2 mil e 500": não é "R$ 2 mil" nem "R$ 2"; "R$ 1 500,00" não é "R$ 1" (só a IA, conferida, lê esses)
  [
    new RegExp(
      `${FORA}R\\$\\s*(${NUM})(?![\\d.,]*\\d)(?![kK]\\b)(?!\\s*mil\\s+e\\s)(?![^\\S\\n]\\d)(\\s*mil\\b)?`,
      "gi"
    ),
    false,
  ],
  // "500 reais" que não é o fim de "mil e 500 reais"
  [new RegExp(`(?<!mil\\s+e\\s+)${FORA}(${NUM})\\s*reais?\\b`, "gi"), false],
  // rótulo de pagamento e valor com centavos ("Pagar 2000,00", "Valor: 1.250,00", "pix 350,00"), sem unidade depois
  [
    new RegExp(
      `\\b(?:no valor de|valor de|valor|total|pagar|pix de|pix)\\b[^\\S\\n]*[:=]?[^\\S\\n]*((?:\\d{1,3}(?:\\.\\d{3})+|\\d+),\\d{2})(?![\\d.,]*\\d)(?![a-z])${UNIDADE}`,
      "gi"
    ),
    false,
  ],
];

export function extrairValoresDinheiro(texto: string): number[] {
  return acharValores(prepararValores(taparPagamento(String(texto ?? ""))), PADROES_DINHEIRO);
}

const PALAVRAS_DE_VALOR =
  /\b(?:mil|cem|cento|duzent[oa]s|trezent[oa]s|quatrocent[oa]s|quinhent[oa]s|seiscent[oa]s|setecent[oa]s|oitocent[oa]s|novecent[oa]s|reais|real|conto|contos|pila)\b/;

/**
 * Sem a leitura da IA: o valor só vale se o texto tem UM valor escrito como dinheiro com R$, "reais" ou rótulo com
 * centavos e NENHUM outro número nem número por extenso fora de chave, CPF/CNPJ, códigos, datas e horas
 * ("Pagar 2x de R$ 750,00", "Pagar R$ 1 500,00", "Pagar mil e 500 reais", "os 3 mil blocos" não têm valor).
 */
export function valorUnicoSemIA(texto: string): number | null {
  let t = prepararValores(taparPagamento(String(texto ?? ""))).toLowerCase();
  const achados: number[] = [];
  for (const [re] of PADROES_DINHEIRO.filter(([, mil]) => !mil)) {
    for (const m of t.matchAll(re)) {
      const c = acharValores(m[0], [[re, false]]);
      if (c.length === 1) achados.push(c[0]);
      t = t.slice(0, m.index!) + " ".repeat(m[0].length) + t.slice(m.index! + m[0].length);
    }
  }
  const distintos = [...new Set(achados)];
  if (distintos.length !== 1) return null;
  if (/\d/.test(t) || PALAVRAS_DE_VALOR.test(t) || /\b\d*\s*k\b/.test(t)) return null;
  return distintos[0];
}

// ------------------------------------------------------------------ nome do favorecido

export function extrairNomeFavorecido(texto: string): string | null {
  const original = mascararCodigos(String(texto ?? ""));
  const sa = semAcento(original);
  const re =
    /\b(?:favorecido|beneficiario|titular|recebedor|nome|em nome de)\b[ \t]*[:\-][ \t]*([^\n]*)/gi;
  for (const m of sa.matchAll(re)) {
    const ini = m.index! + m[0].length - m[1].length;
    let resto = original.slice(ini, ini + m[1].length);
    for (const d of acharDocumentos(resto).reverse())
      resto = resto.slice(0, d.inicio) + " " + resto.slice(d.fim);
    for (const c of extrairChavesPix(resto).reverse())
      resto = resto.slice(0, c.inicio) + " " + resto.slice(c.fim);
    resto = resto.split(/[,;]/)[0];
    resto = resto
      .replace(/\b(?:cpf|cnpj|pix|chave)\b\s*[:\-]?/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    resto = resto.replace(/^[\s:\-.]+|[\s:\-.]+$/g, "");
    if (resto.length >= 2 && resto.length <= 80) return resto;
  }
  return null;
}

// ------------------------------------------------------------------ vencimento

function dataValida(d: number, m: number, a: number): string | null {
  const dt = new Date(Date.UTC(a, m - 1, d));
  if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

const DIA_MS = 86400000;

/**
 * Data sem ano ("27/11"): a primeira vez que o dia/mês acontece a partir de 60 dias antes da data de referência
 * (a data da mensagem, AAAA-MM-DD, em Brasília), dentro de um ano. Mensagem de 26/11/2026: 27/11 = 2026-11-27,
 * 20/11 = 2026-11-20, 05/01 = 2027-01-05, 26/09 = 2027-09-26. Dia/mês que não existe (31/02, 29/02 sem ano
 * bissexto na janela) = null.
 */
export function ancorarAno(dia: number, mes: number, referencia: string): string | null {
  const r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(referencia ?? ""));
  if (!r || !Number.isInteger(dia) || !Number.isInteger(mes)) return null;
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const ano = Number(r[1]);
  const inicio = new Date(Date.UTC(ano, Number(r[2]) - 1, Number(r[3])) - 60 * DIA_MS);
  const ini = inicio.toISOString().slice(0, 10);
  const fim = new Date(
    Date.UTC(inicio.getUTCFullYear() + 1, inicio.getUTCMonth(), inicio.getUTCDate())
  )
    .toISOString()
    .slice(0, 10);
  for (const a of [ano - 1, ano, ano + 1]) {
    const iso = dataValida(dia, mes, a);
    if (iso && iso >= ini && iso < fim) return iso;
  }
  return null;
}

/** A data de um dd/mm[/aaaa] lido: sem ano, ancorada na referência (sem referência, `sem_ano`). */
function dataLida(
  dia: string,
  mes: string,
  ano: string | undefined,
  referencia: string | undefined
): string | "sem_ano" | "inexistente" {
  if (ano !== undefined) {
    const a = ano.length === 2 ? 2000 + Number(ano) : Number(ano);
    return dataValida(Number(dia), Number(mes), a) ?? "inexistente";
  }
  if (!referencia) return "sem_ano";
  return ancorarAno(Number(dia), Number(mes), referencia) ?? "inexistente";
}

/** O ano aparece escrito numa data do texto (27/11/2023, 27-11-23, 27 de novembro de 2023, 11/2023). */
function anoEscritoNoTexto(texto: string, ano: number): boolean {
  const t = minusculo(String(texto ?? ""));
  const aa = String(ano % 100).padStart(2, "0");
  return [
    new RegExp(`(?<!\\d)\\d{1,2}\\s*[/.\\-]\\s*\\d{1,2}\\s*[/.\\-]\\s*(?:${ano}|${aa})(?!\\d)`),
    new RegExp(`(?<!\\d)\\d{1,2}\\s*/\\s*${ano}(?!\\d)`),
    new RegExp(`\\b(?:${NOMES_MESES})\\b\\s*(?:de\\s+|/\\s*)?${ano}(?!\\d)`),
  ].some((re) => re.test(t));
}

/**
 * Data que a IA leu do TEXTO: a IA chuta o ano quando a mensagem não diz ("27/11", "dia 27", "27.11", "27 de
 * novembro" já vieram 2023). Se o ano da data não está escrito numa data do texto, o dia/mês é ancorado na data da
 * mensagem (a mesma regra do "27/11", ancorarAno); com o ano escrito, ou sem referência, volta como veio.
 */
export function ancorarDataDaIA(data: string, texto: string, referencia: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(data ?? ""));
  if (!m || !/^\d{4}-\d{2}-\d{2}$/.test(String(referencia ?? ""))) return data;
  if (anoEscritoNoTexto(texto, Number(m[1]))) return data;
  return ancorarAno(Number(m[3]), Number(m[2]), referencia) ?? data;
}

export function extrairVencimento(
  texto: string,
  opcoes: { dataReferencia?: string } = {}
): { data: string | null; avisos: string[] } {
  const t = semAcento(String(texto ?? ""));
  const re =
    /\b(?:vencimento|vence|venc|pagar ate|ate|data)\b\.?(?:\s+(?:em|dia|de|do|no))?\s*[:=\-]?\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2})(?!\d)|(?![\d/]))/gi;
  const datas: string[] = [];
  const avisos: string[] = [];
  for (const m of t.matchAll(re)) {
    const iso = dataLida(m[1], m[2], m[3], opcoes.dataReferencia);
    if (iso === "sem_ano") continue; // sem a data da mensagem, data sem ano não vale
    if (iso === "inexistente") {
      avisos.push("leitor:data_inexistente");
      continue;
    }
    if (!datas.includes(iso)) datas.push(iso);
  }
  if (datas.length > 1) {
    avisos.push("leitor:varias_datas");
    return { data: null, avisos };
  }
  return { data: datas[0] ?? null, avisos };
}

// ------------------------------------------------------------------ parcelas (modo conservador)

export interface ParcelaLida {
  /** em reais; null = "restante" escrito com data e sem valor */
  valor: number | null;
  /** AAAA-MM-DD */
  data: string;
  /** a linha fala em restante, saldo, resto ou resta */
  restante: boolean;
  /** a data foi escrita sem ano (ancorada na data da mensagem) */
  semAno: boolean;
}

export interface ParcelasLidas {
  /** o texto tem palavra de parcelamento (entrada, restante, saldo, parcela, 1ª, em 2x, duas vezes...) */
  palavra: boolean;
  /** linhas a pagar com UMA data de verdade e UM valor em formato de dinheiro (ou restante sem valor), em ordem de data */
  parcelas: ParcelaLida[];
  /** em reais: o único total do texto; estrito = a linha é só o valor ou diz "total" */
  total: { valor: number; estrito: boolean } | null;
  /** em reais, sem repetir: valores em dinheiro que não são total nem parcela */
  sobra: number[];
  /** a primeira linha usada que não deu para conferir (número que não é dinheiro, dois valores, data ruim...) */
  duvida: string | null;
  /** a primeira linha que diz que já foi pago */
  jaPago: string | null;
  /** duas ou mais mensagens do lote com o seu próprio total */
  variosPedidos: boolean;
  /** em reais, sem repetir, na ordem: todos os valores em formato de dinheiro */
  valoresDinheiro: number[];
  /** linhas de parcela (as boas, as sem data e as duvidosas) */
  unidades: number;
  /** quantos valores em dinheiro o texto tem (com repetição) */
  ocorrencias: number;
}

const MESES: Record<string, number> = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
};
const NOMES_MESES = Object.keys(MESES).join("|");

function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d) + dias * DIA_MS).toISOString().slice(0, 10);
}

/** Minúsculas sem acento com o MESMO tamanho do texto (as posições valem nos dois). */
function minusculo(s: string): string {
  let r = "";
  for (const c of semAcento(s)) {
    const l = c.toLowerCase();
    r += l.length === c.length ? l : c;
  }
  return r;
}

const RE_PALAVRA_PARCELA = new RegExp(
  [
    "\\b(?:entrada|restante|saldo|resto|resta|parcelas?|parcelad[oa]s?|parc|sinal|metade)\\b",
    "(?<!\\d)\\d{1,2}\\s*[ªº°]",
    "(?<![\\d.,])\\d{1,2}\\s*x(?![a-z\\d])",
    "(?<!\\d)\\d{1,2}\\s+(?:vezes|parcelas)\\b",
    "\\b(?:duas|tres|quatro|cinco|seis|sete|oito|nove|dez|doze)\\s+(?:vezes|parcelas)\\b",
  ].join("|")
);
/** marca de linha de parcela: sem data, com uma destas e valor, a linha é parcela sem data (duvidosa) */
const RE_MARCA_PARCELA =
  /\b(?:entrada|restante|saldo|resto|resta|parcelas?|parc|sinal|metade)\b|(?<!\d)\d{1,2}\s*[ªº°]/;
const RE_PAGAR = /\b(?:pagar|pague|pagamento|pgto|pagto)\b/;
const RE_RESTANTE = /\b(?:restante|saldo|resto|resta)\b/;
const RE_TOTAL = /\btotal\b/;
const RE_SO_ROTULO =
  /^\s*(?:o\s+)?(?:valor(?:\s+total)?|total(?:\s+geral|\s+a\s+pagar|\s+do\s+servico)?)\s*[:=\-]?\s*$/;
const RE_JA_PAGO =
  /(?<!\b(?:ser|sera|sendo|a|pra|para)\s+)\b(?:paga|pago|pagas|pagos|paguei|pagamos|pagou|quitad[oa]s?)\b|\bja\s+(?:foi|foram)\b/;

const RE_HORAS = [/(?<!\d)\d{1,2}:\d{2}(?!\d)/g, /(?<![\d.,])\d{1,2}\s?h(?:\s?\d{2})?(?![a-z\d])/g];
const RE_PORCENTO = /(?<![\d.,])\d+(?:[.,]\d+)?\s*%/g;
/** "Parcela: 2/3", "Parc. 2/3", "Parcela nº 2/3", "Parcela - 2/3": sempre contagem */
const RE_CONTAGEM_ROTULADA =
  /\b(?:parcelas?|parc)\b\s*(?:\.\s*|:\s*|-\s*|n\s*[º°]\.?\s*)+(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/])/g;
/** "Parcela 2/3": contagem quando o 1º número não passa do 2º e nenhuma "Parcela dd/mm" do texto é data */
const RE_CONTAGEM_PARCELA = /\bparcelas?\s+(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/])/g;
const RE_CONTAGENS = [
  /(?<!\d)\d{1,2}\s+de\s+\d{1,2}(?!\d)/g, // "1 de 2"
  /(?<!\d)\d{1,2}\s*[ªº°]/g, // 1ª, 2º
  /(?<!\d)\d{1,2}a\s+(?=parcela|pagamento|vez)/g, // "2a parcela"
  /(?<![\d.,])\d{1,2}\s*x(?![a-z\d])/g, // 2x
  /(?<!\d)\d{1,2}\s+(?:vezes|parcelas?)\b/g, // "2 vezes", "3 parcelas"
  /\b(?:parcelas?|parc)\b\.?\s*(?:n\s*[º°]\.?\s*)?[:\-]?\s*\d{1,2}(?![\d/.,])/g, // "parcela 1"
];
/** fração de medida: n/m com unidade, ou 1/2, 1/4, 3/4, 3/8, 5/8, 7/16... (numerador ímpar menor) */
const RE_FRACAO_UNIDADE =
  /(?<![\d/.,])(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/])(?=\s*(?:"|''|pol\b|polegadas?\b|mm\b|cm\b))/g;
const RE_FRACAO = /(?<![\d/.,])(\d)\/(2|4|8|16|32|64)(?![\d/])/g;
const RE_DATA_ANO = /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?![\d/])/g;
const RE_DATA_SEM_ANO = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/g;
const RE_PREFIXO_DATA = /\b(?:dia|em|ate|vence|venc|vencimento|vcto|para|pra)\.?\s*$/;
const RE_DATA_MES = new RegExp(
  `(?<!\\d)(\\d{1,2})\\s+de\\s+(${NOMES_MESES})(?:\\s+de\\s+(\\d{4}))?\\b`,
  "g"
);
const RE_RELATIVA = /\b(depois\s+de\s+amanha|amanha|hoje|agora)\b/g;
const RE_DINHEIRO: Array<[RegExp, boolean]> = [
  [new RegExp(`(?<![\\d.,])r\\$\\s*(${NUM})(\\s*mil\\b)?`, "g"), false],
  [new RegExp(`(?<![\\d.,])(${NUM})\\s*reais?\\b`, "g"), false],
  [new RegExp(`(?<![\\d.,])(${NUM})\\s*mil\\b`, "g"), true],
  [/(?<![\d.,])((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})(?!\d|[.,]\d)/g, false],
];
const RE_ROTULADO = new RegExp(
  `\\b(?:valor\\s+total|valor|total)\\b\\s*[:=]?\\s*(${NUM})${NAO_DOCUMENTO}(\\s*mil\\b)?`
);

interface LinhaAnalisada {
  datas: Array<{ iso: string; semAno: boolean }>;
  /** data inexistente, ou data sem ano sem a data da mensagem */
  dataRuim: boolean;
  /** centavos, na ordem da linha */
  dinheiro: number[];
  /** "total 5170" / "valor 5170": número sem formato de dinheiro logo depois do rótulo (centavos) */
  rotulado: number | null;
  /** sobrou dígito fora de dinheiro, data, contagem, fração, hora e porcentagem */
  solto: boolean;
  soltoSemRotulo: boolean;
  /** a linha sem os valores, as datas e as contagens (para saber se é só o total) */
  resto: string;
  /** n/m que NÃO são data (fração ou contagem) e n/m que são data, escritos na linha */
  naoDatas: Array<{ dia: number; mes: number }>;
  diasMeses: Array<{ dia: number; mes: number }>;
}

function analisarLinha(
  t: string,
  ref: string | undefined,
  contagemComoData: boolean
): LinhaAnalisada {
  let livre = t;
  const cobrir = (m: RegExpMatchArray) => {
    livre = mascarar(livre, m.index!, m.index! + m[0].length);
  };
  const naoDatas: LinhaAnalisada["naoDatas"] = [];
  const diasMeses: LinhaAnalisada["diasMeses"] = [];
  for (const re of RE_HORAS) for (const m of livre.matchAll(re)) cobrir(m);
  for (const m of livre.matchAll(RE_PORCENTO)) cobrir(m);
  for (const m of livre.matchAll(RE_CONTAGEM_ROTULADA)) {
    naoDatas.push({ dia: Number(m[1]), mes: Number(m[2]) });
    cobrir(m);
  }
  for (const m of livre.matchAll(RE_CONTAGEM_PARCELA)) {
    if (contagemComoData || Number(m[1]) > Number(m[2])) continue;
    naoDatas.push({ dia: Number(m[1]), mes: Number(m[2]) });
    cobrir(m);
  }
  for (const re of RE_CONTAGENS) for (const m of livre.matchAll(re)) cobrir(m);
  for (const m of livre.matchAll(RE_FRACAO_UNIDADE)) {
    naoDatas.push({ dia: Number(m[1]), mes: Number(m[2]) });
    cobrir(m);
  }
  for (const m of livre.matchAll(RE_FRACAO)) {
    const n = Number(m[1]);
    if (n % 2 === 1 && n < Number(m[2])) {
      naoDatas.push({ dia: n, mes: Number(m[2]) });
      cobrir(m);
    }
  }

  const datas: LinhaAnalisada["datas"] = [];
  let dataRuim = false;
  const somar = (r: string, semAno: boolean) => {
    if (r === "sem_ano" || r === "inexistente") dataRuim = true;
    else if (!datas.some((x) => x.iso === r)) datas.push({ iso: r, semAno });
  };
  for (const m of livre.matchAll(RE_DATA_ANO)) {
    diasMeses.push({ dia: Number(m[1]), mes: Number(m[2]) });
    somar(dataLida(m[1], m[2], m[3], ref), false);
    cobrir(m);
  }
  for (const m of livre.matchAll(RE_DATA_SEM_ANO)) {
    if (m[1].length !== 2 && !RE_PREFIXO_DATA.test(t.slice(0, m.index!))) continue;
    diasMeses.push({ dia: Number(m[1]), mes: Number(m[2]) });
    somar(dataLida(m[1], m[2], undefined, ref), true);
    cobrir(m);
  }
  for (const m of livre.matchAll(RE_DATA_MES)) {
    const dia = Number(m[1]);
    const mes = MESES[m[2]];
    diasMeses.push({ dia, mes });
    const r = m[3]
      ? (dataValida(dia, mes, Number(m[3])) ?? "inexistente")
      : !ref
        ? "sem_ano"
        : (ancorarAno(dia, mes, ref) ?? "inexistente");
    somar(r, !m[3]);
    cobrir(m);
  }
  if (ref) {
    for (const m of livre.matchAll(RE_RELATIVA)) {
      const dias = m[1].startsWith("depois") ? 2 : m[1] === "amanha" ? 1 : 0;
      somar(somarDias(ref, dias), false);
    }
  }

  // dinheiro: os achados que não se sobrepõem, na ordem da linha
  const achados: Array<{ ini: number; fim: number; c: number }> = [];
  for (const [re, forcaMil] of RE_DINHEIRO) {
    for (const m of livre.matchAll(re)) {
      const c0 = lerNumero(m[1]);
      if (c0 === null) continue;
      const c = forcaMil || (m[2] !== undefined && /mil/.test(m[2])) ? c0 * 1000 : c0;
      if (c <= 0 || c >= 1_000_000_000) continue;
      achados.push({ ini: m.index!, fim: m.index! + m[0].length, c });
    }
  }
  achados.sort((a, b) => a.ini - b.ini || b.fim - b.ini - (a.fim - a.ini));
  const dinheiro: number[] = [];
  let ate = -1;
  for (const a of achados) {
    if (a.ini < ate) continue;
    dinheiro.push(a.c);
    ate = a.fim;
    livre = mascarar(livre, a.ini, a.fim);
  }

  let rotulado: number | null = null;
  let semRotulo = livre;
  const mr = RE_ROTULADO.exec(livre);
  if (mr) {
    const c0 = lerNumero(mr[1]);
    if (c0 !== null && c0 > 0) {
      rotulado = mr[2] ? c0 * 1000 : c0;
      semRotulo = mascarar(livre, mr.index, mr.index + mr[0].length);
    }
  }
  return {
    datas,
    dataRuim,
    dinheiro,
    rotulado,
    solto: /\d/.test(livre),
    soltoSemRotulo: /\d/.test(semRotulo),
    resto: livre,
    naoDatas,
    diasMeses,
  };
}

const RE_NUMERO_SOZINHO = new RegExp(`^\\s*(${NUM})\\s*$`);

/** A linha sem os valores só tem rótulo de valor ("R$ 5170,00", "Valor: R$ 5.170,00"). */
function soRotuloDeValor(resto: string): boolean {
  const s = resto
    .replace(/r\$/g, " ")
    .replace(/\b(?:valor|total|geral|de|do|da|no|na|o|a|e|reais|real|pagar|a pagar)\b/g, " ");
  return !/[a-z]/.test(s);
}

function trechoDaLinha(s: string): string {
  return s.replace(/\s+/g, " ").trim().slice(0, 80);
}

interface Varredura {
  linhas: Array<{ t: string; bruto: string; bloco: number; a: LinhaAnalisada | null }>;
  palavra: boolean;
}

/** O texto linha a linha: códigos, chaves e CPF/CNPJ mascarados; cada linha analisada (null = em branco). */
function varrer(texto: string, ref: string | undefined): Varredura {
  const mascarado = mascararPagamento(String(texto ?? ""));
  const sa = minusculo(mascarado);
  // "Parcela 27/11": se uma "Parcela dd/mm" do texto não pode ser contagem, as outras também são data
  const contagemComoData = [...sa.matchAll(RE_CONTAGEM_PARCELA)].some(
    (m) => Number(m[1]) > Number(m[2]) && Number(m[1]) <= 31
  );
  const brutos = mascarado.split("\n");
  let bloco = 0;
  const linhas = sa.split("\n").map((t, i) => {
    if (!t.trim()) {
      bloco++;
      return { t, bruto: brutos[i] ?? "", bloco, a: null };
    }
    return { t, bruto: brutos[i] ?? "", bloco, a: analisarLinha(t, ref, contagemComoData) };
  });
  return { linhas, palavra: RE_PALAVRA_PARCELA.test(sa) };
}

/**
 * Parcelas escritas no pedido, no modo conservador (regras do dono). Só é parcela a linha com UMA data de verdade
 * (dd/mm com ano; sem ano com o dia de 2 dígitos ou depois de "dia", "em", "até", "vence"...; "dd de mês"; hoje e
 * amanhã) e UM valor em formato de dinheiro (R$ antes, vírgula com 2 casas, "mil" ou "reais"), ou o "restante" com
 * data e sem valor. Fração de medida (3/4, 1/2 pol) e contagem de parcela (1/3, 2 de 3, Parcela: 2/3) nunca são data;
 * número solto (NF 1520, F 9000, placa) nunca é valor: a linha fica duvidosa. Linha que diz que já foi pago não é
 * parcela. O total é o valor de uma linha sem data (ou com "total"); dois totais diferentes sobram.
 */
export function extrairParcelas(
  texto: string,
  opcoes: { dataReferencia?: string } = {}
): ParcelasLidas {
  const ref = /^\d{4}-\d{2}-\d{2}$/.test(opcoes.dataReferencia ?? "")
    ? opcoes.dataReferencia
    : undefined;
  const v = varrer(texto, ref);
  const parcelas: Array<ParcelaLida & { linha: number }> = [];
  const totais: Array<{ c: number; estrito: boolean; bloco: number }> = [];
  const soltos: number[] = [];
  const todos: number[] = [];
  let duvida: string | null = null;
  let jaPago: string | null = null;
  let unidades = 0;
  let ocorrencias = 0;
  const duvidosa = (bruto: string) => {
    duvida ??= trechoDaLinha(bruto);
  };
  for (let i = 0; i < v.linhas.length; i++) {
    const { t, bruto, bloco, a } = v.linhas[i];
    if (!a) continue;
    const anterior = i > 0 ? v.linhas[i - 1] : null;
    const rotuloAntes = !!anterior?.a && RE_SO_ROTULO.test(anterior.t);
    todos.push(...a.dinheiro);
    ocorrencias += a.dinheiro.length;
    if (RE_JA_PAGO.test(t)) {
      jaPago ??= trechoDaLinha(bruto);
      continue;
    }
    if (RE_TOTAL.test(t) || rotuloAntes) {
      // "Total:" numa linha e o número sozinho na seguinte vale como "total 5170"
      const sozinho = rotuloAntes && !a.dinheiro.length ? RE_NUMERO_SOZINHO.exec(a.resto) : null;
      const rotulado = a.rotulado ?? (sozinho ? lerNumero(sozinho[1]) : null);
      const vals = a.dinheiro.length ? a.dinheiro : rotulado ? [rotulado] : [];
      const solto = a.dinheiro.length ? a.solto : sozinho ? false : a.soltoSemRotulo;
      if (!a.dinheiro.length && rotulado) ocorrencias++;
      if (vals.length === 1 && !solto && !a.dataRuim)
        totais.push({ c: vals[0], estrito: true, bloco });
      else if (vals.length > 0 || solto) duvidosa(bruto);
      continue;
    }
    const temData = a.datas.length > 0;
    if (!temData && !a.dataRuim) {
      if (a.dinheiro.length === 0) continue; // descrição, nome, projeto
      if (RE_MARCA_PARCELA.test(t)) {
        unidades++; // parcela sem data
        duvidosa(bruto);
      } else if (a.dinheiro.length === 1)
        totais.push({ c: a.dinheiro[0], estrito: !a.solto && soRotuloDeValor(a.resto), bloco });
      else soltos.push(...a.dinheiro);
      continue;
    }
    const restante = RE_RESTANTE.test(t);
    const marca = restante || RE_MARCA_PARCELA.test(t) || RE_PAGAR.test(t);
    if (a.dinheiro.length === 0 && !marca) continue; // data solta (dia do serviço, da emissão)
    unidades++;
    if (a.dataRuim || a.datas.length !== 1 || a.solto || a.dinheiro.length > 1) {
      duvidosa(bruto);
      continue;
    }
    const { iso, semAno } = a.datas[0];
    if (a.dinheiro.length === 1)
      parcelas.push({ valor: a.dinheiro[0] / 100, data: iso, restante, semAno, linha: i });
    else if (restante) parcelas.push({ valor: null, data: iso, restante: true, semAno, linha: i });
    else duvidosa(bruto); // "pagar dia 27/11" sem valor
  }
  parcelas.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : a.linha - b.linha));
  const distintos = [...new Set(totais.map((x) => x.c))];
  const total =
    distintos.length === 1
      ? {
          valor: distintos[0] / 100,
          estrito: totais.some((x) => x.c === distintos[0] && x.estrito),
        }
      : null;
  const sobra = [...new Set([...(distintos.length > 1 ? distintos : []), ...soltos])];
  return {
    palavra: v.palavra,
    parcelas: parcelas.map(({ valor, data, restante, semAno }) => ({
      valor,
      data,
      restante,
      semAno,
    })),
    total,
    sobra: sobra.map((c) => c / 100),
    duvida,
    jaPago,
    variosPedidos: new Set(totais.map((x) => x.bloco)).size > 1,
    valoresDinheiro: [...new Set(todos)].map((c) => c / 100),
    unidades,
    ocorrencias,
  };
}

/**
 * A data AAAA-MM-DD que a IA leu só aparece no texto como fração de medida (3/4) ou contagem de parcela (2/3), e
 * nunca como data: não é data.
 */
export function dataDaIAEhFracaoOuContagem(data: string, texto: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(data ?? ""));
  if (!m) return false;
  const dia = Number(m[3]);
  const mes = Number(m[2]);
  const v = varrer(String(texto ?? ""), undefined);
  const igual = (x: { dia: number; mes: number }) => x.dia === dia && x.mes === mes;
  const linhas = v.linhas.filter((l) => l.a);
  return (
    linhas.some((l) => l.a!.naoDatas.some(igual)) && !linhas.some((l) => l.a!.diasMeses.some(igual))
  );
}

// ------------------------------------------------------------------ pressão e conta nova (B.7)

const PRESSAO = [
  "urgente",
  "urgencia",
  "com urgencia",
  "imediato",
  "imediatamente",
  "sem falta",
  "o quanto antes",
  "nao pode atrasar",
  "ultimo dia",
  "sigilo",
  "nao comente",
  "nao avise",
];
const CONTA_NOVA = [
  "conta nova",
  "nova conta",
  "chave nova",
  "nova chave",
  "mudei a chave",
  "troquei a chave",
  "troquei de conta",
  "mudou a conta",
  "outra conta",
];

function primeiraExpressao(texto: string, lista: string[]): string | null {
  const t = semAcento(texto).toLowerCase();
  let melhor: { ini: number; fim: number } | null = null;
  for (const e of lista) {
    const re = new RegExp(`(?<![a-z0-9])${e.replace(/ /g, "\\s+")}(?![a-z0-9])`, "g");
    const m = re.exec(t);
    if (m && (!melhor || m.index < melhor.ini))
      melhor = { ini: m.index, fim: m.index + m[0].length };
  }
  return melhor ? texto.slice(melhor.ini, melhor.fim) : null;
}

export function palavrasDePressao(texto: string): {
  pressao: string | null;
  contaNova: string | null;
} {
  const t = String(texto ?? "");
  return { pressao: primeiraExpressao(t, PRESSAO), contaNova: primeiraExpressao(t, CONTA_NOVA) };
}

// ------------------------------------------------------------------ combinação (B.4)

export interface PedidoLido {
  copiaECola: PixCopiaECola | null;
  linhaDigitavel: LinhaDigitavel | null;
  /** copia e cola válido primeiro, depois as do texto comum, sem repetir, sem o documento ignorado */
  chaves: ChavePix[];
  /** CPF/CNPJ do texto (sem os ignorados) */
  documentos: string[];
  documentoFavorecido: string | null;
  nome: string | null;
  /** em reais; null = sem valor */
  valor: number | null;
  valorCodigo: number | null;
  /** valores do texto comum, em reais */
  valoresTexto: number[];
  /** as parcelas escritas no texto, no modo conservador (extrairParcelas, com a data de referência) */
  parcelamento: ParcelasLidas;
  vencimento: string | null;
  forma: "pix" | "boleto" | null;
  pressao: string | null;
  contaNova: string | null;
  /** códigos da §7.10 (pix_e_boleto, varias_chaves, ...) e "leitor:*" para os do leitor */
  avisos: string[];
  /** sinal de pedido (§7.1): valor, chave, copia e cola ou linha digitável (inclusive os inválidos) */
  sinal: boolean;
}

export function lerPedidoTexto(
  texto: string,
  opcoes: {
    documentosIgnorados?: string[];
    /** AAAA-MM-DD da mensagem (Brasília): ancora a data sem ano; sem ela, data sem ano não vale */
    dataReferencia?: string;
  } = {}
): PedidoLido {
  const original = String(texto ?? "");
  const ignorados = new Set(
    (opcoes.documentosIgnorados ?? []).map((d) => soDigitos(d)).filter(Boolean)
  );
  const avisos: string[] = [];

  const copia = lerPixCopiaECola(original);
  const linha = lerLinhaDigitavel(original);
  if (copia && !copia.ok) avisos.push("codigo_pix_invalido");
  if (linha && !linha.ok) avisos.push("linha_digitavel_invalida");
  const copiaOk = copia && copia.ok ? copia : null;
  const linhaOk = linha && linha.ok ? linha : null;

  let comum = original;
  if (copia) comum = mascarar(comum, copia.inicio, copia.fim);
  if (linha) comum = mascarar(comum, linha.inicio, linha.fim);

  // chaves: a do copia e cola primeiro, depois as do texto comum
  const chaves: ChavePix[] = [];
  const vistas = new Set<string>();
  const empurrar = (c: ChavePix) => {
    if ((c.tipo === "cpf" || c.tipo === "cnpj") && ignorados.has(c.normalizada)) return;
    const id = `${c.tipo}:${c.normalizada}`;
    if (vistas.has(id)) return;
    vistas.add(id);
    chaves.push(c);
  };
  if (copiaOk && copiaOk.chave && copiaOk.tipoChave) {
    const tipo = copiaOk.tipoChave;
    const normal =
      tipo === "email" || tipo === "aleatoria"
        ? copiaOk.chave.toLowerCase()
        : tipo === "telefone"
          ? "+55" + soDigitos(copiaOk.chave).replace(/^55(?=\d{10,11}$)/, "")
          : soDigitos(copiaOk.chave);
    empurrar({
      tipo,
      chave: copiaOk.chave,
      normalizada: normal,
      inicio: copiaOk.inicio,
      fim: copiaOk.fim,
      avisos: [],
    });
  }
  for (const c of extrairChavesPix(comum)) empurrar(c);
  for (const c of chaves)
    for (const a of c.avisos) if (!avisos.includes("leitor:" + a)) avisos.push("leitor:" + a);
  if (chaves.length > 1) avisos.push("varias_chaves");

  // documentos
  const documentos = extrairDocumentos(comum).filter((d) => !ignorados.has(d));
  const docsDoFavorecido = new Set(documentos);
  for (const c of chaves)
    if (c.tipo === "cpf" || c.tipo === "cnpj") docsDoFavorecido.add(c.normalizada);
  let documentoFavorecido: string | null = null;
  if (docsDoFavorecido.size === 1) documentoFavorecido = [...docsDoFavorecido][0];
  else if (docsDoFavorecido.size > 1) avisos.push("documento_ambiguo");

  // valor
  const valoresTexto = extrairValores(comum).map((c) => c / 100);
  const distintosTexto = [...new Set(valoresTexto)];
  const vc = copiaOk?.valor ?? null;
  const vl = linhaOk?.valor ?? null;
  let valorCodigo: number | null = null;
  let valor: number | null = null;
  if (vc !== null && vl !== null) {
    if (Math.abs(vc - vl) < 0.005) valorCodigo = vc;
    else valorCodigo = null;
  } else valorCodigo = vc ?? vl;
  if (vc !== null && vl !== null && valorCodigo === null) {
    valor = null; // os dois códigos com valores diferentes: nenhum
  } else if (valorCodigo !== null) {
    valor = valorCodigo;
    if (distintosTexto.some((v) => Math.abs(v - valorCodigo!) >= 0.005)) {
      avisos.push("valor_texto_diferente_codigo");
    }
  } else if (distintosTexto.length === 1) valor = distintosTexto[0];
  else if (distintosTexto.length > 1) avisos.push("varios_valores");

  // forma
  let forma: "pix" | "boleto" | null = null;
  const temPix = !!copiaOk || chaves.length > 0;
  const temBoleto = !!linhaOk;
  if (temPix && temBoleto) avisos.push("pix_e_boleto");
  else if (temPix) forma = "pix";
  else if (temBoleto) forma = "boleto";

  const venc = extrairVencimento(comum, { dataReferencia: opcoes.dataReferencia });
  for (const a of venc.avisos) avisos.push(a);
  const vencimento = linhaOk?.vencimento ?? venc.data;

  const nome = extrairNomeFavorecido(comum) ?? (copiaOk?.nome ? copiaOk.nome : null);
  const { pressao, contaNova } = palavrasDePressao(original);

  // "Pagar 2k pro pedreiro", "R$ 1 500,00": a IA lê (o leitor comum não), então também é sinal de pedido
  const sinal =
    !!copia ||
    !!linha ||
    chaves.length > 0 ||
    extrairValores(comum).length > 0 ||
    /r\$|\d\s*(?:k|mil)\b/i.test(semAcento(comum));
  const parcelamento = extrairParcelas(comum, { dataReferencia: opcoes.dataReferencia });

  return {
    copiaECola: copia,
    linhaDigitavel: linha,
    chaves,
    documentos,
    documentoFavorecido,
    nome,
    valor,
    valorCodigo,
    valoresTexto,
    parcelamento,
    vencimento,
    forma,
    pressao,
    contaNova,
    avisos,
    sinal,
  };
}
