/**
 * gerenciar-usuario — o administrador da empresa lista, cadastra, altera e remove os usuários dela.
 *
 * Por que no servidor: desde a 0115 o navegador só altera o próprio vínculo (antes, qualquer usuário podia se dar
 * perfil de Admin pela API). As telas continuaram gravando direto em `usuario_empresa` e o administrador comum passou a
 * receber "row-level security policy". Além disso, a tela gravava só o vínculo: a conta com senha nunca era criada, a
 * pessoa aparecia na lista e não conseguia entrar, e o mesmo e-mail podia ser cadastrado para duas pessoas.
 *
 *   { acao:"listar" }                       → { usuarios:[...] } (ver linhaDaLista, em regras.ts)
 *   { acao:"criar", email, nome_completo, telefone, perfil, permissoes, projeto_id, senha, confirmar? }
 *                                           → { id, mensagem }
 *   { acao:"atualizar", vinculo_id, nome_completo, telefone, perfil, permissoes, projeto_id, senha?, confirmar? }
 *                                           → { mensagem } (`senha` só para quem ainda não tem conta)
 *   { acao:"remover", vinculo_id }          → { mensagem }
 *
 * Recusa: `{ error, codigo }`. Com `codigo: "CONFIRMAR"`, a tela mostra `error` como pergunta e manda de novo com
 * `confirmar: true`. `empresa_id` no corpo só vale para o super admin (tela Administração SaaS).
 *
 * Identidade só pelo JWT. Quem pode o quê: regras.ts. Trocar a senha de quem já tem conta: redefinir-senha-admin.
 */
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { fail, ok, preflightResponse, withCors } from "../_shared/cors.ts";
import { consumirTentativa, ipBrutoDaRequisicao } from "../_shared/limite-tentativas.ts";
import { hashPassword } from "../_shared/passwords.ts";
import { usuarioDaRequisicao } from "../_shared/usuario-request.ts";
import { criarBanco } from "./banco.ts";
import { gerenciarUsuario } from "./nucleo.ts";
import { Recusa } from "./regras.ts";

/** Cadastros por administrador em 1 hora: a resposta diz se o e-mail já tem conta, então não pode ser varrida. */
const MAX_CADASTROS = 60;

Deno.serve(
  withCors(async (req) => {
    if (req.method === "OPTIONS") return preflightResponse();
    if (req.method !== "POST") return fail("Método não permitido", 405);

    const usuario = await usuarioDaRequisicao(req);
    if (!usuario) return fail("Sessão inválida ou expirada. Faça login novamente.", 401);
    const pedido = await req.json().catch(() => null);
    if (!pedido || typeof pedido !== "object") return fail("Payload inválido", 400);

    const db = createAdminClient();
    if (pedido.acao === "criar") {
      const { permitido } = await consumirTentativa(db, "cadastro-usuario", 3600, [
        { tipo: "conta", valor: usuario.email, max: MAX_CADASTROS },
      ]);
      if (!permitido)
        return fail("Muitos cadastros em pouco tempo. Tente de novo mais tarde.", 429);
    }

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
