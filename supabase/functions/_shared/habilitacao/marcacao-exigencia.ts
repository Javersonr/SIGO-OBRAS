/**
 * A marcação que o Claude manda, pelo conector, em cada item de `habilitacao.outros_documentos`: o que a exigência
 * pede, dito por quem leu o edital (spec 2026-12-21 §B). Sem marcação, o checklist reconhece a exigência por
 * palavras. Um lugar só para as chaves e a validação: o esquema da ferramenta, o saneamento da análise e o checklist
 * leem daqui. Puro: sem Deno e sem import de URL.
 */
import { IDS_TIPO_DOCUMENTO } from "./documentos-regras.ts";

/** "outro" fica de fora: não diz que documento é, e o checklist não teria o que conferir. */
export const TIPOS_DA_MARCACAO: readonly string[] = IDS_TIPO_DOCUMENTO.filter((t) => t !== "outro");

/** A mesma regra de chave de modelo_declaracao (migração 0161). */
const CHAVE_MODELO = /^[a-z][a-z0-9_]{1,59}$/;
const LIMITE_TITULO = 200;

export interface MarcacaoExigencia {
  /** tipos da biblioteca que comprovam a exigência; vazia = nenhum deles serve */
  tipos_documento?: string[];
  /** chave do modelo de declaração da empresa que cobre a exigência */
  declaracao_modelo?: string;
  /** título da declaração do modelo do próprio edital (o mesmo mandado a gerar_declaracoes) */
  declaracao_titulo?: string;
  /** a declaração é marcada no portal da licitação, sem arquivo */
  no_portal?: true;
}

/** Só o que veio e é válido: item sem marcação devolve `{}` (a análise antiga e a da tela não mudam). */
export function lerMarcacao(item: unknown): MarcacaoExigencia {
  const e =
    item && typeof item === "object" && !Array.isArray(item)
      ? (item as Record<string, unknown>)
      : {};
  const m: MarcacaoExigencia = {};
  // a lista vazia também vale: "nenhum destes tipos serve" (o checklist põe a linha em "verificar" se as palavras
  // acharem um documento); tipo que não existe ou "outro" cai fora, e a lista pode ficar vazia por isso
  if (Array.isArray(e.tipos_documento)) {
    const pedidos = new Set(e.tipos_documento);
    m.tipos_documento = TIPOS_DA_MARCACAO.filter((t) => pedidos.has(t));
  }
  if (typeof e.declaracao_modelo === "string" && CHAVE_MODELO.test(e.declaracao_modelo)) {
    m.declaracao_modelo = e.declaracao_modelo;
  }
  if (typeof e.declaracao_titulo === "string") {
    const titulo = e.declaracao_titulo.replace(/\s+/g, " ").trim().slice(0, LIMITE_TITULO).trim();
    if (titulo) m.declaracao_titulo = titulo;
  }
  if (e.no_portal === true) m.no_portal = true;
  return m;
}
