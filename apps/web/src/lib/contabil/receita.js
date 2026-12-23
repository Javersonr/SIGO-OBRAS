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

/** Função ainda não implantada no servidor chega como falha de conexão ou 404. */
export function explicarErroDaReceita(erro) {
  const msg = erro?.message || String(erro);
  if (/failed to send|function was not found|não respondeu/i.test(msg)) {
    return "Não consegui falar com o serviço de busca de notas. Confira a internet; se continuar, a função dfe-consultar ainda precisa ser implantada no servidor.";
  }
  return msg;
}
