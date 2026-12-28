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
 * O que falta para o chamador (que não é super admin) controlar a credencial do alvo; null = controla. Recebe os
 * vínculos ATIVOS dos dois.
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

/** A mesma frase para quem não existe, é de outra empresa ou saiu de todas: não conta quem usa o SIGO. */
export const FORA_DO_ALCANCE = "Você não administra nenhuma empresa em que este usuário entra.";

/**
 * Por que a senha do alvo não pode ser redefinida; null = pode.
 *
 * Quem não é super admin só alcança quem entra HOJE numa empresa que ele administra. Conta de quem saiu ganha senha nova
 * no cadastro (gerenciar-usuario): redefinir aqui deixava quem criou a conta mandar nela para sempre, e a senha dele
 * valia na empresa que cadastrasse a pessoa depois.
 */
export function motivoDaRecusa(p: {
  superAdmin: boolean;
  /** vínculos ativos do chamador */
  chamador: VinculoAtivo[];
  /** conta do alvo; null = não existe */
  conta: { ativo: boolean | null; is_super_admin: boolean | null } | null;
  /** vínculos ativos do alvo */
  alvo: VinculoAtivo[];
}): string | null {
  const { conta } = p;
  if (p.superAdmin) {
    if (!conta) return "Usuário não encontrado.";
    if (conta.ativo === true) return null;
    // o cadastro não reativa um super admin (gerenciar-usuario): remover tiraria dele o que ainda tem
    return conta.is_super_admin === true
      ? "Esta conta é de um super administrador desativado: ela não é reativada por aqui."
      : "Esta conta está desativada. Para reativar, remova o usuário da empresa e cadastre de novo.";
  }
  const emComum = p.alvo.some((v) =>
    p.chamador.some((c) => c.empresa_id === v.empresa_id && controlaCredenciais(c))
  );
  if (!conta || !emComum) return FORA_DO_ALCANCE;
  if (conta.is_super_admin === true) {
    return "Só um super administrador redefine a senha de outro super administrador.";
  }
  const semControle = motivoSemControle(p.chamador, p.alvo);
  if (semControle) return semControle;
  return conta.ativo === true
    ? null
    : "Esta conta está desativada. Peça ao suporte do SIGO para reativar.";
}
