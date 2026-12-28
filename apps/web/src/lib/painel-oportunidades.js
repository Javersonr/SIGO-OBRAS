/** Números do quadro de Oportunidades do Painel (dashboard/widgets/WidgetDashOportunidades.jsx). */
import { diaCalendario, ultimosSeisMeses } from "./data-calendario";

const somar = (lista) => lista.reduce((total, o) => total + (o.valor_estimado || 0), 0);

export async function carregarPainelOportunidades(sigo, empresaId, hoje = new Date()) {
  const daEmpresa = { empresa_id: empresaId };
  const [oportunidades, status] = await Promise.all([
    sigo.entities.Oportunidade.filter(daEmpresa),
    sigo.entities.StatusOportunidade.filter(daEmpresa),
  ]);

  // A ganha e a perdida vão para o arquivo e continuam valendo; a que foi arquivada sem resultado saiu da disputa,
  // e a página Oportunidades também não a mostra nem soma.
  const tipoPorStatus = new Map(status.map((s) => [s.id, s.tipo]));
  const valendo = oportunidades.filter(
    (o) => !(o.arquivado && tipoPorStatus.get(o.status_id) === "aberto")
  );
  const doTipo = (tipo) => valendo.filter((o) => tipoPorStatus.get(o.status_id) === tipo);
  const [abertas, ganhas, perdidas] = ["aberto", "ganho", "perdido"].map(doTipo);

  return {
    abertas: abertas.length,
    ganhas: ganhas.length,
    perdidas: perdidas.length,
    valorTotal: somar(abertas),
    valorGanho: somar(ganhas),
    porStatus: status
      .map((s) => ({
        name: s.nome,
        value: valendo.filter((o) => o.status_id === s.id).length,
        cor: s.cor || "#64748b",
      }))
      .filter((s) => s.value > 0),
    meses: ultimosSeisMeses(hoje).map(({ label, mes }) => ({
      label,
      count: oportunidades.filter((o) => diaCalendario(o.created_date).startsWith(mes)).length,
    })),
    total: oportunidades.length,
  };
}
