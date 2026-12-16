/**
 * Auxiliares PUROS dos moldes da ler-documento-ia: pedaços do JSON schema estrito pedido à IA
 * (o mesmo formato da leitura do Financeiro: nulo = tipo ["x","null"], objetos fechados) e a
 * limpeza da resposta. A resposta da IA é dado não confiável: tudo é conferido e cortado aqui.
 */
import { textoCurto } from "../_shared/conector/entrada.ts";
import { dataDoEdital } from "../_shared/edital/campos-oportunidade.ts";
import { numero as numeroDoTexto } from "../_shared/edital/edital-regras.ts";

export type Schema = Record<string, unknown>;

const comDescricao = (s: Schema, description?: string): Schema =>
  description ? { ...s, description } : s;

export const texto = (d?: string) => comDescricao({ type: ["string", "null"] }, d);
export const numero = (d?: string) => comDescricao({ type: ["number", "null"] }, d);
export const booleanoOuNulo = (d?: string) => comDescricao({ type: ["boolean", "null"] }, d);
export const booleano = (d?: string) => comDescricao({ type: "boolean" }, d);
export const lista = (items: Schema, d?: string) => comDescricao({ type: "array", items }, d);
export const opcoes = (valores: readonly string[], d?: string) =>
  comDescricao({ type: "string", enum: [...valores] }, d);
export function objeto(properties: Record<string, Schema>, d?: string): Schema {
  return comDescricao(
    { type: "object", additionalProperties: false, required: Object.keys(properties), properties },
    d
  );
}

/** a resposta da IA: objeto ou {} */
export const comoObjeto = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** texto aparado e cortado; número vira texto; vazio → null */
export const txt = (v: unknown, max: number): string | null =>
  typeof v === "number" && Number.isFinite(v) ? String(v).slice(0, max) : textoCurto(v, max);

/** número ≥ 0 e < teto (aceita "1.234,56"); fora disso → null */
export function numeroPositivo(v: unknown, teto = 1e13): number | null {
  const n = numeroDoTexto(v);
  return n === null || n < 0 || n >= teto ? null : n;
}

/** data AAAA-MM-DD real; inválida → null com aviso (vazia → null sem aviso) */
export function dataComAviso(v: unknown, rotulo: string, avisos: string[]): string | null {
  if (v === null || v === undefined || (typeof v === "string" && !v.trim())) return null;
  const d = dataDoEdital(v);
  if (!d) avisos.push(`${rotulo}: data ilegível — preencha à mão.`);
  return d;
}

/** avisos que a própria IA devolveu (problemas do documento): até 10, curtos */
export function avisosDaIA(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const a of v) {
    const t = txt(a, 300);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 10) break;
  }
  return out;
}
