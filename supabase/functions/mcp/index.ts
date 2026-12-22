/**
 * mcp — servidor MCP do SIGO Obras para o Claude (conector remoto).
 *
 * Streamable HTTP SEM ESTADO, só application/json, protocolo dual-era
 * (_shared/mcp/protocolo.ts). Autorização por chave OPACA do mcp-oauth (não é
 * JWT do Supabase) → contexto.ts; sem chave → 401 + WWW-Authenticate com
 * resource_metadata (o Claude descobre o login por aqui). Dados SEMPRE da
 * empresa da chave: as ferramentas só recebem a CamadaEmpresa (filtro explícito
 * por empresa_id, sem exclusão). Cada chamada passa pelo despacho (despacho.ts):
 * permissão → limite → campos → execução → auditoria. Deploy: --no-verify-jwt.
 *
 * O Storage (confinado à pasta da empresa, storageDaEmpresa) serve também às cópias e aos arquivos
 * gerados pelo servidor (habilitação, acervo, proposta, declarações e edital baixado por link).
 * As bibliotecas de PDF e Excel (carregarLibs) e o DNS (resolverDns) são do gerador.ts, só Deno:
 * carregam sob demanda, na primeira ferramenta que precisa delas.
 */
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { consumirTentativa } from "../_shared/limite-tentativas.ts";
import { recursoDoConector } from "../_shared/conector/recurso.ts";
import { origemPermitida } from "../_shared/conector/origem.ts";
import {
  CABECALHO_PORTA,
  ipDeQuemChamou,
  portaDaRequisicao,
  RECURSO_DIRETORIO,
} from "../_shared/conector/porta.ts";
import { envioDiretoLigado } from "../_shared/conector/envio-direto.ts";
import { camadaDaEmpresa, storageDaEmpresa } from "../_shared/conector/camada-empresa.ts";
import { MENSAGEM_NEGACAO } from "../_shared/conector/acesso.ts";
import { ISSUER } from "../_shared/conector/oauth-regras.ts";
import { ehDescoberta, tratarPostMcp, type RespostaHttp } from "../_shared/mcp/protocolo.ts";
import { resolverChave } from "./contexto.ts";
import { despachar, limiteDaHora } from "./despacho.ts";
import { servidorDaPorta } from "./catalogo.ts";
import { carregarLibs, resolverDns } from "./gerador.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;

const RECURSO_DIRETO = recursoDoConector(Deno.env.get("SUPABASE_URL"));
/** O endereço que a pessoa conectou: cada porta responde com o dela (porta.ts). */
const recursoDe = (req: Request) =>
  portaDaRequisicao(req.headers) === "diretorio" ? RECURSO_DIRETORIO : RECURSO_DIRETO;
const urlPrm = (req: Request) => `${recursoDe(req)}/.well-known/oauth-protected-resource`;
/** Envio direto de arquivo: vazio = desligado; "todos"; ou os e-mails de teste, com vírgula. */
const ENVIO_DIRETO = Deno.env.get("CONECTOR_ENVIO_DIRETO");

// Origin: ausente passa (servidor a servidor); presente, só a lista de origem.ts (MCP exige validar)
const origemOk = origemPermitida;

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin");
  const h: Record<string, string> = {
    "access-control-allow-headers":
      "authorization, content-type, accept, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id",
    "access-control-allow-methods": "POST, GET, OPTIONS",
    "access-control-expose-headers": "www-authenticate, retry-after",
    "access-control-max-age": "86400",
    // as duas portas chegam aqui na mesma URL
    vary: `Origin, ${CABECALHO_PORTA}`,
  };
  if (o && origemOk(o)) h["access-control-allow-origin"] = o;
  return h;
}

function responder(
  req: Request,
  status: number,
  corpo: unknown,
  extras: Record<string, string> = {}
) {
  const tipo: Record<string, string> = corpo === null ? {} : { "content-type": "application/json" };
  return new Response(corpo === null ? null : JSON.stringify(corpo), {
    status,
    headers: { ...cors(req), ...tipo, ...extras },
  });
}

const comCors = (req: Request, r: RespostaHttp) =>
  new Response(r.body, { status: r.status, headers: { ...cors(req), ...r.headers } });

function naoAutorizado(req: Request, invalida: boolean) {
  const partes = [`resource_metadata="${urlPrm(req)}"`, `scope="conector"`];
  if (invalida) partes.unshift(`error="invalid_token"`);
  return responder(
    req,
    401,
    {
      error: invalida ? "invalid_token" : "unauthorized",
      error_description: "Conecte o SIGO Obras ao Claude ou ao ChatGPT para continuar.",
    },
    { "www-authenticate": `Bearer ${partes.join(", ")}` }
  );
}

