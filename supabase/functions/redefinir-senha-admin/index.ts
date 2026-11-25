/**
 * redefinir-senha-admin — admin reseta a senha de outro usuário
 *
 * Fluxo:
 *   1. Exige o access token do chamador (Authorization: Bearer): o ADMIN é o
 *      dono do token. Recebe { alvo_id, nova_senha?, forcar_troca? } OU o
 *      formato legacy { usuario_email, nova_senha? }. `admin_id` do corpo é
 *      ignorado (antes decidia quem era o admin — qualquer um se passava por ele).
 *   2. Confirma que o admin está ativo e tem privilégio (perfil "Admin"/Owner
 *      na mesma empresa do alvo, OU is_super_admin). Só super admin redefine a
 *      senha de outro super admin — e a de quem tem vínculo ativo em alguma
 *      empresa onde o chamador NÃO é Admin/Owner (a senha nova abriria também
 *      essas empresas para quem redefiniu). Senha de quem é DONO de uma empresa
 *      só o dono dessa empresa (ou super admin) redefine (regras.ts, C-08).
 *   3. Se `nova_senha` vier: usa ela (política única de senha, _shared/politica-senha)
 *      Se não vier: gera senha aleatória de 12 chars
 *   4. Salva senha_hash + senha_provisoria = true SEMPRE (quem definiu também
 *      conhece a senha; `forcar_troca` do corpo é aceito mas não desliga mais)
 *   5. Derruba as sessões do alvo no Auth (a senha do SIGO não vai para o Auth)
 *   6. Retorna { success, senha_provisoria, alvo_email }
 *
 * Log: registra na audit_log toda operação.
 */

import { createAdminClient } from "../_shared/supabase-admin.ts";
import { hashPassword, generateProvisionalPassword } from "../_shared/passwords.ts";
import { preflightResponse, ok, fail, withCors } from "../_shared/cors.ts";
import { revogarSessoesAuth } from "../_shared/sessoes-auth.ts";
import { revogarConectorDoUsuario } from "../_shared/conector/revogar.ts";
import { getCallerFromJWT, usuarioCustomDoCaller } from "../_shared/auth-jwt.ts";
import { podeRedefinirSenhaDeDono, senhaDoAdmin } from "./regras.ts";

interface RedefinirBody {
  alvo_id?: string;
  usuario_email?: string; // formato legacy — frontend antigo manda email do alvo
  nova_senha?: string;
  forcar_troca?: boolean;
}

