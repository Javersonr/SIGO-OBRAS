import { sigo, supabase } from "@/api/sigoClient";

/**
 * As pessoas ativas da empresa, por nome: `id` (do vínculo), `usuario_email`, `nome_completo` e `perfil`.
 * Vem da função pessoas_da_empresa (0212), porque a tabela usuario_empresa só devolve a cada um o próprio
 * cadastro (0115). Se a função falhar, segue com o que a tabela devolve: a tela perde os colegas, mas não o
 * cadastro da própria pessoa, de que o filtro "Meus" depende.
 */
export async function pessoasDaEmpresa(empresaId) {
  const { data, error } = await supabase.rpc("pessoas_da_empresa", { p_empresa_id: empresaId });
  if (!error) return data || [];
  console.warn("[pessoas da empresa]", error.message);
  return sigo.entities.UsuarioEmpresa.filter({ empresa_id: empresaId, ativo: true });
}
