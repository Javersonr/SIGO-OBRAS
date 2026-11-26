/**
 * auth-bridge — ponte entre o login custom (usuario_custom) e o Supabase Auth.
 *
 * Por quê: o projeto usa chaves assimétricas (JWKS), então só o Supabase assina
 * JWT válido. Em vez de assinar token na mão, garantimos um auth.users espelho
 * e geramos a sessão real por magic link admin-side (emitirSessaoSemSenha). O
 * JWT resultante carrega app_metadata.empresa_id, que a RLS
 * (current_empresa_id em 0014) lê.
 *
 * A senha do SIGO NÃO vai para o Auth (Lote 3): a conta-espelho nasce com uma
 * senha aleatória que ninguém conhece. Antes a ponte copiava a senha digitada a
 * cada login, e isso (a) deixava entrar direto no /auth/v1/token, furando o
 * limite de tentativas do SIGO (C-04), e (b) derrubava todas as sessões do
 * usuário a cada login, porque o GoTrue faz logout geral em toda troca de senha.
 *
 * Tudo aqui é "best-effort": o chamador deve envolver em try/catch e, se falhar,
 * seguir o login como antes (sem sessão).
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { findAuthUserIdByEmail, senhaAleatoriaAuth, sessaoDoLogin } from "./sessoes-auth.ts";

// Reexporta para quem já importava daqui.
export { findAuthUserIdByEmail, senhaAleatoriaAuth };

// deno-lint-ignore no-explicit-any
type Admin = any;

const getUrl = () => Deno.env.get("SUPABASE_URL") ?? "";
const getAnon = () => Deno.env.get("SUPABASE_ANON_KEY") ?? "";

export interface ContaAuth {
  authUserId: string;
  /** E-mail da PRÓPRIA conta do Auth (é por ele que o magic link sai). */
  emailAuth: string;
  /** app_metadata.empresa_id ANTES desta atualização (conta nova = null). */
  empresaAnterior: string | null;
}

/** Lê e-mail e empresa gravada da conta do Auth (antes de qualquer atualização). */
async function lerConta(admin: Admin, id: string) {
  const { data, error } = await admin.auth.admin.getUserById(id);
  if (error) throw error;
  const user = data?.user;
  if (!user) throw new Error("conta do Auth não encontrada");
  const meta = (user.app_metadata || {}) as Record<string, unknown>;
  const empresa = typeof meta.empresa_id === "string" && meta.empresa_id ? meta.empresa_id : null;
  return { email: (user.email as string) || "", empresaAnterior: empresa };
}

/**
 * Garante o auth.users espelho com o app_metadata. Conta nova nasce com senha
 * aleatória; conta existente recebe SÓ app_metadata (+ e-mail confirmado) —
 * nunca senha, para não derrubar as outras sessões nem reabrir o login direto.
 * app_metadata NÃO é editável pelo usuário (seguro p/ guardar empresa_id/perfil).
 *
 * Sem o auth_user_id salvo, reaproveita a conta que já existir com o e-mail —
 * mas só depois de derrubar as sessões dela (adotarContaPorEmail), porque ela
 * pode ter vindo de um cadastro público no Auth feito por outra pessoa.
 */
export async function ensureAuthUser(
  admin: Admin,
  opts: {
    email: string;
    authUserId?: string | null;
    appMetadata: Record<string, unknown>;
  }
): Promise<ContaAuth> {
  const { email, appMetadata } = opts;
  let id = opts.authUserId || null;
  let adotar = false;

  if (!id) {
    id = await findAuthUserIdByEmail(admin, email);
    if (!id) {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: senhaAleatoriaAuth(),
        email_confirm: true,
        app_metadata: appMetadata,
      });
      if (!error) {
        return {
          authUserId: data.user.id,
          emailAuth: data.user.email || email,
          empresaAnterior: null,
        };
      }
      // corrida: pode ter sido criado entre a busca e o create
      id = await findAuthUserIdByEmail(admin, email);
      if (!id) throw error;
    }
    adotar = true;
  }

  const conta = await lerConta(admin, id);
  if (adotar) await adotarContaPorEmail(admin, id);

  // ban_duration "none": autocorreção (Lote 3). O gatilho da 0182 bane a conta
  // de quem perde o acesso e tira o banimento quando ele volta, mas há caminhos
  // que o gatilho não vê (ex.: usuário apagado e cadastrado de novo com o mesmo
  // e-mail). Quem chega aqui já passou pela conferência do vínculo ativo do
  // login, então a conta não pode continuar banida.
  const { error } = await admin.auth.admin.updateUserById(id, {
    email_confirm: true,
    app_metadata: appMetadata,
    ban_duration: "none",
  });
  if (error) throw error;
  return { authUserId: id, emailAuth: conta.email, empresaAnterior: conta.empresaAnterior };
}

