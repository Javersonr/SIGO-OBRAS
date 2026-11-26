/**
 * usuario-request — identifica o usuário SIGO da requisição.
 *
 * O frontend manda o JWT da sessão Supabase Auth (emitida pelo login-custom
 * via auth-bridge). Validamos o JWT e cruzamos com usuario_custom pelo
 * auth_user_id para saber quem é e se é super admin — nunca só pelo e-mail do
 * token, que um cadastro público no Auth pode repetir.
 *
 * Desde o Lote 3 (C-02) também confere o vínculo da empresa da sessão, com a
 * MESMA regra da guarda do banco (0182, avaliarAcessoInterno): quem foi
 * desativado, virou "Cliente" ou perdeu o super admin deixa de usar as funções
 * na hora, e não só quando o token expira.
 * null = sem sessão válida ou sem acesso.
 */
import { createAdminClient } from "./supabase-admin.ts";
import { getCallerFromJWT, type Caller } from "./auth-jwt.ts";
import {
  avaliarAcessoInterno,
  precisaDoVinculo,
  type UsuarioInterno,
  type VinculoInterno,
} from "./acesso-interno.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;

const CAMPOS_USUARIO = "email, is_super_admin, ativo, deleted_at";

/**
 * Linhas de usuario_custom candidatas do token, pelo critério de
 * usuarioCustomDoCaller e da 0182: 1º as NÃO apagadas ligadas à conta pelo
 * auth_user_id; sem nenhuma, as NÃO apagadas com o e-mail do token e sem conta
 * ligada (usuário recriado) — essas só se o app_metadata (gravado só pelo
 * servidor) mostra que a conta é da ponte do login (empresa ou super admin).
 * Devolve LISTA, e não maybeSingle: o e-mail não é único desde a 0023 e a
 * guarda do banco aceita se ALGUMA linha viva e ativa der o acesso. Erro lança.
 */
async function cadastrosDoCaller(admin: Admin, caller: Caller): Promise<UsuarioInterno[]> {
  const { data: porConta, error } = await admin
    .from("usuario_custom")
    .select(CAMPOS_USUARIO)
    .eq("auth_user_id", caller.user_id)
    .is("deleted_at", null);
  if (error) throw error;
  if (porConta?.length) return porConta;

  if (!caller.email || (!caller.empresa_id && !caller.is_super_admin)) return [];
  const alvo = caller.email.toLowerCase();
  // `ilike` sem curinga pega o e-mail gravado com outra caixa; a igualdade
  // exata (e a dos curingas `_`/`%`) é conferida logo abaixo.
  const { data: porEmail, error: errEmail } = await admin
    .from("usuario_custom")
    .select(CAMPOS_USUARIO)
    .ilike("email", caller.email)
    .is("auth_user_id", null)
    .is("deleted_at", null);
  if (errEmail) throw errEmail;
  return ((porEmail ?? []) as UsuarioInterno[]).filter(
    (u) => String(u?.email ?? "").toLowerCase() === alvo
  );
}

/** Vínculos da empresa com os e-mails das linhas vivas e ativas (comparação exata na regra pura). */
async function vinculosDaEmpresa(
  admin: Admin,
  empresaId: string,
  emails: string[]
): Promise<VinculoInterno[]> {
  const todos: VinculoInterno[] = [];
  for (const email of emails) {
    const { data, error } = await admin
      .from("usuario_empresa")
      .select("usuario_email, empresa_id, perfil, ativo, deleted_at")
      .eq("empresa_id", empresaId)
      .ilike("usuario_email", email)
      .is("deleted_at", null);
    if (error) throw error;
    todos.push(...(data ?? []));
  }
  return todos;
}

export async function usuarioDaRequisicao(
  req: Request
): Promise<{ email: string; is_super_admin: boolean; empresa_id: string | null } | null> {
  const caller = await getCallerFromJWT(req);
  if (!caller) return null;
  const admin = createAdminClient();
  let usuarios: UsuarioInterno[];
  try {
    usuarios = await cadastrosDoCaller(admin, caller);
  } catch (e) {
    console.error("[usuario-request] erro consultando usuario_custom:", (e as Error)?.message);
    return null;
  }
  const vivas = usuarios.filter((u) => u && u.ativo === true && !u.deleted_at);
  if (!vivas.length) return null;

  let vinculos: VinculoInterno[] = [];
  if (
    precisaDoVinculo({ empresaId: caller.empresa_id, superAdminNoToken: caller.is_super_admin })
  ) {
    const emails = [
      ...new Set(vivas.map((u) => String(u.email ?? "").toLowerCase()).filter(Boolean)),
    ];
    try {
      vinculos = await vinculosDaEmpresa(admin, caller.empresa_id as string, emails);
    } catch (e) {
      console.error("[usuario-request] erro consultando usuario_empresa:", (e as Error)?.message);
      return null;
    }
  }

  const { motivo, usuario } = avaliarAcessoInterno({
    usuarios: vivas,
    vinculos,
    empresaId: caller.empresa_id,
    superAdminNoToken: caller.is_super_admin,
  });
  if (motivo || !usuario?.email) {
    if (motivo) console.warn("[usuario-request] acesso recusado:", motivo);
    return null;
  }
  // super admin: vale se ALGUMA linha viva e ativa for (o mesmo da guarda)
  return {
    email: usuario.email,
    is_super_admin: vivas.some((u) => u.is_super_admin === true),
    // empresa ATIVA da sessão (troca de empresa reemite o JWT com a nova)
    empresa_id: caller.empresa_id,
  };
}