async function auditar(admin: Admin, linha: Record<string, unknown>) {
  const { error } = await admin.from("mcp_auditoria").insert(linha);
  if (error) console.error("[mcp] auditoria:", error.message);
}

Deno.serve(async (req) => {
  try {
    return await atender(req);
  } catch (e) {
    // Exceção inesperada: 500 no formato JSON-RPC e COM CORS (sem isto o
    // runtime devolveria um 500 cru, sem CORS e fora do JSON).
    console.error("[mcp] erro inesperado:", (e as Error)?.message ?? String(e));
    return responder(req, 500, {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32603, message: "Erro interno" },
    });
  }
});

async function atender(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return responder(req, 204, null);
  const caminho = new URL(req.url).pathname;
  if (req.method === "GET" && caminho.endsWith("/.well-known/oauth-protected-resource")) {
    return responder(
      req,
      200,
      {
        resource: recursoDe(req),
        authorization_servers: [ISSUER],
        scopes_supported: ["conector"],
        bearer_methods_supported: ["header"],
        resource_name: "SIGO Obras",
      },
      { "cache-control": "private, max-age=300" }
    );
  }
  if (req.method !== "POST")
    return responder(req, 405, { error: "method_not_allowed" }, { allow: "POST, OPTIONS" });
  if (!origemOk(req.headers.get("origin"))) {
    return responder(req, 403, {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Origin não permitido" },
    });
  }

  const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";
  if (!bearer) return naoAutorizado(req, false);

  const admin = createAdminClient();
  const ip = ipDeQuemChamou(req);
  const porta = portaDaRequisicao(req.headers);
  const r = await resolverChave(admin, bearer);
  if (!r.ok) {
    if (r.motivo === "chave_invalida") return naoAutorizado(req, true);
    // No diretório, um erro no server/discover que não seja 401 faz o Claude parar de mandar arquivo para
    // TODAS as contas por cerca de um dia. A resposta é a mesma para todo mundo e não tem dado de empresa:
    // quem perdeu o acesso recebe a descoberta e é recusado na chamada seguinte.
    const corpo = porta === "diretorio" ? await req.text() : "";
    if (ehDescoberta(corpo)) {
      const servidor = servidorDaPorta(porta, envioDiretoLigado(ENVIO_DIRETO, null), () => () => {
        throw new Error("a descoberta não executa ferramenta");
      });
      return comCors(req, await tratarPostMcp(req.headers, corpo, servidor));
    }
    if (r.motivo === "indisponivel") {
      // Falha passageira do banco: nunca é negação, e não vira linha em
      // mcp_auditoria (auditoria é só para acesso de fato negado).
      return responder(
        req,
        503,
        {
          error: "temporarily_unavailable",
          error_description: "SIGO indisponível no momento. Tente de novo em instantes.",
        },
        { "retry-after": "5" }
      );
    }
    if (r.empresaId) {
      await auditar(admin, {
        empresa_id: r.empresaId,
        usuario_email: r.email ?? null,
        autorizacao_id: r.autorizacaoId ?? null,
        ferramenta: "(acesso)",
        resultado: "negado",
        motivo: r.motivo,
        ip,
      });
    }
    return responder(req, 403, {
      error: "forbidden",
      error_description: MENSAGEM_NEGACAO[r.motivo],
    });
  }

  const ctx = r.ctx;
  const base = {
    empresa_id: ctx.empresa.id,
    usuario_email: ctx.usuario.email,
    autorizacao_id: ctx.autorizacaoId,
    cliente: ctx.cliente,
    ip,
  };
  const envio = envioDiretoLigado(ENVIO_DIRETO, ctx.usuario.email);
  const servidor = servidorDaPorta(
    porta,
    envio,
    (catalogo) => (nome, args, chamada) =>
      despachar(nome, args, {
        ferramentas: catalogo.ferramentas,
        deps: {
          ctx,
          db: camadaDaEmpresa(admin, ctx.empresa.id),
          storage: storageDaEmpresa(admin.storage, ctx.empresa.id),
          fetchFn: fetch,
          agora: new Date(),
          chamada,
          catalogo: catalogo.ferramentas.map((f) => f.def.name),
          porta,
          libs: carregarLibs,
          resolverDns,
        },
        consumirLimite: (n, leitura) =>
          consumirTentativa(
            admin,
            `mcp:${n}`,
            3600,
            [
              {
                tipo: "conta",
                valor: ctx.usuario.id,
                max: limiteDaHora(n, leitura),
              },
            ],
            { falharFechado: true }
          ),
        auditar: (linha) => auditar(admin, { ...base, ...linha }),
      })
  );
  return comCors(req, await tratarPostMcp(req.headers, await req.text(), servidor));
}
