/**
 * Protocolo MCP do conector do SIGO — Streamable HTTP SEM ESTADO, respostas
 * só em application/json, feito à mão e "dual-era":
 *   • moderna 2026-07-28: envelope params._meta["io.modelcontextprotocol/protocolVersion"],
 *     server/discover, sem initialize/ping, resultType/ttlMs/cacheScope;
 *   • legada 2025-11-25 / 2025-06-18: initialize + notifications/initialized + ping.
 * O claude.ai já fala 2026-07-28 e manda esse header até em requisições
 * legadas — por isso a tolerância no header. Puro: Deno e Node (node --test).
 *
 * Envio direto de arquivo: extensão experimental io.modelcontextprotocol/files (só na era moderna).
 * A ferramenta devolve `pedidoDeEnvio` na 1ª chamada (vira resultType "input_required" com o alvo do
 * upload em _meta) e é chamada de novo, com o mesmo pedido e o `requestState`, depois que o arquivo
 * chegou ao Storage. Ver claude.com/docs/connectors/building/files.
 */

export const VERSAO_MODERNA = "2026-07-28";
export const VERSOES_LEGADAS = ["2025-11-25", "2025-06-18"];
export const VERSOES_SUPORTADAS = [VERSAO_MODERNA, ...VERSOES_LEGADAS];
const HEADERS_TOLERADOS = new Set([...VERSOES_SUPORTADAS, "2025-03-26"]);
const META_VERSAO = "io.modelcontextprotocol/protocolVersion";
const META_SERVIDOR = "io.modelcontextprotocol/serverInfo";
const META_CLIENTE = "io.modelcontextprotocol/clientCapabilities";
export const EXTENSAO_ARQUIVOS = "io.modelcontextprotocol/files";
const TTL_MS = 300_000;

export const ERRO = {
  PARSE: -32700,
  REQUISICAO: -32600,
  METODO: -32601,
  PARAMS: -32602,
  INTERNO: -32603,
  CABECALHO: -32020,
  CAPACIDADE: -32021,
  VERSAO: -32022,
} as const;

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}

export interface PromptDef {
  name: string;
  title: string;
  description: string;
  arguments?: { name: string; description: string; required?: boolean }[];
  montar(args: Record<string, string>): string;
}

/** Para onde o Claude manda os bytes de um arquivo (um alvo por arquivo). */
export interface AlvoDeEnvio {
  fileId: string;
  url: string;
  headers: Record<string, string>;
  credentials: "omit";
}

export interface ResultadoTool {
  content: { type: "text"; text: string }[];
  structuredContent?: unknown;
  isError?: boolean;
  /** Pede o arquivo antes de rodar: o resultado vira "input_required" e o resto é ignorado. */
  pedidoDeEnvio?: { requestState: string; uploads: AlvoDeEnvio[] };
  /** Erro do protocolo (não da ferramenta), com a mensagem de content[0]. */
  erroProtocolo?: "sem_envio" | "estado_invalido";
}

/** O que a chamada declara, além dos argumentos. Na era legada, nada. */
export interface ChamadaMcp {
  enviaArquivo: boolean; // o app sabe mandar arquivo (extensão de arquivos, upload)
  requestState: string | null; // 2ª chamada de um envio; "" = veio sem ser um texto (inválido)
}

export interface ServidorMcp {
  info: { name: string; title: string; version: string };
  instructions: string;
  tools: ToolDef[];
  prompts: PromptDef[];
  /** Anuncia o envio direto de arquivo no server/discover (igual para todas as contas). */
  recebeArquivos?: boolean;
  /** A lista de ferramentas muda por conta: o cache dela não pode ser compartilhado. */
  listaPorConta?: boolean;
  chamarTool(
    nome: string,
    args: Record<string, unknown>,
    chamada: ChamadaMcp
  ): Promise<ResultadoTool>;
}

export interface RespostaHttp {
  status: number;
  headers: Record<string, string>;
  body: string | null;
}

type Id = string | number | null;
type Obj = Record<string, unknown>;

const JSON_CT = { "content-type": "application/json" };
const resposta = (status: number, obj: unknown): RespostaHttp => ({
  status,
  headers: JSON_CT,
  body: JSON.stringify(obj),
});
const erro = (status: number, id: Id, code: number, message: string, data?: unknown) =>
  resposta(status, {
    jsonrpc: "2.0",
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  });
const sucesso = (id: Id, result: unknown) => resposta(200, { jsonrpc: "2.0", id, result });
const ACEITO: RespostaHttp = { status: 202, headers: {}, body: null };

