/**
 * perfis — critério comum para reconhecer o perfil "Cliente" (usuário EXTERNO
 * do Portal do Cliente). Quem tem só esse vínculo NÃO pode receber sessão do
 * Supabase Auth na empresa: a RLS só confere o empresa_id do JWT, então uma
 * sessão dessas leria o financeiro, o RH e tudo o mais da empresa. O
 * login-custom e o trocar-empresa usam ESTE teste, para não divergirem.
 * Sem imports de URL: roda no Node p/ teste.
 */

export const PERFIL_CLIENTE = "Cliente";

/** Administrador que também enxerga as outras empresas do grupo. */
export const PERFIL_HOLDING = "Admin Holding";

/** Perfis que administram a empresa: os mesmos do `usuario_eh_administrador` do banco. */
export const PERFIS_ADMINISTRADOR = ["Admin", PERFIL_HOLDING];

export function ehPerfilCliente(perfil: unknown): boolean {
  return perfil === PERFIL_CLIENTE;
}
