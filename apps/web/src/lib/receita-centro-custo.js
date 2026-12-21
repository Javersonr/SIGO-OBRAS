/**
 * Centro de custo da Receita (tabela `transacao_financeira`:
 * `centro_custo_id` uuid FK + `centro_custo_nome` text).
 *
 * O campo aparecia no formulário, mas nada era gravado. Estas duas funções
 * são o par usado por ReceitasTab, no mesmo padrão da Despesa: uma monta o
 * que vai para o banco (criar, editar e cada parcela) e a outra devolve o
 * valor do formulário ao editar uma receita existente.
 */

/**
 * Formulário → par gravado no banco. Vazio/ausente vira `null` para o update
 * conseguir limpar o vínculo (chave omitida não apaga nada).
 */
export function centroCustoParaGravar(form) {
  return {
    centro_custo_id: form?.centro_custo_id || null,
    centro_custo_nome: form?.centro_custo_nome || null,
  };
}

/**
 * Receita já gravada → valores do formulário (strings, pois o combobox é
 * controlado). Receitas antigas só têm o texto livre `centro_custo`, que
 * serve de nome quando `centro_custo_nome` não existe.
 */
export function centroCustoDoItem(item) {
  return {
    centro_custo_id: item?.centro_custo_id || "",
    centro_custo_nome: item?.centro_custo_nome || item?.centro_custo || "",
  };
}
