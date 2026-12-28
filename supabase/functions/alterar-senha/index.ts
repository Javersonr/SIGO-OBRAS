/**
 * alterar-senha — usuário troca a própria senha. Dois modos:
 *
 * Modo com JWT (usuário logado, { senha_atual, nova_senha }):
 *   1. Exige o access token do chamador (Authorization: Bearer) e identifica o
 *      usuário SÓ por ele (usuarioCustomDoCaller). usuario_id/email do corpo
 *      são ignorados — antes decidiam de quem era a senha conferida, o que
 *      virava um oráculo de senha ilimitado de qualquer conta com a anon key
 *      (e 404 × 401 revelava quem estava cadastrado).
 *   2. Valida a política da nova senha
 *   3. Limite de senha atual errada por conta (5 a cada 15 min)
 *   4. Valida senha_atual com o hash do banco
 *   5. Atualiza senha_hash = bcrypt(nova) + senha_provisoria = false
 *   6. Encerra TODAS as sessões do Auth (a senha do SIGO não vai para o Auth)
 *      e devolve `session` nova, emitida sem senha, para esta aba continuar
 *      logada (o front aplica com aplicarSessao)
 *
 * Modo sem JWT (senha provisória, { token_troca, nova_senha }) — C-09: o
 * login-custom não dá sessão a quem está com senha provisória, só um
 * `token_troca` de 15 min. Aqui ele vale UMA troca: o usuário do `sub` tem de
 * estar ativo, ainda com senha provisória e com o mesmo hash do momento do
 * login (regras.ts). Limites: por conta (o mesmo do modo com JWT) e por IP.
 * NÃO devolve sessão: o site entra de novo com a senha nova.
 *
 * Diferente do login-custom: este endpoint EXIGE conhecer a senha atual (modo
 * com JWT) ou ter acabado de prová-la no login (modo token). Pra reset por
 * admin sem conhecer a senha atual, use redefinir-senha-admin.
 */

import { createAdminClient } from "../_shared/supabase-admin.ts";
import { verifyPassword, hashPassword } from "../_shared/passwords.ts";
import { preflightResponse, ok, fail, withCors } from "../_shared/cors.ts";
import { emitirSessaoSemSenha } from "../_shared/auth-bridge.ts";
import { getCallerFromJWT, usuarioCustomDoCaller } from "../_shared/auth-jwt.ts";
import { revogarSessoesAuth } from "../_shared/sessoes-auth.ts";
import { motivoSenhaFraca } from "../_shared/politica-senha.ts";
import { revogarConectorDoUsuario } from "../_shared/conector/revogar.ts";
import { verifyPortalToken } from "../_shared/portal-token.ts";
import {
  consumirTentativa,
  ipDaRequisicao,
  liberarTentativas,
  MSG_MUITAS_TENTATIVAS,
} from "../_shared/limite-tentativas.ts";
import {
  camposDaSenhaNova,
  impressaoDoHash,
  modoDoPedido,
  MSG_TROCA_INVALIDA,
  subDaCargaDeTroca,
  trocaPermitida,
} from "./regras.ts";

const JANELA_SEG = 15 * 60;
const MAX_ERROS_POR_CONTA = 5;
// Só no modo token (que roda sem JWT): o modo com JWT não tinha limite por IP.
const MAX_POR_IP = 30;

interface AlterarBody {
  senha_atual?: string;
  nova_senha?: string;
  token_troca?: unknown;
}

Deno.serve(
  withCors(async (req) => {
    if (req.method === "OPTIONS") return preflightResponse();
    if (req.method !== "POST") return fail("Método não permitido", 405);

    let body: AlterarBody;
    try {
      body = await req.json();
    } catch {
      return fail("Payload inválido", 400);
    }

    if (modoDoPedido(body) === "token") return await trocarComToken(req, body);
    return await trocarComSessao(req, body);
  })
);

/**
 * Derruba os acessos depois da troca (os dois modos): todas as sessões do Auth
 * (outro navegador, sessão roubada) e o conector do Claude. Não-fatal: se a
 * limpeza explícita do conector falhar, a revogação implícita
 * (senha_alterada_em) já vale.
 */
// deno-lint-ignore no-explicit-any
async function derrubarAcessos(supabase: any, usuario: any) {
  try {
    await revogarSessoesAuth(supabase, {
      email: usuario.email,
      authUserId: usuario.auth_user_id,
    });
  } catch (e) {
    console.error("[alterar-senha] revogar sessões (não-fatal):", (e as Error)?.message);
  }
  try {
    await revogarConectorDoUsuario(supabase, usuario.id, "senha_alterada");
  } catch (e) {
    console.error("[alterar-senha] revogar conector (não-fatal):", (e as Error)?.message);
  }
}

