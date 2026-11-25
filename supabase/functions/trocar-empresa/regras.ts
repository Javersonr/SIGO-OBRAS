/**
 * Regras puras do trocar-empresa (sem I/O; testadas em regras.test.ts).
 */
import { ehPerfilCliente } from "../_shared/perfis.ts";

export interface VinculoTroca {
  perfil: string | null;
  is_owner: boolean | null;
  grupo_id: string | null;
}

/**
 * Decide com que vínculo a troca acontece.
 *  - vínculo de staff: troca com ele;
 *  - sem vínculo: só o super admin (entra como Admin, sem ser dono);
 *  - vínculo "Cliente": quem não é super admin é recusado como se não tivesse
 *    vínculo (mesma mensagem — não revela que o vínculo existe). O Cliente usa o
 *    portal_token do login, nunca uma sessão da empresa inteira (C-01). Super
 *    admin com vínculo Cliente = super admin sem vínculo.
 */
export function vinculoParaTroca<V extends VinculoTroca>(
  vinculo: V | null | undefined,
  isSuperAdmin: boolean
): { permitido: false } | { permitido: true; vinculo: V | null } {
  const util = vinculo && !ehPerfilCliente(vinculo.perfil) ? vinculo : null;
  if (util) return { permitido: true, vinculo: util };
  if (isSuperAdmin) return { permitido: true, vinculo: null };
  return { permitido: false };
}

/** Access token do chamador (Authorization: Bearer), do mesmo jeito que o getCallerFromJWT lê. */
export function bearerDaRequisicao(req: Request): string {
  const auth = req.headers.get("authorization") || "";
  return auth.replace(/^Bearer\s+/i, "").trim();
}
