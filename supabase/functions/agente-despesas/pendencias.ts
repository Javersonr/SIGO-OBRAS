/**
 * pendencias — corta e ordena o que a RPC `agente_despesas_pendencias` devolve (§8, Anexo A) para a resposta
 * da ação: cada lista no limite, com o total preservado; `valor_vencido` vem do banco, não da soma dos itens
 * cortados. Puro.
 */

export const LISTAS_PENDENCIAS = [
  "vencidas",
  "pagas_sem_comprovante",
  "sem_nota_ou_recibo",
  "agente_com_falta",
  "documentos_sem_despesa",
] as const;
export type NomeLista = (typeof LISTAS_PENDENCIAS)[number];

type Item = Record<string, unknown>;

export interface ListaDoBanco {
  total: number;
  itens: Item[];
}

export interface PendenciasDoBanco {
  vencidas?: ListaDoBanco;
  pagas_sem_comprovante?: ListaDoBanco;
  sem_nota_ou_recibo?: ListaDoBanco;
  agente_com_falta?: ListaDoBanco;
  documentos_sem_despesa?: ListaDoBanco;
  por_projeto?: Array<Record<string, unknown>>;
  valor_vencido?: number;
}

export interface LinhaProjeto {
  projeto_id: string | null;
  projeto_nome: string;
  vencidas: number;
  valor_vencido: number;
  pagas_sem_comprovante: number;
  sem_nota_ou_recibo: number;
  agente_com_falta: number;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

const totalProjeto = (p: LinhaProjeto) =>
  p.vencidas + p.pagas_sem_comprovante + p.sem_nota_ou_recibo + p.agente_com_falta;

function dataDe(i: Item, campo: string): string {
  const v = i[campo];
  return typeof v === "string" ? v : "";
}

/** Ordem dos itens (§8): vencidas por vencimento; pagas por pagamento decrescente; sem nota por data decrescente. */
const ORDEM: Partial<Record<NomeLista, (a: Item, b: Item) => number>> = {
  vencidas: (a, b) => dataDe(a, "data_vencimento").localeCompare(dataDe(b, "data_vencimento")),
  pagas_sem_comprovante: (a, b) =>
    dataDe(b, "data_pagamento").localeCompare(dataDe(a, "data_pagamento")),
  sem_nota_ou_recibo: (a, b) => dataDe(b, "data").localeCompare(dataDe(a, "data")),
};

export function montarPendencias(
  banco: PendenciasDoBanco,
  limite: number,
  ctx: { geradoEm: string; hoje: string; dataCorte: string }
) {
  const listas: Record<string, ListaDoBanco> = {};
  const totais: Record<string, number> = {};
  for (const nome of LISTAS_PENDENCIAS) {
    const l = banco[nome] ?? { total: 0, itens: [] };
    const itens = [...(l.itens ?? [])];
    const ordem = ORDEM[nome];
    if (ordem) itens.sort(ordem);
    listas[nome] = { total: num(l.total), itens: itens.slice(0, limite) };
    totais[nome] = num(l.total);
  }
  const por_projeto: LinhaProjeto[] = (banco.por_projeto ?? [])
    .map((p) => ({
      projeto_id: (p.projeto_id as string | null) ?? null,
      projeto_nome: (p.projeto_nome as string) || "Sem projeto",
      vencidas: num(p.vencidas),
      valor_vencido: num(p.valor_vencido),
      pagas_sem_comprovante: num(p.pagas_sem_comprovante),
      sem_nota_ou_recibo: num(p.sem_nota_ou_recibo),
      agente_com_falta: num(p.agente_com_falta),
    }))
    .sort(
      (a, b) => totalProjeto(b) - totalProjeto(a) || a.projeto_nome.localeCompare(b.projeto_nome)
    );
  return {
    gerado_em: ctx.geradoEm,
    hoje: ctx.hoje,
    data_corte: ctx.dataCorte,
    totais: { ...totais, valor_vencido: num(banco.valor_vencido) },
    por_projeto,
    listas,
  };
}
