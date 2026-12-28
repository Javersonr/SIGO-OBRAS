/** Textos da busca de notas na Receita (função dfe-consultar). */

export const dataHoraBR = (d) =>
  new Date(d).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

/** Horário em que a Receita libera a próxima consulta, ou null se já está liberada. */
export function esperarReceitaAte(controle, agora = new Date()) {
  const apos = controle?.proxima_consulta_apos;
  return apos && new Date(apos) > agora ? apos : null;
}

/** Resultado de uma consulta, dito para quem não é da área. */
export function mensagemDaBusca(r) {
  if (String(r.situacao || "").startsWith("656")) {
    return "A Receita bloqueou a consulta por excesso de tentativas. Tente de novo em 1 hora.";
  }
  const novas = Number(r.notas_novas) || 0;
  const canceladas = Number(r.notas_canceladas) || 0;
  return (
    (novas ? `${novas} nota(s) nova(s) gravada(s)` : "Nenhuma nota nova") +
    (canceladas ? `, ${canceladas} cancelada(s)` : "") +
    (r.ha_mais ? ". Ainda há mais notas: clique em buscar de novo." : ".")
  );
}

/** Resultado da ligação automática com as despesas; null = banco ainda sem a migração 0205. */
export function mensagemDaConciliacao(c) {
  if (!c) return "";
  const falhas = c.falhas.length ? ` ${c.falhas.length} não puderam ser ligadas.` : "";
  return `${c.feitos} ligada(s) às despesas; ${c.revisar} para conferir e ${c.criar} sem despesa, em Financeiro > Despesas.${falhas}`;
}

/** Função ainda não implantada no servidor chega como falha de conexão ou 404. */
export function explicarErroDaReceita(erro) {
  const msg = erro?.message || String(erro);
  if (/failed to send|function was not found|não respondeu/i.test(msg)) {
    return "Não consegui falar com o serviço de busca de notas. Confira a internet; se continuar, a função dfe-consultar ainda precisa ser implantada no servidor.";
  }
  return msg;
}

/** Percentual da fila da Receita já lido, ou null quando ainda não dá para saber. */
export function percentualDaBusca(inicio, r) {
  const de = Number(inicio);
  const ate = Number(r?.max_nsu);
  const lido = Number(r?.ultimo_nsu);
  if (inicio == null || ![de, ate, lido].every(Number.isFinite)) return null;
  if (ate <= de) return 100;
  return Math.max(0, Math.min(100, Math.floor(((lido - de) / (ate - de)) * 100)));
}

/**
 * Chama a consulta até a fila acabar e avisa o andamento a cada parte. Se uma parte falhar, o que
 * já veio está gravado e a próxima busca continua dali; o erro leva `notasGravadas`.
 */
export async function buscarTodasAsNotas(consultar, aoAvancar, maxPartes = 100) {
  const total = { notas_novas: 0, notas_canceladas: 0, ha_mais: false, situacao: "" };
  let inicio = null;
  let ultimo = null;
  for (let parte = 0; parte < maxPartes; parte++) {
    let r;
    try {
      r = await consultar();
    } catch (e) {
      e.notasGravadas = total.notas_novas;
      throw e;
    }
    total.notas_novas += Number(r.notas_novas) || 0;
    total.notas_canceladas += Number(r.notas_canceladas) || 0;
    total.ha_mais = !!r.ha_mais;
    total.situacao = r.situacao;
    inicio ??= r.primeiro_nsu ?? null;
    aoAvancar?.({ notas: total.notas_novas, percentual: percentualDaBusca(inicio, r) });
    // sem avanço na fila, insistir só arriscaria o bloqueio da Receita
    if (!r.ha_mais || !r.ultimo_nsu || r.ultimo_nsu === ultimo) break;
    ultimo = r.ultimo_nsu;
  }
  return total;
}