Deno.serve(
  withCors(async (req) => {
    if (req.method === "OPTIONS") return preflightResponse();
    if (req.method !== "POST") return fail("Método não permitido", 405);

    const caller = await getCallerFromJWT(req);
    if (!caller) return fail("Sessão inválida ou expirada. Faça login novamente.", 401);

    let body: RedefinirBody;
    try {
      body = await req.json();
    } catch {
      return fail("Payload inválido", 400);
    }

    // forcar_troca segue aceito no corpo, mas a senha definida pelo admin é
    // sempre provisória (senhaDoAdmin).
    const { alvo_id, usuario_email, nova_senha } = body;
    if (!alvo_id && !usuario_email) {
      return fail("Informe alvo_id ou usuario_email do alvo", 400);
    }
    const escolha = senhaDoAdmin(nova_senha);
    if (!escolha.ok) return fail(escolha.erro, 400);

    const supabase = createAdminClient();

    // 1. Carrega admin (do TOKEN, nunca do corpo) e alvo (por id ou email)
    const alvoQuery = supabase
      .from("usuario_custom")
      .select(
        "id, email, nome_completo, empresa_id, is_super_admin, ativo, deleted_at, auth_user_id"
      )
      .is("deleted_at", null);

    let admin;
    let alvo;
    try {
      const [adminDoToken, { data: alvoData }] = await Promise.all([
        usuarioCustomDoCaller(
          supabase,
          caller,
          "id, email, nome_completo, empresa_id, is_super_admin, ativo, deleted_at, auth_user_id"
        ),
        alvo_id
          ? alvoQuery.eq("id", alvo_id).maybeSingle()
          : alvoQuery.eq("email", (usuario_email || "").toLowerCase().trim()).maybeSingle(),
      ]);
      admin = adminDoToken;
      alvo = alvoData;
    } catch (e) {
      console.error("[redefinir-senha-admin] erro carregando usuários:", (e as Error)?.message);
      return fail("Erro interno", 500);
    }

    if (!admin || !admin.ativo) return fail("Admin inválido", 403);
    if (!alvo || !alvo.ativo) return fail("Usuário alvo inválido", 404);
    if (admin.id === alvo.id) {
      return fail("Use alterar-senha para mudar a própria senha", 400);
    }

    // Admin comum não mexe na senha de super admin (seria tomar a conta dele)
    if (alvo.is_super_admin === true && admin.is_super_admin !== true) {
      return fail("Sem permissão para redefinir senha deste usuário", 403);
    }

    // 2. Verifica privilégios do admin
    let autorizado = admin.is_super_admin === true;

    if (!autorizado) {
      // Admin precisa ter perfil Admin/Owner na empresa do alvo
      const { data: vinculo } = await supabase
        .from("usuario_empresa")
        .select("perfil, is_owner")
        .eq("usuario_email", admin.email)
        .eq("empresa_id", alvo.empresa_id)
        .eq("ativo", true)
        .is("deleted_at", null)
        .maybeSingle();

      autorizado = !!(vinculo && (vinculo.is_owner || vinculo.perfil === "Admin"));
    }

    if (!autorizado) {
      return fail("Sem permissão para redefinir senha deste usuário", 403);
    }

    // 2b. Alvo com acesso a empresa que o chamador NÃO administra: redefinir
    //     daria ao chamador a conta do alvo também lá (troca de empresa).
    //     Só o super admin (suporte SIGO) redefine a senha desse usuário.
    if (admin.is_super_admin !== true) {
      const [vincAlvo, vincAdmin] = await Promise.all([
        supabase
          .from("usuario_empresa")
          .select("empresa_id, is_owner")
          .eq("usuario_email", String(alvo.email).toLowerCase())
          .eq("ativo", true)
          .is("deleted_at", null),
        supabase
          .from("usuario_empresa")
          .select("empresa_id, perfil, is_owner")
          .eq("usuario_email", String(admin.email).toLowerCase())
          .eq("ativo", true)
          .is("deleted_at", null),
      ]);
      if (vincAlvo.error || vincAdmin.error) {
        console.error(
          "[redefinir-senha-admin] erro lendo vínculos:",
          vincAlvo.error?.message ?? vincAdmin.error?.message
        );
        return fail("Erro interno", 500);
      }
      const administradas = new Set(
        (vincAdmin.data ?? [])
          .filter((v: { perfil: string | null; is_owner: boolean | null }) =>
            Boolean(v.is_owner || v.perfil === "Admin")
          )
          .map((v: { empresa_id: string }) => v.empresa_id)
      );
      const acessoAlheio = (vincAlvo.data ?? []).some(
        (v: { empresa_id: string }) => !administradas.has(v.empresa_id)
      );
      if (acessoAlheio) {
        return fail("Usuário com acesso a outras empresas: peça ao suporte SIGO", 403);
      }
      // Dono só tem a senha redefinida pelo dono da mesma empresa (ou super
      // admin): senão um Admin tomava a conta do dono.
      if (
        !podeRedefinirSenhaDeDono({
          chamadorSuperAdmin: false,
          vinculosChamador: vincAdmin.data ?? [],
          vinculosAlvo: vincAlvo.data ?? [],
        })
      ) {
        return fail("Só o dono da empresa pode redefinir a senha de outro dono", 403);
      }
    }

    // 3. Define a senha: usa a que o admin enviou, ou gera aleatória. Nos dois
    //    casos senha_provisoria = true (o dono da conta troca no primeiro acesso).
    const usouSenhaCustomizada = escolha.senha !== null;
    const novaSenha = escolha.senha ?? generateProvisionalPassword();
    const flagProvisoria = escolha.provisoria;
    const novoHash = await hashPassword(novaSenha);
    const agora = new Date().toISOString();

    // 4. Atualiza alvo
    const { error: updateErr } = await supabase
      .from("usuario_custom")
      .update({
        senha_hash: novoHash,
        senha_provisoria: flagProvisoria,
        reset_token: null,
        reset_token_expira: null,
        reset_tentativas: 0,
        // revogação implícita do conector do Claude (0124)
        senha_alterada_em: agora,
        updated_at: agora,
      })
      .eq("id", alvo.id);

    if (updateErr) {
      console.error("Erro redefinindo senha:", updateErr);
      return fail("Erro ao redefinir senha", 500);
    }

    // Senha redefinida = sessões abertas do alvo caem (quem estava com a conta
    // dele, inclusive por sessão roubada, precisa da senha nova)
    try {
      await revogarSessoesAuth(supabase, {
        email: alvo.email,
        authUserId: alvo.auth_user_id,
      });
    } catch (e) {
      console.error("[redefinir-senha-admin] revogar sessões (não-fatal):", (e as Error)?.message);
    }

    // Conector do Claude do alvo cai junto (quem tinha a conta também tinha o Claude).
    // Limpeza explícita; se falhar, a revogação implícita (senha_alterada_em) já vale.
    try {
      await revogarConectorDoUsuario(supabase, alvo.id, "senha_redefinida_admin");
    } catch (e) {
      console.error("[redefinir-senha-admin] revogar conector (não-fatal):", (e as Error)?.message);
    }

    // 5. Audit log (best-effort, não bloqueia o sucesso)
    try {
      await supabase.from("audit_log").insert({
        empresa_id: alvo.empresa_id,
        tipo_acao: "redefinir_senha",
        entidade: "usuario_custom",
        entidade_id: alvo.id,
        descricao: usouSenhaCustomizada
          ? `Admin ${admin.email} redefiniu a senha de ${alvo.email} (senha customizada, forcar_troca=${flagProvisoria})`
          : `Admin ${admin.email} redefiniu a senha de ${alvo.email} (senha aleatória gerada)`,
        usuario_email: admin.email,
      });
    } catch (e) {
      console.warn("Falha ao gravar audit_log (não-fatal):", e);
    }

    return ok({
      // Compatibilidade: nome legado + nome novo
      senha_provisoria: usouSenhaCustomizada ? null : novaSenha,
      senha_gerada: usouSenhaCustomizada ? null : novaSenha,
      senha_definida_admin: usouSenhaCustomizada,
      forcar_troca: flagProvisoria,
      alvo_email: alvo.email,
      alvo_nome: alvo.nome_completo,
      message: usouSenhaCustomizada
        ? `Senha redefinida pelo admin. ${flagProvisoria ? "Usuário precisará trocar no primeiro acesso." : "Usuário já pode entrar com esta senha."}`
        : "Senha aleatória gerada. Entregue ao usuário por canal seguro. Será obrigado a trocar no primeiro acesso.",
    });
  })
);
