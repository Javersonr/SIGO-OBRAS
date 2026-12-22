// Porta de entrada da contabilidade.
// Tudo que vira lançamento contábil passa antes por um "evento" neste formato.
// O Financeiro do SIGO é só uma das fontes; uma importação de extrato ou de
// planilha (cliente que não usa o SIGO) produz o mesmo formato.

import { soDigitos } from "./dinheiro";

export const ORIGEM_TRANSACAO = "sigo_financeiro";
export const ORIGEM_TRANSFERENCIA = "sigo_transferencia";

// A contabilidade lança o que de fato movimentou dinheiro.
// Previsto ainda não aconteceu; Cancelado não aconteceu.
export function transacaoContabilizavel(tx) {
  if (!tx || tx.deleted_at) return false;
  if (tx.status !== "Realizado") return false;
  return Number(tx.valor) > 0 && (tx.tipo === "Receita" || tx.tipo === "Despesa");
}

export function dataDoEvento(tx) {
  return String(tx.data_pagamento || tx.data || "").slice(0, 10);
}

export function eventoDeTransacao(tx, { cnpjPorFornecedor, cnpjPorCliente } = {}) {
  if (!transacaoContabilizavel(tx)) return null;
  const despesa = tx.tipo === "Despesa";
  const cnpj = despesa
    ? cnpjPorFornecedor?.get?.(tx.fornecedor_id)
    : cnpjPorCliente?.get?.(tx.cliente_id);
  return {
    origem: ORIGEM_TRANSACAO,
    origem_id: tx.id,
    tipo: despesa ? "despesa" : "receita",
    valor: Number(tx.valor),
    data: dataDoEvento(tx),
    conta_financeira_id: tx.conta_id ?? null,
    conta_destino_id: null,
    categoria_id: tx.categoria_id ?? null,
    centro_custo_id: tx.centro_custo_id ?? null,
    projeto_id: tx.projeto_id ?? null,
    contraparte_cnpj: soDigitos(cnpj) || null,
    contraparte_nome: (despesa ? tx.fornecedor_nome : tx.cliente_nome) || null,
    descricao: tx.descricao || null,
  };
}

export function eventoDeTransferencia(tr) {
  if (!tr || tr.deleted_at || !(Number(tr.valor) > 0)) return null;
  return {
    origem: ORIGEM_TRANSFERENCIA,
    origem_id: tr.id,
    tipo: "transferencia",
    valor: Number(tr.valor),
    data: String(tr.data || "").slice(0, 10),
    conta_financeira_id: tr.conta_origem_id,
    conta_destino_id: tr.conta_destino_id,
    categoria_id: null,
    centro_custo_id: null,
    projeto_id: null,
    contraparte_cnpj: null,
    contraparte_nome: null,
    descricao: tr.descricao || "Transferência entre contas",
  };
}

// Campos que, se mudarem, obrigam a refazer o lançamento contábil.
const CAMPOS_CONTABEIS = [
  "tipo",
  "valor",
  "data",
  "conta_financeira_id",
  "conta_destino_id",
  "categoria_id",
  "centro_custo_id",
  "projeto_id",
];

export function eventoMudou(anterior, atual) {
  if (!anterior || !atual) return true;
  return CAMPOS_CONTABEIS.some((c) => {
    const a = anterior[c] ?? null;
    const b = atual[c] ?? null;
    if (c === "valor") return Math.round(Number(a) * 100) !== Math.round(Number(b) * 100);
    if (c === "data") return String(a).slice(0, 10) !== String(b).slice(0, 10);
    return a !== b;
  });
}

export function chaveDoEvento(evento) {
  return `${evento.origem}:${evento.origem_id}`;
}
