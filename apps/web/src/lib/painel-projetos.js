/** Números do quadro de Projetos do Painel (dashboard/widgets/WidgetDashProjetos.jsx). */
import { normalizarTexto } from "./busca";
import { diaCalendario } from "./data-calendario";
import { estaVencido } from "./financeiro-utils";

// Cada empresa escolhe o nome das situações, e o cadastro só separa aberta, ganha e perdida: se a obra acabou ou
// parou, quem diz é o nome (regra do dono, 28/12/2026).
const CONCLUIDA = /concluid|entregue|finalizad|encerrad/;
const PAUSADA = /pausad|suspens|paralisad/;
const CANCELADA = /perdid|cancelad/;

function grupo(nome, tipo, arquivado) {
  const n = normalizarTexto(nome);
  if (CONCLUIDA.test(n)) return "concluida";
  if (PAUSADA.test(n)) return "pausada";
  return arquivado || tipo === "perdido" || CANCELADA.test(n) ? "fora" : "ativa";
}

const somar = (lista) =>
  lista.reduce((total, p) => total + (p.valor_contrato ?? p.valor_estimado ?? 0), 0);

export async function carregarPainelProjetos(sigo, empresaId, hoje = new Date()) {
  const daEmpresa = { empresa_id: empresaId };
  const [lista, situacoes] = await Promise.all([
    sigo.entities.Projeto.filter(daEmpresa),
    sigo.entities.StatusProjeto.filter(daEmpresa),
  ]);

  const porId = new Map(situacoes.map((s) => [s.id, s]));
  const projetos = lista.map((p) => {
    const situacao = porId.get(p.status_id);
    const nome = situacao?.nome || p.status_nome || "Sem situação";
    return { ...p, situacao: nome, grupo: grupo(nome, situacao?.tipo, p.arquivado) };
  });
  const [ativos, concluidos, pausados] = ["ativa", "concluida", "pausada"].map((g) =>
    projetos.filter((p) => p.grupo === g)
  );

  const porStatus = new Map();
  for (const { situacao } of projetos) porStatus.set(situacao, (porStatus.get(situacao) || 0) + 1);

  return {
    total: projetos.length,
    ativos: ativos.length,
    concluidos: concluidos.length,
    pausados: pausados.length,
    // `data_fechamento_prevista` é a previsão de fechar a VENDA, herdada da oportunidade: o prazo é o do contrato
    atrasados: ativos.filter((p) => estaVencido(p.data_vencimento_contrato, diaCalendario(hoje)))
      .length,
    valorTotal: somar(projetos),
    valorAtivos: somar(ativos),
    porStatus: Array.from(porStatus, ([name, value]) => ({ name, value })),
  };
}
