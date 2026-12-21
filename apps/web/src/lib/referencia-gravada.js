/**
 * Referências de um lançamento que já não estão no cadastro carregado.
 *
 * O Financeiro carrega só contas e categorias ATIVAS. Um lançamento antigo pode apontar para uma
 * conta apagada (ou de uma importação velha) ou ter só o NOME do centro de custo. O detalhe mostrava
 * o nome gravado, mas o formulário de edição abria com o campo em branco — parecia que a edição
 * anterior não tinha sido salva.
 *
 * Regra que liga as duas pontas: o que `rotuloGravado` mostra é o que `nomeParaGravar` mantém.
 */

/**
 * Nome que vai para `<campo>_nome`: o do cadastro; se a referência não mudou e não está no cadastro
 * (ou o lançamento só tinha o nome, sem id), o que já estava gravado. Antes virava `null` e o nome
 * se perdia ao salvar.
 */
export function nomeParaGravar(lista, id, item, campo) {
  const doCadastro = id ? (lista || []).find((x) => x.id === id) : null;
  if (doCadastro) return doCadastro.nome || null;
  const naoTrocou = !!item && (item[`${campo}_id`] || null) === (id || null);
  return naoTrocou ? item[`${campo}_nome`] || null : null;
}

/** Contas do seletor + a conta gravada no lançamento em edição, quando ela saiu do cadastro. */
export function comContaGravada(contas, item) {
  const lista = contas || [];
  const id = item?.conta_id;
  if (!id || lista.some((c) => c.id === id)) return lista;
  const nome = item.conta_nome || "Conta";
  // lista vazia = ainda carregando (ou a carga falhou): não dá para dizer que saiu do cadastro
  return [...lista, { id, nome: lista.length ? `${nome} (fora do cadastro)` : nome }];
}

/**
 * Texto do combobox quando o valor não está na lista. Só vale para o lançamento em edição e
 * enquanto o campo não foi trocado; `null` = mostra o placeholder normal.
 *
 * O texto avisa a situação — sem o aviso, um nome solto parecia um cadastro escolhido (e os
 * relatórios, que filtram pelo id, não achavam o lançamento). Com a lista ainda vazia (carregando)
 * vai só o nome, para não acusar "fora do cadastro" à toa.
 */
export function rotuloGravado(item, form, campo, lista) {
  if (!item) return null;
  const id = item[`${campo}_id`] || null;
  if ((form?.[`${campo}_id`] || null) !== id) return null;
  // o nome do formulário vem primeiro: é ele que o salvar grava (fornecedor e centro de custo)
  const nome =
    form?.[`${campo}_nome`] ||
    item[`${campo}_nome`] ||
    (campo === "centro_custo" ? item.centro_custo : null);
  if (!nome) return null;
  if (!lista?.length) return nome;
  return `${nome} ${id ? "(fora do cadastro)" : "(sem vínculo com o cadastro)"}`;
}
