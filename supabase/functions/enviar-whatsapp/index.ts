/**
 * enviar-whatsapp — disparo de mensagem 1:1 pelo canal do SaaS (Evolution API).
 *
 * Exige sessão de STAFF (usuário logado). Usado pelos fluxos do RH (acesso ao portal, aviso de treinamento,
 * ciência de entrega, atrasados, dúvida respondida) e pelo recibo de quitação do fornecedor.
 *
 * Pedido por modelo (Lote 3, E3; achado C-06):
 *   { tipo, funcionario_id | fornecedor_id, dados } → { success, message, numero (mascarado) }
 * O servidor só manda as seis mensagens de `modelos.ts`, para o telefone do CADASTRO da empresa da sessão, com o
 * texto montado aqui a partir do banco (`montagem.ts`); de `dados` só vem o que o banco não guarda, em formato
 * estrito (`pedido.ts`). 404 NAO_ENCONTRADO = registro de outra empresa ou inexistente; 400 SEM_TELEFONE.
 *
 * Formato antigo { numero, texto } (texto livre para qualquer número): aceito só enquanto
 * `ACEITAR_FORMATO_ANTIGO` for verdadeiro (convivência com o site publicado antes da mudança); depois, 426
 * FORMATO_ANTIGO.
 *
 * 503 EVOLUTION_NAO_CONFIGURADA se o canal não estiver configurado (o frontend cai no wa.me como plano B).
 *
 * O número é UM só para todas as empresas: um abuso bane o número e derruba o canal de todo mundo (inclusive os
 * códigos de recuperação de senha). Por isso há teto por usuário e por empresa (429 → o frontend cai no wa.me) e
 * cada envio fica no audit_log (tipo, tamanho e destino mascarado, nunca o texto).
 */
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { preflightResponse, ok, fail, withCors } from "../_shared/cors.ts";
import { usuarioDaRequisicao } from "../_shared/usuario-request.ts";
import { consumirTentativa, ipDaRequisicao } from "../_shared/limite-tentativas.ts";
import { verifyPortalToken } from "../_shared/portal-token.ts";
import { enviarWhatsAppTexto, CanalNaoConfiguradoError } from "../_shared/whatsapp-envio.ts";
import { interpretarPedido } from "./pedido.ts";
import { verifyPassword } from "../_shared/passwords.ts";
import { ErroDeLeitura, montarPedido, resumoDoErroDoEnvio } from "./montagem.ts";

/**
 * Convivência: o site publicado antes desta mudança ainda manda { numero, texto }. Quando o site novo estiver no
 * ar (e o cache dos navegadores tiver virado), esta constante vira `false` num commit próprio.
 */
const ACEITAR_FORMATO_ANTIGO = true;

// Os envios do app são 1 a 1, por clique (credenciais do portal, aviso de
// treinamento/ciência, recibo, resposta de dúvida): estes tetos sobram.
const JANELA_SEG = 60 * 60;
const MAX_POR_USUARIO = 60;
const MAX_POR_EMPRESA = 300;

/** 5511999990000 → 5511*****0000 (o log não guarda o número inteiro). */
function mascararNumero(n: string): string {
  return n.length > 8 ? n.slice(0, 4) + "*".repeat(n.length - 8) + n.slice(-4) : "****";
}

