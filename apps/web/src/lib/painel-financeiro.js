/** Números do quadro Financeiro do Painel (dashboard/widgets/WidgetDashFinanceiro.jsx). */
import { diaCalendario, diasAte, ultimosSeisMeses } from "./data-calendario";
import { estaVencido, isStatusPendente } from "./financeiro-utils";
import {
  dataReferencia,
  expandirParcelas,
  resultadoDaOportunidade,
} from "./relatorios-financeiros";

const somar = (lista) => lista.reduce((total, t) => total + (Number(t.valor) || 0), 0);

export async function carregarPainelFinanceiro(sigo, empresaId, hoje = new Date()) {
  const transacoes = await sigo.entities.TransacaoFinanceira.filter({ empresa_id: empresaId });
  const lancamentos = expandirParcelas(transacoes);

  // Mês do pagamento, ou do vencimento se está em aberto, e sem os cancelados: o critério dos relatórios do
  // Financeiro. O dia em que o lançamento foi digitado não diz nada.
  const meses = ultimosSeisMeses(hoje).map(({ label, mes }) => {
    const doMes = lancamentos.filter((t) => dataReferencia(t).startsWith(mes));
    const { totalReceitasPrevistas, totalDespesasPrevistas } = resultadoDaOportunidade(doMes);
    return { label, receitas: totalReceitasPrevistas, despesas: totalDespesasPrevistas };
  });
  const { receitas: receitasMes, despesas: despesasMes } = meses.at(-1);

  const emAberto = lancamentos.filter((t) => isStatusPendente(t.status));
  const vencidos = emAberto.filter((t) => estaVencido(t.data_vencimento, diaCalendario(hoje)));
  const vencendo = emAberto.filter((t) => {
    const dias = diasAte(t.data_vencimento, hoje);
    return dias !== null && dias >= 0 && dias <= 7;
  });

  return {
    receitasMes,
    despesasMes,
    saldoMes: receitasMes - despesasMes,
    vencendo: vencendo.length,
    vencidos: vencidos.length,
    valorVencidos: somar(vencidos),
    valorVencendo: somar(vencendo),
    meses,
  };
}
