// Porta de entrada da contabilidade.
// Tudo que vira lançamento contábil passa antes por um "evento" neste formato.
// O Financeiro do SIGO é só uma das fontes; uma importação de extrato ou de
// planilha (cliente que não usa o SIGO) produz o mesmo formato.

import { soDigitos } from "./dinheiro";

export const ORIGEM_TRANSACAO = "sigo_financeiro";
export const ORIGEM_TRANSFERENCIA = "sigo_transferencia";

const normal = (t) =>
  String(t ?? "")
    .trim()
    .toLowerCase();
const PAGOS = ["pago", "realizado"];
const dia = (d) => (/^\d{4}-\d{2}-\d{2}/.test(String(d ?? "")) ? String(d).slice(0, 10) : null);

// Imposto que o cliente reteve ao pagar a medição: o Financeiro grava como despesa
// paga, mas o dinheiro nunca passou pelo banco.
export const REFERENCIA_IMPOSTO_RETIDO = "medicao_obra_imposto";

// 'despesa', 'receita' ou null. O Financeiro mistura "Despesa" e "despesa".
export function tipoDaTransacao(tx) {
  const t = normal(tx?.tipo);
  return t === "despesa" || t === "receita" ? t : null;
}

export function transacaoCancelada(tx) {
  return !!tx?.deleted_at || normal(tx?.status) === "cancelado";
}

function numeroBR(v) {
  const t = String(v ?? "").trim();
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? Math.abs(n) : 0;
}

function listaDeParcelas(tx) {
  if (!tx.parcelado) return [];
  let p = tx.parcelas;
  if (typeof p === "string") {
    try {
      p = JSON.parse(p);
    } catch {
      return [];
    }
  }
  return Array.isArray(p) ? p : [];
}

// O que de fato foi pago ou recebido: [{ parcela, valor, data }]. Mesma regra do
// extrato (migração 0155), para a contabilidade bater com o banco: parcelada conta
// parcela por parcela; sem parcelas, conta a transação paga (parcela 0).
export function pagamentosDaTransacao(tx) {
  if (!tx || tx.deleted_at || !tipoDaTransacao(tx)) return [];
  const daTransacao = dia(tx.data_vencimento) || dia(tx.data);
  const parcelas = listaDeParcelas(tx);
  if (parcelas.length > 0) {
    return parcelas
      .map((p, i) => ({
        parcela: i + 1,
        pago: PAGOS.includes(normal(p?.status)),
        valor: numeroBR(p?.valor),
        data: dia(p?.data_pagamento) || dia(p?.data_vencimento) || daTransacao,
      }))
      .filter((p) => p.pago && p.valor > 0 && p.data)
      .map(({ parcela, valor, data }) => ({ parcela, valor, data }));
  }
  const valor = numeroBR(tx.valor);
  const data = dia(tx.data_pagamento) || daTransacao;
  return PAGOS.includes(normal(tx.status)) && valor > 0 && data
    ? [{ parcela: 0, valor, data }]
    : [];
}

export function eventosDeTransacao(tx, { cnpjPorFornecedor, cnpjPorCliente } = {}) {
  const pagamentos = pagamentosDaTransacao(tx);
  if (pagamentos.length === 0) return [];
  const despesa = tipoDaTransacao(tx) === "despesa";
  const retido = despesa && tx.referencia_tipo === REFERENCIA_IMPOSTO_RETIDO;
  const cnpj = despesa
    ? cnpjPorFornecedor?.get?.(tx.fornecedor_id)
    : cnpjPorCliente?.get?.(tx.cliente_id);
  return pagamentos.map(({ parcela, valor, data }) => ({
    origem: ORIGEM_TRANSACAO,
    origem_id: tx.id,
    origem_parcela: parcela,
    tipo: retido ? "imposto_retido" : tipoDaTransacao(tx),
    valor,
    data,
    conta_financeira_id: retido ? null : (tx.conta_id ?? null),
    conta_destino_id: null,
    categoria_id: tx.categoria_id ?? null,
    centro_custo_id: tx.centro_custo_id ?? null,
    projeto_id: tx.projeto_id ?? null,
    contraparte_cnpj: soDigitos(cnpj) || null,
    contraparte_nome: (despesa ? tx.fornecedor_nome : tx.cliente_nome) || null,
    descricao:
      [tx.descricao, parcela > 0 && `parcela ${parcela}`].filter(Boolean).join(" - ") || null,
  }));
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
  const parcela = Number(evento.origem_parcela) || 0;
  return `${evento.origem}:${evento.origem_id}${parcela ? `:p${parcela}` : ""}`;
}
