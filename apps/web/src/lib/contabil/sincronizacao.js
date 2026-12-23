// Compara o que a contabilidade DEVERIA ter (calculado a partir do Financeiro)
// com o que ESTÁ gravado, e devolve só a diferença para a função
// contabil_gravar_lancamentos. Rodar duas vezes seguidas não lança nada na segunda.

import { centavos } from "./dinheiro";
import { chaveDoEvento } from "./eventos";

function chavePartida(p) {
  return `${p.conta_id}|${p.centro_custo_id ?? ""}|${p.projeto_id ?? ""}`;
}

// Saldo líquido por conta/centro/obra: débito soma, crédito subtrai.
export function liquido(partidas) {
  const mapa = new Map();
  for (const p of partidas || []) {
    const k = chavePartida(p);
    const v = (p.natureza === "D" ? 1 : -1) * centavos(p.valor);
    const novo = (mapa.get(k) || 0) + v;
    if (novo === 0) mapa.delete(k);
    else mapa.set(k, novo);
  }
  return mapa;
}

export function mesmoLiquido(a, b) {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

export function mesDe(data) {
  return String(data).slice(0, 7);
}

function historicoDe(evento) {
  const rotulo =
    {
      despesa: "Pagamento",
      receita: "Recebimento",
      transferencia: "Transferência",
      imposto_retido: "Imposto retido pelo cliente",
      nota_recebida: "Nota recebida",
      nota_emitida: "Nota emitida",
    }[evento.tipo] || "Lançamento";
  const quem = evento.contraparte_nome ? ` - ${evento.contraparte_nome}` : "";
  const oque = evento.descricao ? `: ${evento.descricao}` : "";
  return `${rotulo}${quem}${oque}`.slice(0, 300);
}

// desejados: [{ evento, situacao, partidas }]            (calculado agora)
// gravados:  [{ evento (linha do banco), partidas }]      (todas as partidas do evento, com estornos)
// mesesFechados: Set('AAAA-MM')
// dataAjuste: 'AAAA-MM-DD' de um mês aberto, usada quando o mês do evento já fechou
export function planejarSincronizacao({ desejados, gravados, mesesFechados, dataAjuste }) {
  const fechado = (data) => mesesFechados?.has?.(mesDe(data)) ?? false;
  const atuais = new Map((gravados || []).map((g) => [chaveDoEvento(g.evento), g]));
  const itens = [];
  const resumo = {
    novos: 0,
    alterados: 0,
    removidos: 0,
    so_situacao: 0,
    iguais: 0,
    ajustes_em_mes_fechado: 0,
  };
  const vistos = new Set();

  for (const d of desejados || []) {
    const chave = chaveDoEvento(d.evento);
    vistos.add(chave);
    const atual = atuais.get(chave);
    const evento = { ...d.evento, situacao_documento: d.situacao, removido: false };
    const mesFechado = fechado(d.evento.data);
    const dataLanc = mesFechado ? dataAjuste : d.evento.data;
    const lancamento = {
      data: dataLanc,
      historico: historicoDe(d.evento),
      tipo: mesFechado ? "ajuste" : "normal",
      partidas: d.partidas,
    };

    if (!atual) {
      itens.push({ evento, lancamento });
      resumo.novos++;
      if (mesFechado) resumo.ajustes_em_mes_fechado++;
      continue;
    }

    const igual = mesmoLiquido(liquido(d.partidas), liquido(atual.partidas));
    if (igual) {
      if (atual.evento.situacao_documento !== d.situacao || atual.evento.removido) {
        itens.push({ evento });
        resumo.so_situacao++;
      } else {
        resumo.iguais++;
      }
      continue;
    }

    // O lançamento gravado pode estar em mês fechado mesmo que a data nova não esteja.
    const temGravadoEmMesFechado = (atual.partidas || []).some((p) => fechado(p.data));
    const precisaAjuste = mesFechado || temGravadoEmMesFechado;
    itens.push({
      evento,
      estornar_anteriores: true,
      data_ajuste: precisaAjuste ? dataAjuste : undefined,
      lancamento,
    });
    resumo.alterados++;
    if (precisaAjuste) resumo.ajustes_em_mes_fechado++;
  }

  // Sumiu do Financeiro (apagado, cancelado ou voltou a "Previsto"): estorna.
  for (const [chave, atual] of atuais) {
    if (vistos.has(chave)) continue;
    if (liquido(atual.partidas).size === 0) {
      if (!atual.evento.removido) itens.push({ evento: { ...atual.evento, removido: true } });
      continue;
    }
    const temGravadoEmMesFechado = (atual.partidas || []).some((p) => fechado(p.data));
    itens.push({
      evento: { ...atual.evento, removido: true },
      estornar_anteriores: true,
      data_ajuste: temGravadoEmMesFechado ? dataAjuste : undefined,
    });
    resumo.removidos++;
    if (temGravadoEmMesFechado) resumo.ajustes_em_mes_fechado++;
  }

  return { itens, resumo };
}
