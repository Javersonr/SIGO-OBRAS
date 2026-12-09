/**
 * acesso — o que a porta de entrada confere antes de qualquer trabalho (§6.2 e §6.3): formato do Bearer,
 * tamanho do corpo, versão, nome da ação e limite de taxa por ação. Puro: sem rede, sem banco, sem Deno.
 */

export const LIMITE_CORPO = 131072;
export const VERSAO = 1;

export const ACOES = [
  "estado",
  "abrir_lote",
  "ler_item",
  "concluir_lote",
  "registrar_edicao",
  "pendencias",
  "documentos_aguardando",
  "buscar_despesas",
  "ligar_documento",
  "descartar_documento",
  "limpeza",
] as const;
export type Acao = (typeof ACOES)[number];

const LIMITE_POR_HORA: Record<Acao, number> = {
  estado: 60,
  abrir_lote: 120,
  ler_item: 240,
  concluir_lote: 120,
  registrar_edicao: 120,
  pendencias: 12,
  documentos_aguardando: 240,
  buscar_despesas: 240,
  ligar_documento: 60,
  descartar_documento: 60,
  limpeza: 24,
};

export function limiteDaAcao(acao: Acao): number {
  return LIMITE_POR_HORA[acao];
}

export function ehAcao(valor: unknown): valor is Acao {
  return typeof valor === "string" && (ACOES as readonly string[]).includes(valor);
}

const RE_BEARER = /^Bearer (sigo_ad_[A-Za-z0-9_-]{43})$/;

/** A chave do canal, ou null quando o cabeçalho não tem exatamente o formato. */
export function lerBearer(authorization: string | null | undefined): string | null {
  const m = RE_BEARER.exec(authorization ?? "");
  return m ? m[1] : null;
}

/** Content-Length acima do limite (cabeçalho ausente ou ilegível não conta: o texto é conferido depois). */
export function corpoGrandePorCabecalho(contentLength: string | null | undefined): boolean {
  if (contentLength === null || contentLength === undefined) return false;
  const n = Number(contentLength);
  return Number.isFinite(n) && n > LIMITE_CORPO;
}

export function corpoGrandePorTexto(texto: string): boolean {
  return new TextEncoder().encode(texto).length > LIMITE_CORPO;
}

export type Envelope =
  | { ok: true; acao: Acao; corpo: Record<string, unknown> }
  | {
      ok: false;
      status: 400;
      codigo: "json_invalido" | "entrada_invalida" | "versao" | "acao_desconhecida";
    };

/** JSON → objeto → versão 1 → ação da lista, nesta ordem (§6.2, passo 5). A mensagem do JSON.parse não sai. */
export function lerEnvelope(texto: string): Envelope {
  let corpo: unknown;
  try {
    corpo = JSON.parse(texto);
  } catch {
    return { ok: false, status: 400, codigo: "json_invalido" };
  }
  if (corpo === null || typeof corpo !== "object" || Array.isArray(corpo)) {
    return { ok: false, status: 400, codigo: "entrada_invalida" };
  }
  const o = corpo as Record<string, unknown>;
  if (o.versao !== VERSAO) return { ok: false, status: 400, codigo: "versao" };
  if (!ehAcao(o.acao)) return { ok: false, status: 400, codigo: "acao_desconhecida" };
  return { ok: true, acao: o.acao, corpo: o };
}