/**
 * Conta do Auth achada pelo e-mail, ainda sem vínculo com usuario_custom. Quem a
 * criou (ex.: signup público com o e-mail de um usuário SIGO) pode ter sessão
 * aberta nela, e o refresh token passaria a sair com o empresa_id que a ponte
 * vai gravar. Então troca a senha por uma aleatória SEM app_metadata — o GoTrue
 * encerra todas as sessões e refresh tokens nessa troca, e quem criou a conta
 * perde também a senha que conhecia. Falha lança antes do app_metadata ser
 * gravado — o próximo login tenta de novo. Tira também o banimento (ver
 * ensureAuthUser): o login já conferiu o vínculo ativo antes de chegar aqui.
 */
async function adotarContaPorEmail(admin: Admin, id: string) {
  const { error } = await admin.auth.admin.updateUserById(id, {
    password: senhaAleatoriaAuth(),
    email_confirm: true,
    ban_duration: "none",
  });
  if (error) throw error;
}

/**
 * Emite uma sessão SEM a senha. Gera um magic link admin-side (não envia
 * e-mail) e troca o hashed_token por uma sessão via verifyOtp — o que NÃO
 * derruba as outras sessões. O access_token sai já com o app_metadata ATUAL.
 */
export async function emitirSessaoSemSenha(admin: Admin, email: string) {
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error) throw error;
  const hashed = data?.properties?.hashed_token;
  if (!hashed) throw new Error("generateLink não retornou hashed_token");
  const anon = createClient(getUrl(), getAnon(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: vd, error: ve } = await anon.auth.verifyOtp({
    type: "magiclink",
    token_hash: hashed,
  });
  if (ve) throw ve;
  return vd.session;
}

/**
 * Atualiza só o app_metadata (empresa_id/perfil/is_super_admin) do auth.users —
 * sem mexer na senha. Usado na troca de empresa. Exige o id do auth user (o do
 * token do chamador): nunca procura a conta pelo e-mail, senão daria empresa_id
 * a uma conta do Auth que a ponte não criou. Devolve a empresa que estava
 * gravada ANTES (null se nenhuma), para decidir se as outras sessões caem.
 */
export async function atualizarAppMetadataEmpresa(
  admin: Admin,
  opts: {
    authUserId: string;
    empresa_id: string;
    perfil: string;
    is_super_admin: boolean;
  }
): Promise<string | null> {
  const { empresaAnterior } = await lerConta(admin, opts.authUserId);
  const { error } = await admin.auth.admin.updateUserById(opts.authUserId, {
    app_metadata: {
      empresa_id: opts.empresa_id,
      perfil: opts.perfil,
      is_super_admin: !!opts.is_super_admin,
    },
  });
  if (error) throw error;
  return empresaAnterior;
}

/**
 * Fluxo completo do login: garante o usuário no Auth + emite a sessão sem
 * senha. Persiste o auth_user_id de volta em usuario_custom se ainda não estava
 * salvo. Se a empresa mudou em relação à gravada, derruba as OUTRAS sessões
 * (ver deveDerrubarOutrasSessoes). Retorna a sessão (ou lança — o chamador
 * trata como best-effort).
 */
export async function montarSessao(
  admin: Admin,
  opts: {
    email: string;
    usuarioCustomId: string;
    authUserId?: string | null;
    empresa_id: string;
    perfil: string;
    is_super_admin: boolean;
  }
) {
  const appMetadata = {
    empresa_id: opts.empresa_id,
    perfil: opts.perfil,
    is_super_admin: !!opts.is_super_admin,
  };
  const conta = await ensureAuthUser(admin, {
    email: opts.email,
    authUserId: opts.authUserId,
    appMetadata,
  });
  if (conta.authUserId !== opts.authUserId) {
    await admin
      .from("usuario_custom")
      .update({ auth_user_id: conta.authUserId })
      .eq("id", opts.usuarioCustomId);
  }
  // Pelo e-mail da PRÓPRIA conta do Auth (o do cadastro pode divergir) e
  // conferindo o id: o magic link nunca pode abrir a sessão de outra conta.
  // sessaoDoLogin decide a derrubada das outras sessões ANTES de emitir e cuida
  // das falhas (ver lá).
  const emailAuth = conta.emailAuth || opts.email;
  return await sessaoDoLogin(admin, {
    emitir: () => emitirSessaoSemSenha(admin, emailAuth),
    authUserId: conta.authUserId,
    email: emailAuth,
    empresaAnterior: conta.empresaAnterior,
    empresaNova: opts.empresa_id,
  });
}
