/**
 * valor-pedido — confere o valor que a IA leu de um pedido escrito (§7.4, revisão de 07/12/2026).
 * A IA diz COMO a mensagem fala do valor (escrito, conta, parte, documento inteiro, não diz); o código só aceita o
 * valor que acha escrito na mensagem, fora de chave PIX, CPF/CNPJ e códigos. Puro: sem rede, sem Deno.
 */
import { semAcento } from "../_shared/financeiro/pix-boleto.ts";
import { taparPagamento } from "../_shared/financeiro/pedido-texto.ts";

export const COMO_VALOR = ["escrito", "conta", "parte", "documento_inteiro", "nao_diz"] as const;
export type ComoValor = (typeof COMO_VALOR)[number];
export const OPERACOES_CONTA = ["nenhuma", "soma", "multiplicacao", "porcentagem"] as const;
export type OperacaoConta = (typeof OPERACOES_CONTA)[number];

export interface ValorPedido {
  como: ComoValor;
  /** em reais; só com `escrito` e `conta` */
  valor: number | null;
  /** o pedaço exato da mensagem onde o valor (ou a conta) está */
  trecho: string | null;
  conta_operacao: OperacaoConta;
  /** os números escritos da conta, na ordem (porcentagem: o percentual e a base) */
  conta_numeros: number[];
}

export type Conferencia =
  /** valor conferido; `numeros` = os números da mensagem que ele explica, em centavos */
  | { tipo: "valor"; valor: number; calculado: boolean; numeros: number[]; dinheiro: boolean }
  /** `trecho` só quando está na mensagem e fora de chave, CPF/CNPJ e códigos; senão null */
  | { tipo: "parte"; trecho: string | null }
  | { tipo: "documento" }
  | { tipo: "nao_conferido"; valorIA: number | null };

const LIMITE_CENTAVOS = 1_000_000_000; // R$ 10.000.000,00

// ------------------------------------------------------------------ números do trecho

const PALAVRAS: Record<string, number> = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  treze: 13,
  catorze: 14,
  quatorze: 14,
  quinze: 15,
  dezesseis: 16,
  dezasseis: 16,
  dezessete: 17,
  dezassete: 17,
  dezoito: 18,
  dezenove: 19,
  dezanove: 19,
  vinte: 20,
  trinta: 30,
  quarenta: 40,
  cinquenta: 50,
  cincoenta: 50,
  sessenta: 60,
  setenta: 70,
  oitenta: 80,
  noventa: 90,
  cem: 100,
  cento: 100,
  duzentos: 200,
  duzentas: 200,
  trezentos: 300,
  trezentas: 300,
  quatrocentos: 400,
  quatrocentas: 400,
  quinhentos: 500,
  quinhentas: 500,
  seiscentos: 600,
  seiscentas: 600,
  setecentos: 700,
  setecentas: 700,
  oitocentos: 800,
  oitocentas: 800,
  novecentos: 900,
  novecentas: 900,
};
const PALAVRA_NUM = `(?:${Object.keys(PALAVRAS)
  .sort((x, y) => y.length - x.length)
  .join("|")})\\b`;

/** As leituras possíveis de um número escrito com algarismos, em centavos (reais × 100, sem o "mil"). */
function leiturasDoNumero(bruto: string): number[] {
  const t = bruto.trim();
  const out = new Set<number>();
  const pega = (inteiro: string, dec: string) => {
    if (!/^\d+$/.test(inteiro) || inteiro.length > 9) return;
    const c = Number(inteiro) * 100 + Number((dec || "").padEnd(2, "0").slice(0, 2) || "0");
    if (c > 0 && c < LIMITE_CENTAVOS) out.add(c);
  };
  let m: RegExpExecArray | null;
  // brasileiro: milhar com ponto (ou espaço, só com centavos), centavos com vírgula
  if ((m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(t)))
    pega(m[1].replace(/\./g, ""), m[2] ?? "");
  if ((m = /^(\d{1,3}(?: \d{3})+),(\d{1,2})$/.exec(t))) pega(m[1].replace(/ /g, ""), m[2]);
  // americano: milhar com vírgula, centavos com ponto ("2,500", "1,500.00", "350.5")
  if ((m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(t)))
    pega(m[1].replace(/,/g, ""), m[2] ?? "");
  // milhar com ponto e centavos com ponto ("1.500.00")
  if ((m = /^(\d{1,3}(?:\.\d{3})+)\.(\d{2})$/.exec(t))) pega(m[1].replace(/\./g, ""), m[2]);
  return [...out];
}

