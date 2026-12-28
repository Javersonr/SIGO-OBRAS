/**
 * gerenciar-usuario — o administrador da empresa lista, cadastra, altera e remove os usuários dela.
 *
 * Por que no servidor: desde a 0115 o navegador só altera o próprio vínculo (antes, qualquer usuário podia se dar
 * perfil de Admin pela API). As telas continuaram gravando direto em `usuario_empresa` e o administrador comum passou a
 * receber "row-level security policy". Além disso, a tela gravava só o vínculo: a conta com senha nunca era criada, a
 * pessoa aparecia na lista e não conseguia entrar, e o mesmo e-mail podia ser cadastrado para duas pessoas.
 *
 *   { acao:"listar", removidos? }           → { usuarios:[...] } (ver linhaDaLista, em regras.ts)
 *   { acao:"criar", email, nome_completo, telefone, perfil, permissoes, projeto_id, senha, confirmar? }
 *                                           → { id, mensagem }
 *   { acao:"atualizar", vinculo_id, versao, nome_completo, telefone, perfil, permissoes, projeto_id, senha?,
 *     confirmar? }                          → { mensagem } (`senha` só para quem ainda não tem conta; `versao` é a
 *                                             da lista: se o cadastro mudou depois, recusa)
 *   { acao:"remover", vinculo_id }          → { mensagem }
 *
 * Recusa: `{ error, codigo }`. Com `codigo: "CONFIRMAR"`, a tela mostra `error` como pergunta e manda de novo com
 * `confirmar: true`. `empresa_id` no corpo só vale para o super admin (tela Administração SaaS).
 *
 * Identidade só pelo JWT. Quem pode o quê: regras.ts. Trocar a senha de quem já tem conta: redefinir-senha-admin.
 */
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { fail, ok, preflightResponse, withCors } from "../_shared/cors.ts";
import { ipBrutoDaRequisicao } from "../_shared/limite-tentativas.ts";
import { hashPassword } from "../_shared/passwords.ts";
import { usuarioDaRequisicao } from "../_shared/usuario-request.ts";
import { criarBanco } from "./banco.ts";
import { gerenciarUsuario } from "./nucleo.ts";
import { Recusa } from "./regras.ts";

Deno.serve(
  withCors(async (req) => {
    if (req.method === "OPTIONS") return preflightResponse();
    if (req.method !== "POST") return fail("Método não permitido", 405);

    const usuario = await usuarioDaRequisicao(req);
    if (!usuario) return fail("Sessão inválida ou expirada. Faça login novamente.", 401);
    const pedido = await req.json().catch(() => null);
    if (!pedido || typeof pedido !== "object") return fail("Payload inválido", 400);

    const db = createAdminClient();
    const banco = criarBanco(db, {
      hashSenha: hashPassword,
      ip: ipBrutoDaRequisicao(req),
      userAgent: req.headers.get("user-agent"),
    });
    const sessao = {
      email: usuario.email,
      superAdmin: usuario.is_super_admin,
      empresaId: usuario.empresa_id,
    };
    try {
      return ok(await gerenciarUsuario(banco, sessao, pedido));
    } catch (e) {
      if (e instanceof Recusa) return fail(e.message, e.status, { codigo: e.codigo });
      console.error("[gerenciar-usuario]", (e as Error)?.message);
      return fail("Não foi possível concluir. Tente de novo em instantes.", 500);
    }
  })
);