Deno.serve(
  withCors(async (req) => {
    if (req.method === "OPTIONS") return preflightResponse();
    if (req.method !== "POST") return fail("Método não permitido", 405);

    const usuario = await usuarioDaRequisicao(req);
    if (!usuario) return fail("Sessão inválida", 401);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return fail("Payload inválido", 400);
    }
    const lido = interpretarPedido(body, { aceitarFormatoAntigo: ACEITAR_FORMATO_ANTIGO });
    if (!lido.ok) {
      return fail(lido.mensagem, lido.status, lido.codigo ? { codigo: lido.codigo } : undefined);
    }
    const pedido = lido.pedido;
    // a empresa é a da sessão, também para o super admin: o registro tem de ser dela
    if (pedido.formato === "modelo" && !usuario.empresa_id) {
      return fail("Sessão sem empresa ativa", 400);
    }

    const supabase = createAdminClient();

    // Teto por usuário E por empresa (as duas chaves no mesmo consumo atômico).
    // Limitador fora do ar NEGA: o frontend cai no wa.me, e o canal não fica
    // sem freio. Vem ANTES de montar a mensagem: todo pedido conta no teto,
    // inclusive as recusas da montagem (404, 409, 400 CREDENCIAIS_INVALIDAS),
    // e a conferência da senha (bcrypt) não roda sem freio. A recusa do
    // formato antigo (acima) não chega aqui.
    const limite = await consumirTentativa(
      supabase,
      "enviar-whatsapp",
      JANELA_SEG,
      [
        { tipo: "conta", valor: `usuario:${usuario.email}`, max: MAX_POR_USUARIO },
        {
          tipo: "conta",
          valor: usuario.empresa_id ? `empresa:${usuario.empresa_id}` : null,
          max: MAX_POR_EMPRESA,
        },
      ],
      { falharFechado: true }
    );
    if (!limite.permitido) {
      if (limite.indisponivel) return fail("Envio automático indisponível no momento", 503);
      console.warn("[enviar-whatsapp] limite por hora atingido:", usuario.email);
      return fail(
        "Limite de mensagens automáticas por hora atingido. Aguarde um pouco ou envie pelo seu WhatsApp.",
        429,
        { codigo: "LIMITE" }
      );
    }

    // destino e texto: os do modelo (do banco da empresa da sessão) ou, na convivência, os do corpo
    let numero: string;
    let texto: string;
    const tipo = pedido.formato === "modelo" ? pedido.tipo : "texto_livre";
    if (pedido.formato === "modelo") {
      try {
        const pronta = await montarPedido(
          supabase,
          {
            // conferida antes do freio: pedido por modelo sem empresa já saiu com 400
            empresaId: usuario.empresa_id as string,
            origem: req.headers.get("origin"),
            agora: Date.now(),
            verificarToken: verifyPortalToken,
            // só hash bcrypt vale (a provisória é sempre gravada com hashPassword)
            compararSenha: async (senha, hash) =>
              hash.startsWith("$2") && (await verifyPassword(senha, hash)).ok,
          },
          pedido
        );
        if (!pronta.ok) {
          return fail(
            pronta.mensagem,
            pronta.status,
            pronta.codigo ? { codigo: pronta.codigo } : undefined
          );
        }
        numero = pronta.numero;
        texto = pronta.texto;
      } catch (e) {
        console.error(
          "[enviar-whatsapp] montar a mensagem:",
          e instanceof ErroDeLeitura ? e.message : (e as Error)?.message
        );
        return fail("Erro ao montar a mensagem", 500);
      }
    } else {
      numero = pedido.numero;
      texto = pedido.texto;
    }

    const destino = mascararNumero(numero);
    const ip = ipDaRequisicao(req);
    // audit_log (best-effort): quem, qual modelo, para onde (mascarado), tamanho e resultado
    const auditar = async (status: "sucesso" | "erro", erro?: string) => {
      if (!usuario.empresa_id) return; // audit_log.empresa_id é obrigatório
      const { error } = await supabase.from("audit_log").insert({
        empresa_id: usuario.empresa_id,
        usuario_email: usuario.email,
        tipo_acao: "enviar_whatsapp",
        entidade: "whatsapp",
        modulo: "WhatsApp",
        descricao: `WhatsApp automático para ${destino} (${texto.length} caracteres)`,
        dados_novos: { destino, tamanho: texto.length, tipo },
        status,
        mensagem_erro: erro ? erro.slice(0, 300) : null,
        // IP já normalizado (v4 ou prefixo /64); lixo no header não derruba o log
        endereco_ip: ip && /^[0-9a-f.:/]+$/i.test(ip) ? ip : null,
        user_agent: req.headers.get("user-agent")?.slice(0, 400) || null,
      });
      if (error) console.warn("[enviar-whatsapp] audit_log (não-fatal):", error.message);
    };

    try {
      await enviarWhatsAppTexto(numero, texto);
      await auditar("sucesso");
      // o site não lê o número da resposta: vai mascarado, como no log (o inteiro é dado do cadastro)
      return ok({ message: "Mensagem enviada", numero: destino });
    } catch (e) {
      // no log, no console e na resposta só o código: o corpo da Evolution pode ecoar o texto, que leva
      // senha provisória ou token do recibo
      const resumo =
        e instanceof CanalNaoConfiguradoError
          ? "canal não configurado"
          : resumoDoErroDoEnvio((e as Error)?.message);
      await auditar("erro", resumo);
      if (e instanceof CanalNaoConfiguradoError) {
        return fail("EVOLUTION_NAO_CONFIGURADA", 503);
      }
      console.error("[enviar-whatsapp] falha no envio:", resumo);
      return fail("Falha no envio: " + resumo, 502);
    }
  })
);