/** centena (3) > dezena (2) > dez a dezenove (1) > unidade (0) */
const classeDaPalavra = (v: number) => (v >= 100 ? 3 : v >= 20 ? 2 : v >= 10 ? 1 : 0);

/**
 * Soma de palavras na ordem certa e ligadas por "e" ("cento e vinte e cinco"); null se não for um número só
 * ("dois e cinquenta", "um e cinquenta" e "dezesseis e um" não são).
 */
function somaDePalavras(s: string): number | null {
  const partes = s.trim().split(/\s+e\s+/);
  let total = 0;
  let anterior = 4;
  for (const p of partes) {
    if (!(p in PALAVRAS)) return null;
    const v = PALAVRAS[p];
    const c = classeDaPalavra(v);
    if (c >= anterior || anterior === 1 || (p === "cem" && partes.length > 1)) return null;
    total += v;
    anterior = c;
  }
  return partes.length ? total : null;
}

/**
 * dinheiro: escrito como dinheiro (R$ antes, "reais" depois, centavos com 2 casas, "mil"/"k", extenso com "reais");
 * identificador: número de nota, pedido, placa, protocolo... ou com zero à esquerda ("000.012.345"): nunca é valor;
 * medida: seguido de unidade ou de quantidade ("2,5 mm", "10 mil km", "3 diárias", "100 sacos", "15 dias");
 * inteiro: qualquer outro número ("Restante 1500", "1.500").
 */
export type FormatoNumero = "dinheiro" | "identificador" | "medida" | "inteiro";

export interface NumeroEscrito {
  /** as leituras possíveis, em centavos */
  valores: number[];
  /** escrito como porcentagem ("50%", "10 por cento"): nunca é valor nem base */
  percentual: boolean;
  formato: FormatoNumero;
  /** onde está no texto lido (o número inteiro, com "mil", "k" e "%") */
  ini: number;
  fim: number;
}

const ANTES_IDENTIFICADOR =
  /(?:^|[^a-z])(?:nf|nfe|nf-e|nfse|nfs-e|nota|nota fiscal|danfe|cupom|n|nro|numero|num|pedido|ped|placa|ref|referencia|protocolo|codigo|cod|cotacao|contrato|processo|item|lote|matricula|apto|casa|o\.s\.?|chamado|ticket)[^\S\n]*[.:#º°-]*[^\S\n]*$/;
const DEPOIS_MEDIDA =
  /^[^\S\n]*(?:mm2|mm²|mm|cm|km|m2|m²|m3|m³|m|kg|ml|lt|l|t|ton|toneladas?|un|und|unid|unidades?|pc|pcs|pecas?|kwh|kw|kva|metros?|litros?|quilos?|horas?|h|g|w|v|dias?|diarias?|noites?|semanas?|meses|sacos?|x|vezes|pessoas?|watts?|volts?|amperes?|k|kelvin)(?![a-z0-9])/;
const ANTES_PAGAMENTO =
  /(?:r\$|pagar|paga|pague|pagamento|pgto|valor|total|pix|restante|saldo|entrada|sinal|falta|custa|custou|ficou|deu)[^\S\n]*(?:de[^\S\n]+)?$/;

function formatoDe(
  orig: string,
  ini: number,
  fim: number,
  numero: string | null,
  extras: { mil: boolean; palavras: boolean; completo: boolean }
): FormatoNumero {
  const antes = orig.slice(Math.max(0, ini - 24), ini);
  const depois = orig.slice(fim, fim + 16);
  const reaisDepois = /^[^\S\n]*(?:reais|real)\b/.test(depois);
  const rsAntes = /r\$[^\S\n]*$/.test(antes);
  if (numero !== null && /^0\d{2,}/.test(numero.replace(/[.,\s]/g, ""))) return "identificador";
  if (numero !== null && !rsAntes && ANTES_IDENTIFICADOR.test(antes) && !/[.,]\d{2}$/.test(numero))
    return "identificador";
  // R$ antes ou "reais" depois: dinheiro, seja qual for a palavra seguinte ("R$ 500,00 dia 10", "à vista")
  if (rsAntes || reaisDepois) return "dinheiro";
  // unidade ou quantidade depois, ou dimensão ("0,80 x 2,10": o número depois do "x" também é medida)
  if (DEPOIS_MEDIDA.test(depois) || /[x×][^\S\n]*$/.test(antes)) return "medida";
  // "15.12", "10.12": data (dia e mês), não dinheiro
  if (numero !== null && /^\d{1,2}\.\d{2}$/.test(numero)) {
    const [d, m] = numero.split(".").map(Number);
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) return "inteiro";
  }
  if (
    numero !== null &&
    /^(?:\d{1,3}(?:[.,]\d{3})+|\d+)[.,]\d{2}$/.test(numero) &&
    !/^0[.,]/.test(numero)
  )
    return "dinheiro";
  if (extras.mil && (numero !== null || extras.completo)) return "dinheiro";
  // por extenso sem "reais" ("pagar uma nota", "pagar quinhentos"): pode ser artigo ou quantidade
  void ANTES_PAGAMENTO;
  return "inteiro";
}

