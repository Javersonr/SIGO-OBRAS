/**
 * Regras puras do redefinir-senha-admin (sem I/O; testadas em regras.test.ts).
 */
import { PERFIL_HOLDING, PERFIS_ADMINISTRADOR } from "../_shared/perfis.ts";
import { motivoSenhaFraca } from "../_shared/politica-senha.ts";

/**
 * Senha que o admin mandou no corpo:
 *  - ausente/vazia → o sistema gera uma aleatória (`senha: null`);
 *  - presente → sem os espaços das pontas (como antes) e com a política única
 *    de senha (antes bastavam 6 caracteres).
 * Em qualquer caso a senha fica PROVISÓRIA: quem a definiu (o admin) também a
 * conhece, então o dono da conta tem de trocá-la no primeiro acesso. O
 * `forcar_troca` do corpo continua aceito, mas não desliga mais isso (C-08).
 */
export function senhaDoAdmin(
  novaSenha: unknown
): { ok: true; senha: string | null; provisoria: true } | { ok: false; erro: string } {
  if (novaSenha === undefined || novaSenha === null || novaSenha === "") {
    return { ok: true, senha: null, provisoria: true };
  }
  if (typeof novaSenha !== "string") return { ok: false, erro: motivoSenhaFraca(novaSenha)! };
  const senha = novaSenha.trim();
  const motivo = motivoSenhaFraca(senha);
  if (motivo) return { ok: false, erro: motivo };
  return { ok: true, senha, provisoria: true };
}

/**
 * Com este vínculo, a pessoa define as senhas dos usuários da empresa: administrador (Admin ou Admin Holding) ou dono
 * da conta. O gerenciar-usuario usa a mesma regra.
 */
export const controlaCredenciais = (v: {
  perfil: string | null;
  is_owner: boolean | null;
}): boolean => v.is_owner === true || PERFIS_ADMINISTRADOR.includes(String(v.perfil));

export interface VinculoAtivo {
  empresa_id: string;
  perfil: string | null;
  is_owner: boolean | null;
}

/**
 * Por que o chamador (que não é super admin) não define a senha do alvo; null = pode. Recebe os vínculos ATIVOS dos dois.
 *
 * A senha é uma só e abre todas as empresas em que o alvo entra. Então, em cada uma delas, o chamador precisa:
 *   - administrar ou ser dono: senão entraria como o alvo numa empresa que não é dele;
 *   - ser dono, se o alvo for dono (C-08);
 *   - ser Admin Holding, se o alvo for: o perfil enxerga as outras empresas do grupo.
 */
export function motivoSemControle(chamador: VinculoAtivo[], alvo: VinculoAtivo[]): string | null {
  const falta = (exige: (v: VinculoAtivo) => boolean, tem: (v: VinculoAtivo) => boolean) =>
    alvo.some((v) => exige(v) && !chamador.some((c) => c.empresa_id === v.empresa_id && tem(c)));
  const dono = (v: VinculoAtivo) => v.is_owner === true;
  const holding = (v: VinculoAtivo) => v.perfil === PERFIL_HOLDING;
  if (falta(() => true, controlaCredenciais)) {
    return "Usuário com acesso a outras empresas: peça ao suporte SIGO";
  }
  if (falta(dono, dono)) return "Só o dono da empresa pode redefinir a senha de outro dono";
  if (falta(holding, holding)) {
    return "Só outro Admin Holding ou o suporte SIGO redefine a senha de um Admin Holding";
  }
  return null;
}
