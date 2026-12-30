/** Números do quadro de Estoque do Painel (dashboard/widgets/WidgetDashEstoque.jsx). */
import { normalizarTexto } from "./busca";
import { obrasAbertas } from "./projetos-da-empresa";
import { agruparReservas } from "./reservas-estoque";

const somar = (lista, valorDe) => lista.reduce((total, item) => total + (valorDe(item) || 0), 0);

/** O movimento da tela só tem Entrada, Saída e Ajuste: devolução e inventário vão na referência ou na observação. */
const fala = (movimento, assunto) =>
  [movimento.tipo, movimento.referencia_tipo, movimento.observacoes].some((texto) =>
    normalizarTexto(texto).includes(assunto)
  );
/** Volta ao estoque. A saída com "devolução ao fornecedor" vai embora. */
const ehDevolucao = (m) => m.tipo !== "Saída" && fala(m, "devol");

const semanaDoMes = (data) => Math.floor((new Date(data).getDate() - 1) / 7);

export async function carregarPainelEstoque(sigo, empresaId, hoje = new Date()) {
  const daEmpresa = { empresa_id: empresaId };
  const [materiais, saldos, reservas, movimentos, retiradas, obras] = await Promise.all([
    sigo.entities.Material.filter(daEmpresa),
    sigo.entities.EstoqueSaldo.filter(daEmpresa),
    sigo.entities.ReservaMaterial.filter(daEmpresa),
    sigo.entities.EstoqueMovimento.filter(daEmpresa),
    sigo.entities.RetiradaEstoque.filter(daEmpresa),
    obrasAbertas(sigo, empresaId),
  ]);
  const doMes = ({ created_date }) => {
    const data = new Date(created_date);
    return data.getMonth() === hoje.getMonth() && data.getFullYear() === hoje.getFullYear();
  };
  const materialPorId = new Map(materiais.map((m) => [m.id, m]));

  // A quantidade é a do saldo por almoxarifado, como na página Estoque: `material.estoque` é só o número digitado no
  // cadastro, e nenhum movimento o atualiza.
  const ativos = materiais
    .filter((m) => m.ativo !== false)
    .map((m) => {
      const doMaterial = saldos.filter((s) => s.material_id === m.id);
      return {
        minimo: m.estoque_minimo || 0,
        quantidade: somar(doMaterial, (s) => s.quantidade),
        valor: somar(
          doMaterial,
          (s) => s.quantidade * (s.valor_medio || m.preco_medio || m.preco || 0)
        ),
      };
    });

  // uma linha por material e obra: o quadro tem filtro por obra
  const movimentosDoMes = movimentos.filter(doMes);
  const porMaterialEObra = new Map();
  for (const m of movimentosDoMes) {
    const chave = `${m.material_id} ${m.projeto_id ?? ""}`;
    porMaterialEObra.set(chave, [...(porMaterialEObra.get(chave) ?? []), m]);
  }
  const itensMovimentados = [...porMaterialEObra.values()].map((doItem) => {
    const id = doItem[0].material_id;
    const quantidade = (conta) => somar(doItem.filter(conta), (m) => m.quantidade);
    const entradas = quantidade((m) => m.tipo === "Entrada" && !ehDevolucao(m));
    const saidas = quantidade((m) => m.tipo === "Saída");
    const devolucoes = quantidade(ehDevolucao);
    return {
      id,
      nome: materialPorId.get(id)?.nome || "Desconhecido",
      codigo: materialPorId.get(id)?.codigo || "",
      projeto_id: doItem[0].projeto_id ?? "",
      projeto_nome: doItem[0].projeto_nome ?? "",
      entradas,
      saidas,
      devolucoes,
      totalMov: entradas + saidas + devolucoes,
    };
  });

  // no banco é uma linha por material e obra; aqui conta a reserva
  const reservasAtivas = agruparReservas(reservas.filter((r) => r.status === "Ativa"));
  const reservasPorProjeto = {};
  for (const { itens } of reservasAtivas) {
    const vinculos = itens.map((r) => r.projeto_nome || r.caminhao_placa || "Sem vínculo");
    for (const vinculo of new Set(vinculos))
      reservasPorProjeto[vinculo] = (reservasPorProjeto[vinculo] || 0) + 1;
  }

  const semanasComInventario = new Set(
    movimentosDoMes.filter((m) => fala(m, "inventario")).map((m) => semanaDoMes(m.created_date))
  );
  const diasNoMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
  const inventariosPorSemana = Array.from({ length: Math.ceil(diasNoMes / 7) }, (_, i) => ({
    semana: `Sem ${i + 1}`,
    feito: semanasComInventario.has(i),
  }));

  const retiradasDoMes = retiradas.filter(doMes);

  return {
    totalAtivos: ativos.length,
    emBaixa: ativos.filter((m) => m.minimo > 0 && m.quantidade <= m.minimo).length,
    semEstoque: ativos.filter((m) => m.quantidade <= 0).length,
    valorTotal: somar(ativos, (m) => m.valor),
    reservasAtivas: reservasAtivas.length,
    reservasPorProjeto,
    itensMovimentados,
    itensDevolvidos: itensMovimentados
      .filter((i) => i.devolucoes > 0)
      .map((i) => ({ nome: i.nome, qty: i.devolucoes })),
    devolucoesMes: movimentosDoMes.filter(ehDevolucao).length,
    inventariosPorSemana,
    inventarioMensalFeito: semanasComInventario.size > 0,
    retiradaMes: retiradasDoMes.length,
    retiradaConcluida: retiradasDoMes.filter((r) => r.status === "Atendida").length,
    retiradaPendente: retiradasDoMes.filter((r) => !["Atendida", "Cancelada"].includes(r.status))
      .length,
    // estes números vão inteiros no pedido da análise por IA: da obra, só o nome
    projetos: obras.map(({ id, nome }) => ({ id, nome })),
  };
}