/**
 * Os números que um texto escreve, um por ocorrência, com a posição e o formato (a conta não usa duas vezes o que
 * está escrito uma vez; o trecho da IA só vale com números inteiros dentro dele): algarismos em qualquer formato
 * comum, com "mil"/"k" ("1,5 mil", "2mil", "1,5k", "2 mil e 500", "2 mil 500") e por extenso na ordem certa
 * ("mil e 500", "dois mil e 500", "dois mil quinhentos e cinquenta", "cento e vinte reais e cinquenta centavos").
 * Algarismo e palavra só se juntam em volta de "mil", nunca através de uma quebra de linha; fora disso nunca se
 * somam ("3 cinquenta" são dois números). Milhar com espaço não é lido ("dia 10 350,00" são dois números).
 */
export function lerNumerosDoTrecho(trecho: string): NumeroEscrito[] {
  const orig = semAcento(String(trecho ?? "")).toLowerCase();
  let t = orig;
  const out: NumeroEscrito[] = [];
  const tapar = (ini: number, fim: number) => {
    t = t.slice(0, ini) + "\u0000".repeat(fim - ini) + t.slice(fim);
  };
  const posicao = (m: RegExpMatchArray) => {
    const ini = m.index! + (m[0].length - m[0].trimStart().length);
    return { ini, fim: m.index! + m[0].trimEnd().length };
  };
  const S = "[^\\S\\n]"; // espaço sem quebra de linha
  const PALAVRAS_E = `${PALAVRA_NUM}(?:${S}+e${S}+${PALAVRA_NUM})*`;
  // depois do "mil": "e" + até 3 algarismos ou palavras; sem "e", só 3 algarismos ("2 mil 500") ou palavras
  const DEPOIS_DO_MIL = `(?:${S}+e${S}+(\\d{1,3}(?![\\d.,]*\\d)|${PALAVRAS_E})|${S}+(\\d{3}(?![\\d.,]*\\d)|${PALAVRAS_E}))?`;
  const PCT = `(${S}*(?:%|por${S}*cento\\b))?`;
  const depoisDoMil = (a?: string, b?: string) => {
    const s = a ?? b;
    return !s ? 0 : /^\d/.test(s) ? Number(s) : (somaDePalavras(s) ?? Number.NaN);
  };

  // 1) "mil" sem algarismo antes: "mil e 500", "dois mil e 500", "dois mil quinhentos e cinquenta"
  const reMilPalavras = new RegExp(
    `(?<![\\d#\\u0000]${S}*)(?<![a-z])(?:(${PALAVRAS_E})${S}+)?\\bmil\\b${DEPOIS_DO_MIL}${PCT}`,
    "g"
  );
  for (const m of [...t.matchAll(reMilPalavras)]) {
    const antes = m[1] ? somaDePalavras(m[1]) : 1;
    const depois = depoisDoMil(m[2], m[3]);
    if (antes === null || Number.isNaN(depois)) continue;
    const c = Math.round((antes * 1000 + depois) * 100);
    const pos = posicao(m);
    const completo = !!m[1] || !!m[2] || !!m[3];
    if (c > 0 && c < LIMITE_CENTAVOS)
      out.push({
        valores: [c],
        percentual: !!m[4],
        formato: formatoDe(orig, pos.ini, pos.fim, null, { mil: true, palavras: true, completo }),
        ...pos,
      });
    tapar(m.index!, m.index! + m[0].length);
  }

  // 2) algarismos com ponto e vírgula, com "mil"/"k" depois ("1,5 mil", "2 mil e 500", "1,5k")
  const reNumero = new RegExp(
    `(?<![\\d#\\u0000])(\\d[\\d.,]*\\d|\\d)(?![\\d#\\u0000])(?:${S}*(k|mil)\\b${DEPOIS_DO_MIL})?${PCT}`,
    "g"
  );
  for (const m of [...t.matchAll(reNumero)]) {
    const base = leiturasDoNumero(m[1]);
    // "k" só multiplica número menor que mil ("1,5k", "15k"); "6500K" é temperatura de cor
    const kDeMedida = m[2] === "k" && base.every((c) => c >= 100000);
    const fator = m[2] && !kDeMedida ? 1000 : 1;
    const extra = fator > 1 ? depoisDoMil(m[3], m[4]) : 0;
    const valores = Number.isNaN(extra)
      ? []
      : [
          ...new Set(
            base.map((c) => c * fator + extra * 100).filter((c) => c > 0 && c < LIMITE_CENTAVOS)
          ),
        ];
    const pos = posicao(m);
    out.push({
      valores,
      percentual: !!m[5],
      formato: kDeMedida
        ? "medida"
        : formatoDe(orig, pos.ini, pos.fim, m[1], { mil: !!m[2], palavras: false, completo: true }),
      ...pos,
    });
    tapar(m.index!, m.index! + m[0].length);
  }
  // 3) por extenso, sem "mil" e sem algarismos no meio
  const reExtenso = new RegExp(
    `\\b(${PALAVRAS_E})(?:${S}+(?:reais|real)${S}+e${S}+(${PALAVRAS_E})${S}+centavos)?${PCT}`,
    "g"
  );
  for (const m of t.matchAll(reExtenso)) {
    const reais = somaDePalavras(m[1]);
    if (reais === null) continue;
    let centavos = Math.round(reais * 100);
    if (m[2]) {
      const c = somaDePalavras(m[2]);
      if (c === null || c >= 100) continue;
      centavos += c;
    }
    const pos = posicao(m);
    if (centavos > 0 && centavos < LIMITE_CENTAVOS)
      out.push({
        valores: [centavos],
        percentual: !!m[3],
        formato: m[2]
          ? "dinheiro"
          : formatoDe(orig, pos.ini, pos.fim, null, {
              mil: false,
              palavras: true,
              completo: false,
            }),
        ...pos,
      });
  }
  return out.sort((a, b) => a.ini - b.ini);
}