function decodificarNome(v: string): string {
  const m = /^=\?base64\?(.*)\?=$/.exec(v);
  if (!m) return v;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)));
  } catch {
    return v;
  }
}

const listarTools = (srv: ServidorMcp) =>
  srv.tools.map(({ name, title, description, inputSchema, annotations }) => ({
    name,
    title,
    description,
    inputSchema,
    annotations: { title, ...annotations },
  }));

const listarPrompts = (srv: ServidorMcp) =>
  srv.prompts.map(({ name, title, description, arguments: a }) => ({
    name,
    title,
    description,
    arguments: a ?? [],
  }));

type Execucao =
  | { ok: true; result: Obj }
  | { ok: false; code: number; message: string; data?: unknown };

const objeto = (v: unknown): Obj | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null;

/** O app declara o envio de arquivo? Com um `revision` que não conhecemos, conta como não declarado. */
function declaraEnvio(meta: Obj): boolean {
  const ext = objeto(objeto(objeto(meta[META_CLIENTE])?.extensions)?.[EXTENSAO_ARQUIVOS]);
  return !!ext && !("revision" in ext) && !!objeto(ext.upload);
}

async function executarMetodo(
  metodo: string,
  params: Obj,
  srv: ServidorMcp,
  chamada: ChamadaMcp
): Promise<Execucao> {
  if (metodo === "tools/list") return { ok: true, result: { tools: listarTools(srv) } };
  if (metodo === "prompts/list") return { ok: true, result: { prompts: listarPrompts(srv) } };
  if (metodo === "tools/call") {
    const nome = params.name;
    if (typeof nome !== "string" || !srv.tools.some((t) => t.name === nome)) {
      return { ok: false, code: ERRO.PARAMS, message: `Unknown tool: ${String(nome)}` };
    }
    const args = params.arguments ?? {};
    if (typeof args !== "object" || args === null || Array.isArray(args)) {
      return { ok: false, code: ERRO.PARAMS, message: "arguments deve ser um objeto" };
    }
    let r: ResultadoTool;
    try {
      r = await srv.chamarTool(nome, args as Obj, chamada);
    } catch {
      r = {
        content: [{ type: "text", text: "Erro interno ao executar a ferramenta." }],
        isError: true,
      };
    }
    const { pedidoDeEnvio, erroProtocolo, ...resultado } = r;
    if (erroProtocolo) {
      const message = r.content[0]?.text ?? "Chamada recusada";
      return erroProtocolo === "sem_envio"
        ? {
            ok: false,
            code: ERRO.CAPACIDADE,
            message,
            data: { requiredCapabilities: { extensions: { [EXTENSAO_ARQUIVOS]: { upload: {} } } } },
          }
        : { ok: false, code: ERRO.PARAMS, message };
    }
    if (pedidoDeEnvio) {
      return {
        ok: true,
        result: {
          resultType: "input_required",
          requestState: pedidoDeEnvio.requestState,
          _meta: { [EXTENSAO_ARQUIVOS]: { uploads: pedidoDeEnvio.uploads } },
        },
      };
    }
    return { ok: true, result: { ...resultado } };
  }
  if (metodo === "prompts/get") {
    const p = srv.prompts.find((x) => x.name === params.name);
    if (!p)
      return { ok: false, code: ERRO.PARAMS, message: `Unknown prompt: ${String(params.name)}` };
    const args = (
      params.arguments && typeof params.arguments === "object" ? params.arguments : {}
    ) as Obj;
    const faltando = (p.arguments ?? []).filter(
      (a) => a.required && typeof args[a.name] !== "string"
    );
    if (faltando.length) {
      return {
        ok: false,
        code: ERRO.PARAMS,
        message: `Argumento obrigatório: ${faltando.map((a) => a.name).join(", ")}`,
      };
    }
    const texto = Object.fromEntries(
      Object.entries(args).filter(([, v]) => typeof v === "string")
    ) as Record<string, string>;
    return {
      ok: true,
      result: {
        description: p.description,
        messages: [{ role: "user", content: { type: "text", text: p.montar(texto) } }],
      },
    };
  }
  return { ok: false, code: ERRO.METODO, message: `Method not found: ${metodo}` };
}

/** O corpo é um server/discover da era moderna? (mcp/index.ts responde a ele mesmo a quem perdeu o acesso.) */
export function ehDescoberta(corpoTexto: string): boolean {
  try {
    const m = objeto(JSON.parse(corpoTexto));
    const meta = objeto(objeto(m?.params)?._meta);
    return m?.method === "server/discover" && typeof meta?.[META_VERSAO] === "string";
  } catch {
    return false;
  }
}

