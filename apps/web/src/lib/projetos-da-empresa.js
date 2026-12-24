/**
 * Obras da empresa para escolher numa lista, por nome, sem as arquivadas (sem a marca conta como aberta).
 *
 * `projeto` não tem `ativo` nem `status`: pedir um deles derruba a consulta. O nome do status (`status_nome`) cada
 * empresa muda nas Configurações, então não serve para dizer que a obra está aberta.
 */
export async function obrasAbertas(sigo, empresaId) {
  const obras = await sigo.entities.Projeto.filter({ empresa_id: empresaId }, "nome");
  return obras.filter((obra) => !obra.arquivado);
}