/** Todos os valores que um trecho escreve, em centavos, sem repetir (sem os percentuais). */
export function lerValoresDoTrecho(trecho: string): number[] {
  const out = new Set<number>();
  for (const n of lerNumerosDoTrecho(trecho))
    if (!n.percentual) for (const v of n.valores) out.add(v);
  return [...out];
}

// ------------------------------------------------------------------ conferência

const normalizar = (s: string) =>
  semAcento(String(s ?? ""))
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** a mensagem sem chave PIX, CPF/CNPJ e códigos (tapados com "#"), com as quebras de linha */
function tapadaComLinhas(mensagem: string): string {
  return semAcento(taparPagamento(String(mensagem ?? ""))).toLowerCase();
}

/**
 * Os números escritos como DINHEIRO na mensagem (fora de chave, CPF/CNPJ e códigos), um por ocorrência, com as
 * leituras em centavos: é o que impede um documento de passar na frente de um valor escrito e o que denuncia a IA
 * que escolheu um número que não é dinheiro.
 */
export function dinheiroEscrito(mensagem: string): number[][] {
  return lerNumerosDoTrecho(tapadaComLinhas(mensagem))
    .filter((o) => !o.percentual && o.formato === "dinheiro" && o.valores.length > 0)
    .map((o) => o.valores);
}

/**
 * Onde o trecho está na mensagem (todas as vezes) e a mensagem já sem chave PIX, CPF/CNPJ e códigos, no mesmo
 * tamanho; null se o trecho não está na mensagem.
 */
