/** Números do quadro de Compras do Painel (dashboard/widgets/WidgetDashCompras.jsx). */
import { diaCalendario, ultimosSeisMeses } from "./data-calendario";

const COTACAO_EM_ANDAMENTO = ["Aberta", "Enviada aos Fornecedores", "Aguardando Respostas"];

const somar = (pedidos) => pedidos.reduce((total, p) => total + (p.total || 0), 0);

export async function carregarPainelCompras(sigo, empresaId, hoje = new Date()) {
  const daEmpresa = { empresa_id: empresaId };
  const [solicitacoes, cotacoes, pedidos] = await Promise.all([
    sigo.entities.SolicitacaoCompra.filter(daEmpresa),
    sigo.entities.Cotacao.filter(daEmpresa),
    sigo.entities.PedidoCompra.filter(daEmpresa),
  ]);

  // Emitido, Enviado, Confirmado, Em Trânsito e Entregue Parcial ainda esperam material
  const valendo = pedidos.filter((p) => p.status !== "Cancelado");
  const entregues = valendo.filter((p) => p.status === "Entregue");
  const abertos = valendo.filter((p) => p.status !== "Entregue");

  return {
    solPendentes: solicitacoes.filter((s) => s.status === "Pendente Aprovação").length,
    solAprovadas: solicitacoes.filter((s) => s.status === "Aprovada").length,
    cotAbertas: cotacoes.filter((c) => COTACAO_EM_ANDAMENTO.includes(c.status)).length,
    pedPendentes: abertos.length,
    pedEntregues: entregues.length,
    valorPedidos: somar(valendo),
    valorPendente: somar(abertos),
    meses: ultimosSeisMeses(hoje).map(({ label, mes }) => ({
      label,
      count: pedidos.filter((p) => diaCalendario(p.created_date).startsWith(mes)).length,
    })),
  };
}
