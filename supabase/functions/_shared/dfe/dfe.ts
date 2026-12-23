/**
 * Consulta de documentos fiscais emitidos contra o CNPJ (NFeDistribuicaoDFe, Ambiente Nacional).
 *
 * É CONSULTA: não declara nem manifesta nada. Sem a manifestação do destinatário a Receita
 * devolve só o resumo da nota (chave, emitente, valor, data), que é o que a conferência
 * pagamento x nota precisa.
 *
 * Este arquivo não fala com a rede nem com o banco: só monta o pedido e lê a resposta.
 */

/** A Receita bloqueia por 1 h o CNPJ que consulta sem haver documento novo (rejeição 656). */
export const ESPERA_MINUTOS = 60;
export const MAX_LOTES_POR_CHAMADA = 20;

/** Quantos lotes esta chamada pode buscar: o pedido da tela, entre 1 e o máximo. */
export function limiteDeLotes(pedido: unknown): number {
  const n = Math.trunc(Number(pedido));
  return n >= 1 ? Math.min(n, MAX_LOTES_POR_CHAMADA) : MAX_LOTES_POR_CHAMADA;
}

const CODIGO_UF: Record<string, string> = {
  RO: "11",
  AC: "12",
  AM: "13",
  RR: "14",
  PA: "15",
  AP: "16",
  TO: "17",
  MA: "21",
  PI: "22",
  CE: "23",
  RN: "24",
  PB: "25",
  PE: "26",
  AL: "27",
  SE: "28",
  BA: "29",
  MG: "31",
  ES: "32",
  RJ: "33",
  SP: "35",
  PR: "41",
  SC: "42",
  RS: "43",
  MS: "50",
  MT: "51",
  GO: "52",
  DF: "53",
};

const NOMES_UF: Record<string, string> = {
  "minas gerais": "MG",
  "sao paulo": "SP",
  goias: "GO",
  "mato grosso": "MT",
  "rio de janeiro": "RJ",
  "espirito santo": "ES",
  bahia: "BA",
  parana: "PR",
  "santa catarina": "SC",
  "rio grande do sul": "RS",
  "distrito federal": "DF",
  "mato grosso do sul": "MS",
  tocantins: "TO",
};

/** "MG", "mg" ou "Minas Gerais" → "31". Devolve null se não reconhecer. */
export function codigoDaUf(estado: string | null | undefined): string | null {
  const bruto = String(estado ?? "").trim();
  if (!bruto) return null;
  const sigla =
    bruto.length === 2
      ? bruto.toUpperCase()
      : NOMES_UF[
          bruto
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
        ];
  return (sigla && CODIGO_UF[sigla]) || null;
}

export const soDigitos = (t: unknown) => String(t ?? "").replace(/\D/g, "");
export const nsu15 = (nsu: unknown) => soDigitos(nsu).padStart(15, "0").slice(-15);

export function montarEnvelope(p: { cnpj: string; cUF: string; ultNSU: string }): string {
  const cnpj = soDigitos(p.cnpj);
  if (cnpj.length !== 14) throw new Error("CNPJ da empresa inválido");
  if (!/^\d{2}$/.test(p.cUF)) throw new Error("UF da empresa inválida");
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>' +
    '<nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDadosMsg>' +
    '<distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">' +
    `<tpAmb>1</tpAmb><cUFAutor>${p.cUF}</cUFAutor><CNPJ>${cnpj}</CNPJ>` +
    `<distNSU><ultNSU>${nsu15(p.ultNSU)}</ultNSU></distNSU>` +
    "</distDFeInt></nfeDadosMsg></nfeDistDFeInteresse></soap12:Body></soap12:Envelope>"
  );
}

/** Conteúdo da primeira tag com esse nome (ignora prefixo de namespace). */
export function tag(xml: string, nome: string): string | null {
  const m = new RegExp(
    `<(?:[\\w-]+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${nome}>`
  ).exec(xml);
  return m ? desescapar(m[1].trim()) : null;
}

function desescapar(t: string): string {
  return t
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export interface DocumentoCompactado {
  nsu: string;
  schema: string;
  conteudo: string; // base64 de gzip
}

export interface RespostaDfe {
  cStat: string;
  xMotivo: string;
  ultNSU: string;
  maxNSU: string;
  documentos: DocumentoCompactado[];
}

export function lerResposta(xml: string): RespostaDfe {
  const cStat = tag(xml, "cStat");
  if (!cStat) throw new Error("Resposta da Receita sem código de situação");
  const documentos: DocumentoCompactado[] = [];
  const re = /<(?:[\w-]+:)?docZip\s+([^>]*)>([^<]*)<\/(?:[\w-]+:)?docZip>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const nsu = /NSU="(\d+)"/.exec(m[1])?.[1];
    const schema = /schema="([^"]+)"/.exec(m[1])?.[1];
    if (nsu && schema) documentos.push({ nsu: nsu15(nsu), schema, conteudo: m[2].trim() });
  }
  return {
    cStat,
    xMotivo: tag(xml, "xMotivo") ?? "",
    ultNSU: nsu15(tag(xml, "ultNSU") ?? "0"),
    maxNSU: nsu15(tag(xml, "maxNSU") ?? "0"),
    documentos,
  };
}