export async function tratarPostMcp(
  headers: Headers,
  corpoTexto: string,
  srv: ServidorMcp
): Promise<RespostaHttp> {
  let msg: unknown;
  try {
    msg = JSON.parse(corpoTexto);
  } catch {
    return erro(400, null, ERRO.PARSE, "Parse error");
  }
  if (Array.isArray(msg)) return erro(400, null, ERRO.REQUISICAO, "Batch não suportado");
  if (!msg || typeof msg !== "object") return erro(400, null, ERRO.REQUISICAO, "Invalid Request");
  const m = msg as Obj;
  if (m.jsonrpc !== "2.0") return erro(400, null, ERRO.REQUISICAO, "Invalid Request");
  if (typeof m.method !== "string") return ACEITO; // resposta do cliente
  const temId = typeof m.id === "string" || typeof m.id === "number";
  if (!temId) return ACEITO; // notificação
  const id = m.id as string | number;
  const metodo = m.method;
  const params = (
    m.params && typeof m.params === "object" && !Array.isArray(m.params) ? m.params : {}
  ) as Obj;
  const meta = (params._meta && typeof params._meta === "object" ? params._meta : {}) as Obj;
  const versaoMeta = meta[META_VERSAO];
  const cabVersao = headers.get("mcp-protocol-version");

  if (typeof versaoMeta === "string") {
    // ── Era moderna (2026-07-28)
    if (versaoMeta !== VERSAO_MODERNA) {
      return erro(400, id, ERRO.VERSAO, "Unsupported protocol version", {
        supported: VERSOES_SUPORTADAS,
        requested: versaoMeta,
      });
    }
    if (cabVersao && cabVersao !== versaoMeta) {
      return erro(400, id, ERRO.CABECALHO, "Header mismatch: MCP-Protocol-Version");
    }
    const cabMetodo = headers.get("mcp-method");
    if (cabMetodo && cabMetodo !== metodo)
      return erro(400, id, ERRO.CABECALHO, "Header mismatch: Mcp-Method");
    const cabNome = headers.get("mcp-name");
    if (cabNome && typeof params.name === "string" && decodificarNome(cabNome) !== params.name) {
      return erro(400, id, ERRO.CABECALHO, "Header mismatch: Mcp-Name");
    }
    const _meta = { [META_SERVIDOR]: srv.info };
    if (metodo === "server/discover") {
      return sucesso(id, {
        resultType: "complete",
        supportedVersions: VERSOES_SUPORTADAS,
        capabilities: {
          tools: {},
          prompts: {},
          ...(srv.recebeArquivos ? { extensions: { [EXTENSAO_ARQUIVOS]: { upload: {} } } } : {}),
        },
        instructions: srv.instructions,
        ttlMs: TTL_MS,
        cacheScope: "public",
        _meta,
      });
    }
    const r = await executarMetodo(metodo, params, srv, {
      enviaArquivo: declaraEnvio(meta),
      requestState:
        params.requestState === undefined
          ? null
          : typeof params.requestState === "string"
            ? params.requestState
            : "",
    });
    if (!r.ok) {
      const status = r.code === ERRO.METODO ? 404 : r.code === ERRO.CAPACIDADE ? 400 : 200;
      return erro(status, id, r.code, r.message, r.data);
    }
    const cacheScope = metodo === "tools/list" && srv.listaPorConta ? "private" : "public";
    const cache = metodo.endsWith("/list") ? { ttlMs: TTL_MS, cacheScope } : {};
    return sucesso(id, {
      resultType: "complete",
      ...r.result,
      ...cache,
      _meta: { ..._meta, ...objeto(r.result._meta) },
    });
  }

  // ── Era legada (2025-11-25 / 2025-06-18)
  if (metodo === "initialize") {
    const pedida = params.protocolVersion;
    const versao =
      typeof pedida === "string" && VERSOES_LEGADAS.includes(pedida) ? pedida : VERSOES_LEGADAS[0];
    return sucesso(id, {
      protocolVersion: versao,
      capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
      serverInfo: srv.info,
      instructions: srv.instructions,
    });
  }
  if (cabVersao && !HEADERS_TOLERADOS.has(cabVersao)) {
    return erro(400, id, ERRO.REQUISICAO, `Unsupported MCP-Protocol-Version: ${cabVersao}`);
  }
  if (metodo === "ping") return sucesso(id, {});
  const r = await executarMetodo(metodo, params, srv, { enviaArquivo: false, requestState: null });
  if (!r.ok) return erro(200, id, r.code, r.message, r.data);
  return sucesso(id, r.result);
}
