/**
 * sessoes-auth — sessões do Supabase Auth da conta-espelho de cada usuário.
 *
 * Desde o Lote 3 a senha do SIGO NÃO vai mais para o Auth: a conta-espelho tem
 * uma senha aleatória que ninguém conhece (login direto no /auth/v1/token com
 * a senha do SIGO deixou de funcionar — C-04) e a sessão sai por magic link
 * admin-side (auth-bridge.emitirSessaoSemSenha).
 *
 * Fatos do GoTrue em que isto se apoia:
 *  - `admin.updateUserById(id, { password })` encerra TODAS as sessões do
 *    usuário — é o "logout por id" que a API não oferece;
 *  - `admin.signOut(jwt, "others")` encerra as outras sessões do dono do jwt e
 *    mantém a dele.
 *
 * O access token já emitido segue aceito pelo PostgREST até expirar (JWT sem
 * estado, ~1h); getCallerFromJWT já o recusa, pois consulta o Auth.
 *
 * Sem imports de URL (só o `admin` injetado): roda no Node p/ teste.
 */

// deno-lint-ignore no-explicit-any
type Admin = any;

/** Senha da conta-espelho: 32 bytes aleatórios em base64url (ninguém a conhece nem a usa). */
export function senhaAleatoriaAuth(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Procura o id do auth.users pelo email (listUsers — sem filtro nativo). */
export async function findAuthUserIdByEmail(admin: Admin, email: string): Promise<string | null> {
  const alvo = (email || "").toLowerCase();
  for (let page = 1; page <= 5; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error || !data?.users) break;
    const u = data.users.find((x: { email?: string }) => (x.email || "").toLowerCase() === alvo);
    if (u) return u.id;
    if (data.users.length < 1000) break;
  }
  return null;
}

/**
 * Aparelhos (decisão do dono): duas sessões na MESMA empresa convivem; entrar
 * (login ou troca) numa empresa DIFERENTE da gravada no app_metadata derruba as
 * outras. Motivo: o app_metadata é do USUÁRIO, não da sessão — um aparelho na
 * empresa A receberia as claims da empresa B no próximo refresh do token e
 * passaria a ver a outra empresa sem ter escolhido. Primeira sessão (nenhuma
 * empresa gravada) não tem o que derrubar.
 */
export function deveDerrubarOutrasSessoes(
  empresaAnterior: string | null | undefined,
  empresaNova: string
): boolean {
  if (!empresaAnterior) return false;
  return empresaAnterior !== empresaNova;
}

/**
 * Encerra as OUTRAS sessões do dono do `accessToken` (a dele continua). Uma
 * nova tentativa se falhar; nunca lança (a sessão nova já foi emitida e o login
 * não pode falhar por isso) e o log nunca leva o token. Devolve se conseguiu.
 */
export async function derrubarOutrasSessoes(admin: Admin, accessToken: string): Promise<boolean> {
  if (!accessToken) {
    console.error("[sessoes-auth] derrubar outras sessões: sem token");
    return false;
  }
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    try {
      const { error } = await admin.auth.admin.signOut(accessToken, "others");
      if (!error) return true;
      console.error(
        `[sessoes-auth] derrubar outras sessões (tentativa ${tentativa}):`,
        String(error.message ?? "erro").replaceAll(accessToken, "[token]")
      );
    } catch (e) {
      console.error(
        `[sessoes-auth] derrubar outras sessões (tentativa ${tentativa}):`,
        String((e as Error)?.message ?? "erro").replaceAll(accessToken, "[token]")
      );
    }
  }
  return false;
}

/**
 * Derruba TODAS as sessões do usuário depois de troca ou redefinição de senha:
 * quem roubou uma sessão (ou conhecia a senha antiga) perde o refresh token.
 * Faz isso trocando a senha da conta-espelho por outra aleatória — sem emitir
 * sessão descartável e sem depender da senha do usuário.
 *
 * Sem o authUserId, acha a conta pelo e-mail (como sempre fez). Lança em erro:
 * o chamador envolve em try/catch e só registra — a senha do SIGO já foi
 * trocada e isso não pode virar falha para o usuário.
 */
export async function revogarSessoesAuth(
  admin: Admin,
  opts: { email: string; authUserId?: string | null }
): Promise<void> {
  const id = opts.authUserId || (await findAuthUserIdByEmail(admin, opts.email));
  if (!id) return; // sem espelho no Auth = nenhuma sessão emitida
  const { error } = await admin.auth.admin.updateUserById(id, { password: senhaAleatoriaAuth() });
  if (error) throw error;
}

/** O GoTrue recusou por limite de requisições (HTTP 429)? */
export function ehLimiteDoAuth(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { status?: unknown }).status === 429;
}