/** Modo com JWT: usuário logado troca a própria senha com a senha atual (como antes). */
async function trocarComSessao(req: Request, body: AlterarBody): Promise<Response> {
  const caller = await getCallerFromJWT(req);
  if (!caller) return fail("Sessão inválida ou expirada. Faça login novamente.", 401);

  const { senha_atual, nova_senha } = body;
  if (!senha_atual || !nova_senha) {
    return fail("senha_atual e nova_senha são obrigatórios", 400);
  }

  const politicaErro = motivoSenhaFraca(nova_senha);
  if (politicaErro) return fail(politicaErro, 400);

  if (senha_atual === nova_senha) {
    return fail("A nova senha precisa ser diferente da atual", 400);
  }

  const supabase = createAdminClient();

  let usuario;
  try {
    usuario = await usuarioCustomDoCaller(
      supabase,
      caller,
      "id, senha_hash, ativo, email, auth_user_id"
    );
  } catch (e) {
    console.error("[alterar-senha] consultando usuario_custom:", (e as Error)?.message);
    return fail("Erro interno", 500);
  }
  if (!usuario || !usuario.ativo) return fail("Usuário inválido", 403);

  const limite = await consumirTentativa(supabase, "alterar-senha", JANELA_SEG, [
    { tipo: "conta", valor: usuario.id, max: MAX_ERROS_POR_CONTA },
  ]);
  if (!limite.permitido) return fail(MSG_MUITAS_TENTATIVAS, 429);

  const { ok: senhaCorreta } = await verifyPassword(senha_atual, usuario.senha_hash);
  if (!senhaCorreta) return fail("Senha atual incorreta", 401);
  await liberarTentativas(supabase, limite);

  // Grava só se a senha ainda é a que acabou de ser conferida: um administrador pode ter definido outra nesse
  // instante (gerenciar-usuario, redefinir-senha-admin), e a dele não pode ser desfeita por quem sabia a antiga.
  const novoHash = await hashPassword(nova_senha);
  const { data: gravados, error: updateErr } = await supabase
    .from("usuario_custom")
    .update(camposDaSenhaNova(novoHash, new Date().toISOString()))
    .eq("id", usuario.id)
    .eq("senha_hash", usuario.senha_hash)
    .select("id");

  if (updateErr) {
    console.error("Erro atualizando senha:", updateErr);
    return fail("Erro ao salvar nova senha", 500);
  }
  if (!gravados || gravados.length === 0) {
    return fail("A senha acabou de ser trocada. Entre de novo com a senha nova.", 409);
  }

  // Todas as sessões caem — inclusive a desta aba, que recebe uma nova logo abaixo.
  await derrubarAcessos(supabase, usuario);

  // ...então devolve uma sessão nova (sem senha, DEPOIS de revogar) para quem
  // trocou continuar logado (o front aplica com aplicarSessao). Só se for do
  // MESMO usuário do Auth.
  let session = null;
  try {
    const nova = await emitirSessaoSemSenha(supabase, usuario.email);
    if (nova?.user?.id && nova.user.id === usuario.auth_user_id) session = nova;
  } catch (e) {
    console.error("[alterar-senha] sessão nova (não-fatal):", (e as Error)?.message);
  }

  return ok({ message: "Senha alterada com sucesso", must_change_password: false, session });
}

/**
 * Modo sem JWT: troca da senha provisória com o `token_troca` do login. O
 * Authorization da requisição é ignorado. Toda falha do token responde a mesma
 * mensagem (401), sem dizer o que falhou.
 */
async function trocarComToken(req: Request, body: AlterarBody): Promise<Response> {
  const { nova_senha } = body;
  if (!nova_senha) return fail("nova_senha é obrigatória", 400);

  // A política vem antes do limitador (como no modo com JWT): o site confere a
  // mesma regra, e uma senha fraca não deve gastar as tentativas da conta.
  const politicaErro = motivoSenhaFraca(nova_senha);
  if (politicaErro) return fail(politicaErro, 400);

  const supabase = createAdminClient();

  const carga =
    typeof body.token_troca === "string" ? await verifyPortalToken(body.token_troca) : null;
  const sub = subDaCargaDeTroca(carga);

  // Token inválido também conta no IP; a conta só entra quando o token
  // identifica alguém (sem `sub`, o limite de conta fica de fora).
  const limite = await consumirTentativa(supabase, "alterar-senha", JANELA_SEG, [
    { tipo: "ip", valor: ipDaRequisicao(req), max: MAX_POR_IP },
    { tipo: "conta", valor: sub, max: MAX_ERROS_POR_CONTA },
  ]);
  if (!limite.permitido) return fail(MSG_MUITAS_TENTATIVAS, 429);
  if (!sub) return fail(MSG_TROCA_INVALIDA, 401);

  const { data: usuario, error: userErr } = await supabase
    .from("usuario_custom")
    .select("id, senha_hash, senha_provisoria, ativo, email, auth_user_id")
    .eq("id", sub)
    .is("deleted_at", null)
    .maybeSingle();
  if (userErr) {
    console.error("[alterar-senha] consultando usuario_custom:", userErr.message);
    return fail("Erro interno", 500);
  }

  const impressaoAtual = usuario?.senha_hash ? await impressaoDoHash(usuario.senha_hash) : null;
  if (
    !trocaPermitida({
      carga,
      usuario,
      impressaoAtual,
      agoraSeg: Math.floor(Date.now() / 1000),
    })
  ) {
    return fail(MSG_TROCA_INVALIDA, 401);
  }

  // A nova tem de ser diferente da provisória (confere com o hash atual).
  const { ok: igualAProvisoria } = await verifyPassword(nova_senha, usuario.senha_hash);
  if (igualAProvisoria) return fail("A nova senha precisa ser diferente da atual", 400);

  // Grava só se o estado ainda é o do token (mesmo hash, ainda provisória):
  // dois pedidos simultâneos com o mesmo token não trocam duas vezes.
  const novoHash = await hashPassword(nova_senha);
  const { data: gravados, error: updateErr } = await supabase
    .from("usuario_custom")
    .update(camposDaSenhaNova(novoHash, new Date().toISOString()))
    .eq("id", usuario.id)
    .eq("senha_hash", usuario.senha_hash)
    .eq("senha_provisoria", true)
    .select("id");
  if (updateErr) {
    console.error("Erro atualizando senha:", updateErr);
    return fail("Erro ao salvar nova senha", 500);
  }
  if (!gravados || gravados.length === 0) return fail(MSG_TROCA_INVALIDA, 401);
  await liberarTentativas(supabase, limite);

  await derrubarAcessos(supabase, usuario);

  return ok({ message: "Senha alterada com sucesso", must_change_password: false, session: null });
}
