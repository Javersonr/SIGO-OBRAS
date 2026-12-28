/**
 * Regras puras do redefinir-senha-admin (sem I/O; testadas em regras.test.ts).
 */
import { PERFIS_ADMINISTRADOR } from "../_shared/perfis.ts";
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

export interface VinculoDono {
  empresa_id: string;
  is_owner: boolean | null;
}

/**
 * Senha de quem é DONO (is_owner) de uma empresa só é redefinida pelo dono
 * dessa mesma empresa ou por super admin real (coluna de usuario_custom).
 * Sem isso, um Admin definia a senha do dono e passava a agir como ele (C-08).
 * Vale para cada empresa em que o alvo é dono (vínculos ativos de ambos).
 */
export function podeRedefinirSenhaDeDono(opts: {
  chamadorSuperAdmin: boolean;
  vinculosChamador: VinculoDono[];
  vinculosAlvo: VinculoDono[];
}): boolean {
  if (opts.chamadorSuperAdmin === true) return true;
  const ondeChamadorEhDono = new Set(
    opts.vinculosChamador.filter((v) => Boolean(v.is_owner)).map((v) => v.empresa_id)
  );
  return opts.vinculosAlvo
    .filter((v) => Boolean(v.is_owner))
    .every((v) => ondeChamadorEhDono.has(v.empresa_id));
}