function localizar(
  mensagem: string,
  trecho: string
): { tapada: string; inicios: number[]; tamanho: number } | null {
  const nt = normalizar(trecho);
  if (!nt || nt.length > 400) return null;
  const nOrig = normalizar(mensagem);
  const tapada = normalizar(taparPagamento(mensagem));
  if (nOrig.length !== tapada.length) return null;
  const inicios: number[] = [];
  for (let i = nOrig.indexOf(nt); i >= 0; i = nOrig.indexOf(nt, i + 1)) inicios.push(i);
  return inicios.length ? { tapada, inicios, tamanho: nt.length } : null;
}

/** Cada número da conta casado com uma ocorrência diferente (um escrito uma vez só pode ser usado uma vez). */
function casarComOcorrencias(nums: number[], ocorrencias: NumeroEscrito[]): boolean {
  const usado = new Array(ocorrencias.length).fill(false);
  const tenta = (k: number): boolean => {
    if (k === nums.length) return true;
    for (let i = 0; i < ocorrencias.length; i++) {
      if (usado[i] || !ocorrencias[i].valores.includes(nums[k])) continue;
      usado[i] = true;
      if (tenta(k + 1)) return true;
      usado[i] = false;
    }
    return false;
  };
  return tenta(0);
}

export function conferirValorPedido(mensagem: string, vp: ValorPedido): Conferencia {
  if (vp.como === "parte") {
    // o trecho só vai ao grupo se está na mensagem e fora de chave, CPF/CNPJ e códigos
    const loc = vp.trecho ? localizar(mensagem, vp.trecho) : null;
    const limpo =
      !!loc && loc.inicios.some((i) => !loc.tapada.slice(i, i + loc.tamanho).includes("#"));
    return { tipo: "parte", trecho: limpo ? vp.trecho : null };
  }
  if (vp.como === "documento_inteiro" || vp.como === "nao_diz") return { tipo: "documento" };
  const naoConferido: Conferencia = { tipo: "nao_conferido", valorIA: vp.valor };
  if (vp.valor === null || !(vp.valor > 0 && vp.valor < 10_000_000) || !vp.trecho)
    return naoConferido;
  const loc = localizar(mensagem, vp.trecho);
  if (!loc) return naoConferido;
  const alvo = Math.round(vp.valor * 100);
  const nums = vp.conta_numeros.map((n) => Math.round(n * 100));
  // os números da mensagem inteira: só vale o que fica INTEIRO dentro do trecho (trecho que corta um número, os
  // centavos, o "%" ou o "mil" não confere); número de nota, pedido, placa... nunca é valor
  const todas = lerNumerosDoTrecho(loc.tapada).filter((o) => o.formato !== "identificador");
  for (const i of loc.inicios) {
    const dentro = todas.filter((o) => o.ini >= i && o.fim <= i + loc.tamanho);
    const valores = dentro.filter((o) => !o.percentual);
    if (vp.como === "escrito") {
      const achados = valores.filter((o) => o.valores.includes(alvo));
      if (achados.length)
        return {
          tipo: "valor",
          valor: alvo / 100,
          calculado: false,
          numeros: [alvo],
          dinheiro: achados.some((o) => o.formato === "dinheiro"),
        };
      continue;
    }
    // conta: cada número numa ocorrência diferente do trecho
    if (nums.length < 2 || nums.length > 10 || nums.some((n) => !(n > 0))) return naoConferido;
    let resultado: number;
    if (vp.conta_operacao === "soma" || vp.conta_operacao === "multiplicacao") {
      if (!casarComOcorrencias(nums, valores)) continue;
      resultado =
        vp.conta_operacao === "soma"
          ? nums.reduce((s, n) => s + n, 0)
          : Math.round(nums.reduce((p, n) => p * (n / 100), 1) * 100);
    } else if (vp.conta_operacao === "porcentagem") {
      if (nums.length !== 2) return naoConferido;
      const [pct, base] = nums;
      const percentuais = dentro.filter((o) => o.percentual);
      if (!casarComOcorrencias([pct], percentuais) || !casarComOcorrencias([base], valores))
        continue;
      resultado = Math.round((base * pct) / 10000);
    } else return naoConferido;
    if (Math.abs(resultado - alvo) <= 1)
      return { tipo: "valor", valor: alvo / 100, calculado: true, numeros: nums, dinheiro: true };
  }
  return naoConferido;
}