export async function descompactar(base64: string): Promise<string> {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const fluxo = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(fluxo).text();
}

export interface NotaLida {
  tipo: "nota";
  chave: string;
  emit_cnpj: string | null;
  emit_nome: string | null;
  emit_ie: string | null;
  valor_total: number | null;
  data_emissao: string | null; // AAAA-MM-DD
  cancelada: boolean;
  completa: boolean; // true = XML inteiro (procNFe); false = só o resumo
  numero: string | null;
  serie: string | null;
}

export interface EventoLido {
  tipo: "evento";
  chave: string;
  tpEvento: string;
  cancelamento: boolean;
}

const numero = (t: string | null) => {
  if (t == null || t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
// "2026-03-10T14:20:00-03:00" → "2026-03-10": a data é a do documento, sem converter fuso
const dia = (t: string | null) => (t && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null);

// Chave de 44 dígitos: cUF(2) AAMM(4) CNPJ(14) mod(2) série(3) número(9) ...
function serieENumeroDaChave(chave: string) {
  return {
    serie: String(Number(chave.slice(22, 25))),
    numero: String(Number(chave.slice(25, 34))),
  };
}

/** Lê um documento já descompactado. Devolve null para o que não interessa aqui. */
export function lerDocumento(schema: string, xml: string): NotaLida | EventoLido | null {
  if (schema.startsWith("resNFe")) {
    const chave = soDigitos(tag(xml, "chNFe"));
    if (chave.length !== 44) return null;
    return {
      tipo: "nota",
      chave,
      emit_cnpj: soDigitos(tag(xml, "CNPJ")) || soDigitos(tag(xml, "CPF")) || null,
      emit_nome: tag(xml, "xNome"),
      emit_ie: tag(xml, "IE"),
      valor_total: numero(tag(xml, "vNF")),
      data_emissao: dia(tag(xml, "dhEmi")),
      cancelada: tag(xml, "cSitNFe") === "3",
      completa: false,
      ...serieENumeroDaChave(chave),
    };
  }
  if (schema.startsWith("procNFe")) {
    const chave = /<infNFe[^>]*\sId="NFe(\d{44})"/.exec(xml)?.[1];
    if (!chave) return null;
    const emit = tag(xml, "emit") ?? "";
    const total = tag(xml, "ICMSTot") ?? "";
    return {
      tipo: "nota",
      chave,
      emit_cnpj: soDigitos(tag(emit, "CNPJ")) || soDigitos(tag(emit, "CPF")) || null,
      emit_nome: tag(emit, "xNome"),
      emit_ie: tag(emit, "IE"),
      valor_total: numero(tag(total, "vNF")),
      data_emissao: dia(tag(xml, "dhEmi")),
      cancelada: false,
      completa: true,
      ...serieENumeroDaChave(chave),
    };
  }
  if (schema.startsWith("resEvento") || schema.startsWith("procEventoNFe")) {
    const chave = soDigitos(tag(xml, "chNFe"));
    const tpEvento = tag(xml, "tpEvento") ?? "";
    if (chave.length !== 44) return null;
    return { tipo: "evento", chave, tpEvento, cancelamento: tpEvento === "110111" };
  }
  return null;
}

/**
 * Depois desta resposta, pode consultar de novo já ou tem de esperar?
 * 138 = veio documento; 137 = não há documento novo; 656 = consumo indevido.
 */
export function proximoPasso(r: RespostaDfe): "continuar" | "esperar" | "erro" {
  if (r.cStat === "138") return r.ultNSU < r.maxNSU ? "continuar" : "esperar";
  if (r.cStat === "137" || r.cStat === "656") return "esperar";
  return "erro";
}

export function podeConsultarAgora(
  proximaConsultaApos: string | null | undefined,
  agora: Date
): boolean {
  if (!proximaConsultaApos) return true;
  return new Date(proximaConsultaApos).getTime() <= agora.getTime();
}

export function esperarAte(agora: Date): string {
  return new Date(agora.getTime() + ESPERA_MINUTOS * 60_000).toISOString();
}
