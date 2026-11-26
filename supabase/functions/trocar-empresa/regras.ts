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

/**
 * A sessão emitida pelo magic link é do auth user do JWT? O link sai pelo
 * e-mail, e o e-mail pode ter mudado de conta no Auth entre a conferência e a
 * emissão: devolver a sessão de outra conta entregaria a identidade dela. Sem
 * access token também não serve (é falha de emissão).
 */
export function sessaoEhDoChamador(
  session: { access_token?: unknown; user?: { id?: unknown } | null } | null | undefined,
  authUserId: string
): boolean {
  if (!authUserId || !session?.access_token) return false;
  return session.user?.id === authUserId;
}

// deno-lint-ignore no-explicit-any
type Admin = any;

/**
 * Encerra (escopo "local": só ela) a sessão emitida para a conta errada, como o
 * `sessaoDoLogin` do `_shared/sessoes-auth.ts` faz no login. Best-effort: nunca
 * lança (quem chama já vai responder a falha de emissão) e o log não leva o
 * token.
 */
export async function encerrarSessaoAlheia(admin: Admin, accessToken: string): Promise<void> {
  if (!accessToken) return;
  try {
    const { error } = await admin.auth.admin.signOut(accessToken, "local");
    if (error) {
      console.error(
        "[trocar-empresa] encerrar sessão alheia:",
        String(error.message ?? "erro").replaceAll(accessToken, "[token]")
      );
    }
  } catch (e) {
    console.error(
      "[trocar-empresa] encerrar sessão alheia:",
      String((e as Error)?.message ?? "erro").replaceAll(accessToken, "[token]")
    );
  }
}
