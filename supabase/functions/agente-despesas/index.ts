/**
 * agente-despesas — Edge Function chamada pela ponte do WhatsApp (contrato no Anexo A da especificação
 * docs/superpowers/specs/2026-11-26-agente-despesas-whatsapp-design.md). Sem JWT: a porta é a chave do
 * canal (Bearer sigo_ad_...), resolvida por SHA-256 em agente_despesas_config (§6.2).
 *
 * Só liga rede, banco e a porta de entrada; o que cada ação faz está em acoes.ts (testado no Node).
 * Nada do corpo vai para o log: só "[agente-despesas] <acao> <codigo>". Toda exceção é capturada aqui
 * dentro, antes do withCors (T26).
 *
 * Deploy (só o Javerson): npx supabase@2.118.0 functions deploy agente-despesas --project-ref <ref>
 * --no-verify-jwt --use-api. Não entra em SUPABASE_FUNCTIONS_REWRITE: o front não chama esta função.
 */
import { withCors } from "../_shared/cors.ts";
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { consumirTentativa } from "../_shared/limite-tentativas.ts";
import { hashSegredo } from "../_shared/conector/cripto.ts";
import { chamarIA } from "../_shared/ia.ts";
import { registrarUso } from "../_shared/ia-uso.ts";
import { validarRef } from "../_shared/openai.ts";
import {
  corpoGrandePorCabecalho,
  corpoGrandePorTexto,
  lerBearer,
  lerEnvelope,
  limiteDaAcao,
} from "./acesso.ts";
import { respostaErro, statusDoCodigo, validarEntrada } from "./contrato.ts";
import { camadaDoAgente } from "./camada.ts";
import { executarAcao, type ConfigCanal } from "./acoes.ts";

const MENSAGEM: Record<string, string> = {
  metodo: "Use POST",
  corpo_grande: "Pedido grande demais",
  nao_autorizado: "Chave do SIGO recusada",
  json_invalido: "JSON inválido",
  versao: "Versão do contrato não suportada",
  acao_desconhecida: "Ação desconhecida",
  entrada_invalida: "Pedido fora do contrato",
  indisponivel: "SIGO indisponível no momento. Tente de novo em instantes.",
  limite: "Limite de chamadas atingido. Tente de novo depois.",
};

/** Resposta JSON com cabeçalhos extras (retry-after), no molde de mcp/index.ts:58-69. */
function responder(status: number, corpo: unknown, cabecalhos: Record<string, string> = {}) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json", ...cabecalhos },
  });
}

const negar = (codigo: string, campo?: string) =>
  responder(statusDoCodigo(codigo), respostaErro(codigo, MENSAGEM[codigo] ?? codigo, campo));

/** Só o código (do Postgres ou o nome da exceção), nunca a mensagem. */
function codigoDaFalha(x: unknown): string {
  const o = (x ?? {}) as { code?: unknown; name?: unknown };
  const v = typeof o.code === "string" ? o.code : typeof o.name === "string" ? o.name : "erro";
  return v.replace(/[^A-Za-z0-9_]/g, "").slice(0, 40);
}

const COLUNAS_CONFIG =
  "id, empresa_id, modo, grupos_hash, cota_leituras_dia, valor_alerta, data_corte";

Deno.serve(
  withCors(async (req) => {
    let acao = "(porta)";
    try {
      // 1 e 2. método e tamanho declarado, antes de qualquer trabalho
      if (req.method !== "POST") return negar("metodo");
      if (corpoGrandePorCabecalho(req.headers.get("content-length"))) return negar("corpo_grande");

      // 3 e 4. a chave do canal, antes de ler o corpo
      const chave = lerBearer(req.headers.get("authorization"));
      if (!chave) return negar("nao_autorizado");
      const admin = createAdminClient();
      const busca = await admin
        .from("agente_despesas_config")
        .select(COLUNAS_CONFIG)
        .eq("chave_hash", await hashSegredo(chave))
        .is("revogado_em", null)
        .maybeSingle();
      if (busca.error) {
        const cod = codigoDaFalha(busca.error);
        console.error(`[agente-despesas] ${acao} ${cod}`);
        return responder(503, respostaErro("indisponivel", MENSAGEM.indisponivel), {
          "retry-after": "5",
        });
      }
      if (!busca.data) return negar("nao_autorizado");
      const config = busca.data as ConfigCanal;

      // 5. só agora o corpo
      const bruto = await req.text();
      if (corpoGrandePorTexto(bruto)) return negar("corpo_grande");
      const envelope = lerEnvelope(bruto);
      if (!envelope.ok) return negar(envelope.codigo);
      acao = envelope.acao;

      // 6. limite de taxa da ação, fechado
      const consumo = await consumirTentativa(
        admin,
        `agente-despesas:${acao}`,
        3600,
        [{ tipo: "conta", valor: config.id, max: limiteDaAcao(envelope.acao) }],
        { falharFechado: true }
      );
      if (consumo.indisponivel) {
        return responder(503, respostaErro("indisponivel", MENSAGEM.indisponivel), {
          "retry-after": "5",
        });
      }
      if (!consumo.permitido) {
        return responder(429, respostaErro("limite", MENSAGEM.limite), { "retry-after": "60" });
      }

      // 7. entrada da ação e despacho, preso à empresa da chave
      const agora = new Date();
      const v = validarEntrada(envelope.acao, envelope.corpo, agora);
      if (!v.ok) return responder(v.status, respostaErro(v.codigo, v.error, v.campo));
      const usuarioUso = {
        email: "agente-despesas",
        is_super_admin: false,
        empresa_id: config.empresa_id,
      };
      const r = await executarAcao(envelope.acao, v.entrada, {
        camada: camadaDoAgente(admin, config.empresa_id),
        config,
        agora,
        chamarIA,
        validarRef,
        consumirCotaIA: async () => {
          // §6.7: a cota vem antes da chamada; negada ou limitador fora → a IA não é chamada (T8)
          const c = await consumirTentativa(
            admin,
            "agente-despesas:ia",
            86400,
            [{ tipo: "conta", valor: config.id, max: config.cota_leituras_dia }],
            { falharFechado: true }
          );
          return c.permitido;
        },
        registrarUso: (m) => registrarUso(admin, usuarioUso, "agente_despesas_ler", m),
      });
      if (r.log) console.error(`[agente-despesas] ${acao} ${r.log}`);
      return responder(r.status, r.corpo);
    } catch (falha) {
      const cod = codigoDaFalha(falha);
      console.error(`[agente-despesas] ${acao} ${cod}`);
      return responder(500, { success: false, error: "Erro interno" });
    }
  })
);
