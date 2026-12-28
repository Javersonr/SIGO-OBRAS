// Conciliação nota fiscal × despesa do Financeiro. Só regra; quem lê e grava é notas-despesas-dados.

import { REFERENCIA_IMPOSTO_RETIDO, tipoDaTransacao, transacaoCancelada } from "./contabil/eventos";
import { casarDocumentos } from "./contabil/documentos";
import { direcaoDaNota, notaLancavel } from "./contabil/competencia";
import { centavos, diasEntre, soDigitos } from "./contabil/dinheiro";

export const SITUACAO_NOTA = {
  com_nota: "Com nota",
  autorizada: "Autorizada sem nota",
  nao_exige: "Não exige nota",
  sem_nota: "Sem nota",
};

const contaComoNota = (a) =>
  !a.deleted_at &&
  (["notafiscal", "nf", "nfe", "nfse"].includes(
    String(a.tipo || "")
      .toLowerCase()
      .replace(/[^a-z]/g, "")
  ) ||
    /^nfe-(xml|pdf)\//.test(String(a.url || "")));

/**
 * Junta tudo que diz se cada despesa tem nota.
 * vinculos: [{ nota_id, valor, transacao_id }] feitos na Contabilidade.
 */
export function indiceDasNotas({ notas = [], anexos = [], autorizacoes = [], vinculos = [] }) {
  const notaPorId = new Map(notas.map((n) => [n.id, n]));
  const notaPorChave = new Map(notas.filter((n) => n.chave_nfe).map((n) => [n.chave_nfe, n]));
  const notasPorTransacao = new Map();
  const ligar = (transacaoId, nota) => {
    if (!transacaoId || !nota) return;
    const lista = notasPorTransacao.get(transacaoId) || [];
    if (!lista.includes(nota)) notasPorTransacao.set(transacaoId, [...lista, nota]);
  };
  for (const n of notas) ligar(n.transacao_id, n);
  for (const v of vinculos) ligar(v.transacao_id, notaPorId.get(v.nota_id));
  return {
    notas,
    vinculos,
    notaPorChave,
    notasPorTransacao,
    comNotaAnexada: new Set(anexos.filter(contaComoNota).map((a) => a.transacao_id)),
    autorizacaoPorTransacao: new Map(
      autorizacoes.filter((a) => !a.revogado_em).map((a) => [a.transacao_id, a])
    ),
  };
}

const naoCancelada = (n) => !["Cancelada", "Inutilizada", "Substituida"].includes(n.status);

/** Notas desta despesa (canceladas inclusive: a tela avisa). */
export function notasDaDespesa(despesa, indice) {
  const lista = indice.notasPorTransacao.get(despesa.id) || [];
  const daChave = despesa.chave_nfe && indice.notaPorChave.get(despesa.chave_nfe);
  return daChave && !lista.includes(daChave) ? [...lista, daChave] : lista;
}

/** 'com_nota' | 'autorizada' | 'nao_exige' | 'sem_nota' | null (não é despesa que valha). */
export function situacaoDaDespesa(despesa, indice, regraDaCategoria) {
  if (tipoDaTransacao(despesa) !== "despesa" || transacaoCancelada(despesa)) return null;
  if (despesa.referencia_tipo === REFERENCIA_IMPOSTO_RETIDO) return "nao_exige";
  const notas = notasDaDespesa(despesa, indice);
  if (notas.some(naoCancelada)) return "com_nota";
  // a chave sem a nota cadastrada também comprova; a chave de nota cancelada, não
  if (notas.length === 0 && (despesa.chave_nfe || indice.comNotaAnexada.has(despesa.id)))
    return "com_nota";
  if (regraDaCategoria?.get?.(despesa.categoria_id) === "nao_exige") return "nao_exige";
  if (indice.autorizacaoPorTransacao.has(despesa.id)) return "autorizada";
  return "sem_nota";
}

/**
 * Separa o que pode ser ligado sozinho do que precisa de alguém.
 *  ligar   → mesmo CNPJ, mesmo valor, na janela de datas, e um único par possível dos DOIS lados
 *  revisar → há uma nota provável, mas não há certeza
 *  criar   → nota de compra sem nenhuma despesa parecida
 */
export function planejarConciliacao({ despesas, indice, cnpjPorFornecedor, regraDaCategoria }) {
  const pendentes = (despesas || []).filter(
    (d) => situacaoDaDespesa(d, indice, regraDaCategoria) === "sem_nota"
  );
  const chavesLancadas = new Set((despesas || []).map((d) => d.chave_nfe).filter(Boolean));
  const vinculadas = new Set(indice.vinculos.map((v) => v.nota_id));
  const livres = indice.notas.filter(
    (n) =>
      direcaoDaNota(n) === "despesa" &&
      n.status !== "Substituida" &&
      notaLancavel(n) &&
      !n.transacao_id &&
      !vinculadas.has(n.id) &&
      !chavesLancadas.has(n.chave_nfe)
  );

  const eventos = pendentes.map((d) => ({
    id: d.id,
    tipo: "despesa",
    valor: d.valor,
    data: String(d.data_pagamento || d.data_vencimento || d.data || "").slice(0, 10),
    contraparte_cnpj: soDigitos(cnpjPorFornecedor?.get?.(d.fornecedor_id)),
  }));
  const eventoPorId = new Map(eventos.map((e) => [e.id, e]));
  const notaPorId = new Map(livres.map((n) => [n.id, n]));
  const { sugestoes, notasSemPagamento } = casarDocumentos(eventos, livres);

  const concorrentes = (nota) =>
    eventos.filter((e) => {
      const cnpjDiferente = e.contraparte_cnpj && e.contraparte_cnpj !== soDigitos(nota.emit_cnpj);
      if (cnpjDiferente || centavos(e.valor) !== centavos(nota.valor_total)) return false;
      if (!e.data) return true;
      const dias = diasEntre(nota.data_emissao, e.data);
      return dias <= 120 && dias >= -10;
    }).length;

  const ligar = [];
  const revisar = [];
  for (const s of sugestoes) {
    // uma nota para várias despesas (parcelas) ou várias para uma: alguém decide
    const nota = notaPorId.get(s.vinculos[0].nota_id);
    const inteira =
      s.vinculos.length === 1 && centavos(s.vinculos[0].valor) === centavos(nota.valor_total);
    const item = {
      transacao_id: s.evento_id,
      notas: s.vinculos.map((v) => notaPorId.get(v.nota_id)),
      motivo: s.motivo,
      confianca: s.confianca,
    };
    const temData = !!eventoPorId.get(s.evento_id).data;
    if (s.confianca === "alta" && inteira && temData && concorrentes(nota) === 1) ligar.push(item);
    else revisar.push(item);
  }
  // nota com despesa de mesmo valor (e sem CNPJ que contradiga) não vira despesa nova às cegas
  const criar = notasSemPagamento
    .map((nota) => ({ nota, parecidas: concorrentes(nota) }))
    .sort((a, b) => String(b.nota.data_emissao).localeCompare(String(a.nota.data_emissao)));
  return { pendentes, ligar, revisar, criar };
}
