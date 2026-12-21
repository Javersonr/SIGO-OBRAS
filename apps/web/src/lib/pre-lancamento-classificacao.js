/**
 * Conta, categoria e centro de custo do pré-lançamento.
 *
 * A edição do pré-lançamento usa o formulário da despesa, mas categoria e centro de custo não tinham
 * onde ser gravados: a tela fechava como se tivesse salvo e os dois voltavam em branco. Eles vão em
 * `dados_extraidos` (jsonb, sem migração) e são lidos ao reabrir e ao reconciliar.
 */

/** Formulário → chaves acrescentadas a `dados_extraidos`. */
export function classificacaoParaGravar(form, categorias) {
  const categoria = (categorias || []).find((c) => c.id === form?.categoria_id);
  return {
    categoria_id: form?.categoria_id || null,
    categoria_nome: categoria?.nome || null,
    centro_custo_id: form?.centro_custo_id || null,
    centro_custo_nome: form?.centro_custo_nome || null,
  };
}

/** `dados_extraidos` → valores do formulário. Categoria que saiu do cadastro volta em branco. */
export function classificacaoDosDados(dados, categorias) {
  const categoriaId = dados?.categoria_id || "";
  return {
    categoria_id: (categorias || []).some((c) => c.id === categoriaId) ? categoriaId : "",
    centro_custo_id: dados?.centro_custo_id || "",
    centro_custo_nome: dados?.centro_custo_nome || "",
  };
}

/**
 * Conta que abre selecionada. Conta apagada depois do pré-lançamento fica em branco: o campo já
 * aparecia vazio, mas o id antigo passava na validação e a despesa nascia sem conta válida.
 */
export function contaDoPreLancamento(preLancamento, contas) {
  const lista = contas || [];
  const id = preLancamento?.conta_financeira_id;
  if (id) return lista.some((c) => c.id === id) ? id : "";
  return lista[0]?.id || "";
}
