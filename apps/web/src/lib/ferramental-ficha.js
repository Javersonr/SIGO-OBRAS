/** As fichas do funcionário (EPI e ferramentas): o que ele recebeu, e o que a função pede e ainda não foi entregue. */
import { diaCalendario } from "@/lib/data-calendario";
import { ENTREGAS } from "@/lib/ferramental-movimento";
import { efeitoNaPeca, unidades } from "@/lib/ferramental-peca";
import { caDoItem, itensDoPedido, jaSaiu, lerModelo, oQueFalta } from "@/lib/ferramental-pedido";
import { formatarDataBR } from "@/lib/financeiro-utils";

/**
 * Tudo o que a pessoa já recebeu. A entrega de hoje fica nas movimentações; a antiga pode estar só no pedido, ou só no
 * nome que está no cadastro da peça, e aí a linha sai sem data.
 */
export async function entregasDe(entidades, funcionario_id, empresa_id) {
  const { MovimentacaoFerramenta, Ferramenta, EntregaFerramental } = entidades;
  const daPessoa = { empresa_id, funcionario_id };
  const [movimentos, pecas, pedidos] = await Promise.all([
    MovimentacaoFerramenta.filter({ ...daPessoa, status: "Realizada" }, "data_movimentacao"),
    // a peça que saiu do cadastro depois continua na ficha
    Ferramenta.filter({ empresa_id, includeDeleted: true }),
    EntregaFerramental.filter(daPessoa),
  ]);
  const cadastro = new Map(pecas.map((peca) => [peca.id, peca]));
  const linhas = [];
  const juntar = (ferramenta_id, dados) => {
    const { tipo, ca, numero_serie } = cadastro.get(ferramenta_id) ?? {};
    linhas.push({ ferramenta_id, tipo, ca, numero_serie, ...dados });
  };
  const dia = (movimento) => diaCalendario(movimento.data_movimentacao);
  const entregues = movimentos.filter((m) => ENTREGAS.includes(m.tipo_movimentacao));
  // devolveu, passou para um caminhão ou virou sucata: saiu do nome da pessoa
  const devolvidas = movimentos.filter(
    (m) => efeitoNaPeca(m.tipo_movimentacao, {})?.funcionario_id === null
  );

  for (const movimento of entregues)
    juntar(movimento.ferramenta_id, {
      descricao: movimento.ferramenta_descricao,
      quantidade: movimento.quantidade ?? 1,
      retirada: movimento.data_movimentacao,
      devolucao: movimento.data_devolucao,
      responsavel: movimento.usuario_nome,
      assinatura_url: movimento.assinatura_url,
    });

  for (const pedido of pedidos)
    for (const item of itensDoPedido(pedido).filter(jaSaiu)) {
      const { ferramenta_id, data_entrega: retirada } = item;
      const daPeca = (m) => ferramenta_id && m.ferramenta_id === ferramenta_id;
      if (entregues.some((m) => daPeca(m) && dia(m) === diaCalendario(retirada))) continue;
      juntar(ferramenta_id, {
        tipo: item.tipo,
        descricao: item.descricao,
        quantidade: item.quantidade_entregue,
        ca: caDoItem(item),
        numero_serie: item.numero_serie,
        retirada,
        devolucao: devolvidas.find((m) => daPeca(m) && dia(m) >= diaCalendario(retirada))
          ?.data_movimentacao,
        responsavel: item.responsavel_entrega,
      });
    }

  for (const movimento of devolvidas)
    if (!linhas.some((linha) => linha.ferramenta_id === movimento.ferramenta_id))
      juntar(movimento.ferramenta_id, {
        descricao: movimento.ferramenta_descricao,
        quantidade: movimento.quantidade ?? 1,
        devolucao: movimento.data_movimentacao,
      });

  for (const peca of pecas)
    if (
      peca.funcionario_id === funcionario_id &&
      !peca.deleted_at &&
      !linhas.some((linha) => linha.ferramenta_id === peca.id && !linha.devolucao)
    )
      juntar(peca.id, { descricao: peca.descricao, quantidade: unidades(peca) });

  return linhas;
}

export const dataOuEspaco = (data) => (data ? formatarDataBR(data) : "__/__/____");

const POR_PAGINA = 45;
export const paginasDaFicha = (linhas) =>
  Array.from({ length: Math.max(1, Math.ceil(linhas.length / POR_PAGINA)) }, (_, i) =>
    linhas.slice(i * POR_PAGINA, (i + 1) * POR_PAGINA)
  );

/** Uma linha para cada entrega. O que a função pede e a pessoa não tem fica sem data, para preencher à mão. */
export function linhasDaFicha(tipo, modelo, entregas) {
  const comEle = entregas.filter((entrega) => !entrega.devolucao);
  return [
    ...entregas.filter((entrega) => (entrega.tipo === "EPI") === (tipo === "EPI")),
    ...oQueFalta(lerModelo(modelo), comEle),
  ].sort((a, b) => a.descricao.localeCompare(b.descricao, "pt-BR"));
}
