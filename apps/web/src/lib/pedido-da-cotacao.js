/**
 * "Gerar Pedido" da cotação aprovada (pages/Compras.jsx): um pedido de compra por fornecedor vencedor.
 *
 * `cotacao_resposta` só tem o preço: a quantidade e a unidade são do item da cotação, e o material (sem ele o
 * recebimento não dá entrada no estoque) é do item da solicitação. A cotação continua "Aprovada": quem passa para
 * "Pedido Gerado" é a solicitação, porque `cotacao.status` não aceita esse valor.
 */
import { hojeLocalISO } from "./data-calendario";
import { conferirSolicitacaoAprovada } from "./solicitacao-status";

export const pedidosDaCotacao = (pedidos, cotacaoId) =>
  pedidos.filter((p) => p.cotacao_id === cotacaoId && p.status !== "Cancelado");

/** O botão fica até todos os pedidos saírem: se a geração cair no meio, a nova tentativa faz o que falta. */
export const temPedidoAGerar = (cotacao, pedidos, solicitacoes) =>
  cotacao.status === "Aprovada" &&
  !(
    pedidosDaCotacao(pedidos, cotacao.id).length > 0 &&
    solicitacoes.find((s) => s.id === cotacao.solicitacao_id)?.status === "Pedido Gerado"
  );

const emReais = (valor) => valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const somar = (itens) => itens.reduce((total, item) => total + item.valor_total, 0);

/** Itens aprovados, por fornecedor: Map fornecedor_id → linhas de `pedido_compra_item`. */
function itensPorFornecedor(respostas, itens, itensDaSolicitacao) {
  const porFornecedor = new Map();
  for (const resposta of respostas) {
    const item = itens.find((i) => i.id === resposta.item_id);
    if (!item) continue; // excluído da cotação depois da aprovação
    const quantidade = item.quantidade || 1;
    const linha = {
      empresa_id: item.empresa_id,
      material_id:
        itensDaSolicitacao.find((s) => s.id === item.solicitacao_item_id)?.material_id ?? null,
      descricao: item.descricao,
      quantidade,
      unidade: item.unidade,
      valor_unitario: resposta.valor_unitario,
      valor_total: quantidade * resposta.valor_unitario, // quem arredonda é o banco, como no `valor_aprovado`
    };
    const { fornecedor_id } = resposta;
    porFornecedor.set(fornecedor_id, [...(porFornecedor.get(fornecedor_id) ?? []), linha]);
  }
  return porFornecedor;
}

/** Confere tudo no banco antes de gravar. Devolve `{ ok, mensagem }`. */
export async function gerarPedidosDaCotacao(sigo, { id, empresa_id }, hoje = hojeLocalISO()) {
  const { Cotacao, CotacaoFornecedor, CotacaoItem, CotacaoResposta } = sigo.entities;
  const { PedidoCompra, PedidoCompraItem, SolicitacaoCompra, SolicitacaoCompraItem } =
    sigo.entities;
  const parar = (mensagem) => ({ ok: false, mensagem });

  const cotacao = await Cotacao.get(id);
  if (cotacao?.status !== "Aprovada")
    return parar("Esta cotação não está aprovada. Atualize a tela.");
  const { solicitacao_id } = cotacao;
  if (solicitacao_id) {
    const conferencia = await conferirSolicitacaoAprovada(sigo, solicitacao_id);
    if (!conferencia.ok) return conferencia;
  }

  const [respostas, itens, participantes, pedidos, itensDaSolicitacao] = await Promise.all([
    CotacaoResposta.filter({ cotacao_id: id, aprovado: true }),
    CotacaoItem.filter({ cotacao_id: id }),
    CotacaoFornecedor.filter({ cotacao_id: id }),
    PedidoCompra.filter({ empresa_id }),
    solicitacao_id ? SolicitacaoCompraItem.filter({ solicitacao_id }) : [],
  ]);
  const vencedores = itensPorFornecedor(respostas, itens, itensDaSolicitacao);
  const total = somar([...vencedores.values()].flat());
  if (!total || Math.abs(total - cotacao.valor_aprovado) >= 0.01)
    return parar(
      "Os preços da cotação não são os que foram aprovados. Abra Ver Comparação, confira e aprove de novo."
    );

  const prontos = pedidosDaCotacao(pedidos, id);
  const faltam = [...vencedores].filter(
    ([fornecedorId]) => !prontos.some((p) => p.fornecedor_id === fornecedorId)
  );

  const prefixo = `PC${hoje.slice(0, 4)}-`;
  const numeros = pedidos
    .filter((p) => p.numero?.startsWith(prefixo))
    .map((p) => Number(p.numero.slice(prefixo.length)) || 0);
  let ultimo = Math.max(0, ...numeros);
  const gerados = [];
  for (const [fornecedor_id, linhas] of faltam) {
    const pedido = await PedidoCompra.create({
      empresa_id,
      numero: `${prefixo}${String(++ultimo).padStart(4, "0")}`,
      fornecedor_id,
      fornecedor_nome: participantes.find((p) => p.fornecedor_id === fornecedor_id)
        ?.fornecedor_nome,
      solicitacao_id,
      cotacao_id: id,
      projeto_id: cotacao.projeto_id,
      projeto_nome: cotacao.projeto_nome,
      status: "Emitido",
      data_emissao: hoje,
      total: somar(linhas),
      observacoes: cotacao.observacoes,
    });
    try {
      await PedidoCompraItem.bulkCreate(linhas.map((l) => ({ ...l, pedido_id: pedido.id })));
    } catch (erro) {
      await PedidoCompra.delete(pedido.id); // pedido sem item não serve
      throw erro;
    }
    gerados.push(`${pedido.numero}: ${pedido.fornecedor_nome}, ${emReais(pedido.total)}`);
  }
  if (solicitacao_id) await SolicitacaoCompra.update(solicitacao_id, { status: "Pedido Gerado" });
  if (!gerados.length)
    return parar(`Esta cotação já tem pedido: ${prontos.map((p) => p.numero).join(", ")}.`);
  return {
    ok: true,
    mensagem: `✅ Pedido gerado:\n${gerados.join("\n")}\n\nPara mandar ao fornecedor, use Enviar por WhatsApp na aba Pedidos.`,
  };
}
