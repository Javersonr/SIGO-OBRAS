/**
 * Envio direto de um arquivo da conversa (extensão MCP io.modelcontextprotocol/files, só para conector
 * listado no diretório da Anthropic). Regras puras: o schema do argumento de arquivo, a leitura do
 * pedido, a impressão digital da chamada e a conferência do SHA-256.
 *
 * O envio usa a mesma tabela e a mesma rotina do link de envio (mcp_link_envio, criarLinkEnvio e
 * registrarEnvio): o `requestState` do protocolo é o id do link, de uso único e com 2 h de validade.
 * Em `arquivos[0].envio_direto` ficam a impressão do pedido, o tamanho e o SHA-256 declarados, que a
 * 2ª chamada tem de repetir e o arquivo recebido tem de confirmar.
 */
import { LIMITE_BYTES, MIME_DO_TIPO, validarPedidoLink } from "./envio-regras.ts";
import type { AlvoEnvio, ArquivoPedido } from "./envio-regras.ts";

export interface MarcaEnvioDireto {
  pedido: string; // SHA-256 (hex) da ferramenta + argumentos
  tamanho: number;
  sha256: string; // base64url sem "=", como o Claude manda
}

const GENERICO = "application/octet-stream";

/** O objeto de arquivo é copiado da documentação: mudar propriedades faz o Claude não reconhecer. */
export const SCHEMA_ARQUIVO = {
  type: "object",
  description: "PDF ou planilha .xlsx, até 50 MB (atestado: só PDF, até 25 MB).",
  "x-mcp-file": {
    accept: [MIME_DO_TIPO.pdf, MIME_DO_TIPO.xlsx],
    maxSize: LIMITE_BYTES.oportunidade,
  },
  properties: {
    id: { type: "string", minLength: 1, maxLength: 128 },
    name: { type: "string" },
    mimeType: { type: "string" },
    size: { type: "integer", minimum: 0 },
    digest: {
      type: "object",
      properties: { algorithm: { const: "sha-256" }, value: { type: "string" } },
      required: ["algorithm", "value"],
    },
  },
  required: ["id", "mimeType", "size", "digest"],
};

const CAMPOS = ["oportunidade_id", "atestado_id", "arquivo", "pasta", "categoria"];
const CAMPOS_ARQUIVO = ["id", "name", "mimeType", "size", "digest"];

export type PedidoEnvioDireto = {
  alvo: AlvoEnvio;
  alvoId: string;
  arquivo: ArquivoPedido;
  fileId: string;
  tamanho: number;
  sha256: string;
};

const megas = (n: number) => `${Math.round(n / 1048576)} MB`;
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Argumentos da ferramenta → pedido conferido, ou os erros em frases para o usuário. */
export function lerPedidoEnvioDireto(
  args: Record<string, unknown>
): { ok: true; pedido: PedidoEnvioDireto } | { ok: false; erros: string[] } {
  const erros: string[] = [];
  const fora = Object.keys(args).filter((k) => !CAMPOS.includes(k));
  if (fora.length) erros.push(`Campos não aceitos: ${fora.join(", ")}`);
  const temOp = args.oportunidade_id !== undefined && args.oportunidade_id !== null;
  const temAt = args.atestado_id !== undefined && args.atestado_id !== null;
  if (temOp === temAt) erros.push("Informe oportunidade_id ou atestado_id (só um dos dois)");
  const alvo: AlvoEnvio = temAt && !temOp ? "atestado" : "oportunidade";

  const a = obj(args.arquivo);
  if (!a) return { ok: false, erros: [...erros, "arquivo: anexe um PDF ou .xlsx na conversa"] };
  const foraArq = Object.keys(a).filter((k) => !CAMPOS_ARQUIVO.includes(k));
  if (foraArq.length) erros.push(`arquivo: campos não aceitos: ${foraArq.join(", ")}`);
  const fileId = typeof a.id === "string" && a.id && a.id.length <= 128 ? a.id : "";
  if (!fileId) erros.push("arquivo.id é obrigatório");
  const tamanho = typeof a.size === "number" && Number.isInteger(a.size) ? a.size : -1;
  const limite = LIMITE_BYTES[alvo];
  if (tamanho < 0) erros.push("arquivo.size é obrigatório");
  else if (tamanho === 0) erros.push("O arquivo está vazio");
  else if (tamanho > limite)
    erros.push(`O arquivo tem ${megas(tamanho)} e o SIGO aceita até ${megas(limite)}`);
  const d = obj(a.digest);
  const sha256 = typeof d?.value === "string" ? d.value : "";
  if (d?.algorithm !== "sha-256" || !/^[A-Za-z0-9_-]{43}$/.test(sha256))
    erros.push("arquivo.digest deve ser sha-256 em base64url");

  // nome, pasta, categoria e alvo: as MESMAS regras do link de envio
  const link = validarPedidoLink({
    alvo,
    [alvo === "atestado" ? "atestado_id" : "oportunidade_id"]:
      alvo === "atestado" ? args.atestado_id : args.oportunidade_id,
    arquivos: [{ nome: a.name, pasta: args.pasta, categoria: args.categoria }],
  });
  if (!link.ok) erros.push(...link.erros.map((e) => e.replace(/^arquivos\[0\]\.?/, "arquivo.")));
  // o tipo sai do nome; o app manda octet-stream quando não conhece (os bytes são conferidos depois)
  const mime = typeof a.mimeType === "string" ? a.mimeType.split(";")[0].trim().toLowerCase() : "";
  if (link.ok && mime !== GENERICO && mime !== MIME_DO_TIPO[link.arquivos[0].tipo])
    erros.push("O tipo do arquivo não combina com a extensão do nome");
  if (erros.length || !link.ok) return { ok: false, erros };
  return {
    ok: true,
    pedido: { alvo, alvoId: link.alvoId, arquivo: link.arquivos[0], fileId, tamanho, sha256 },
  };
}

/** JSON com as chaves em ordem: a ordem dos campos não pode mudar a impressão. */
function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  const o = obj(v);
  if (!o) return JSON.stringify(v) ?? "null";
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`)
    .join(",")}}`;
}

export async function impressaoDoPedido(
  ferramenta: string,
  args: Record<string, unknown>
): Promise<string> {
  const bytes = new TextEncoder().encode(canonico({ ferramenta, args }));
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...h].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Base64url(bytes: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return btoa(String.fromCharCode(...h))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** A marca gravada no link, ou null quando o link não nasceu de um envio direto. */
export function marcaDoEnvioDireto(arquivos: unknown): MarcaEnvioDireto | null {
  const m = obj(obj(Array.isArray(arquivos) ? arquivos[0] : null)?.envio_direto);
  return m &&
    typeof m.pedido === "string" &&
    typeof m.tamanho === "number" &&
    typeof m.sha256 === "string"
    ? { pedido: m.pedido, tamanho: m.tamanho, sha256: m.sha256 }
    : null;
}

/** Quem vê a ferramenta: "todos", ou só os e-mails da lista (fase de teste). Vazio = ninguém. */
export function envioDiretoLigado(
  config: string | null | undefined,
  email: string | null
): { anuncia: boolean; paraEstaConta: boolean; porConta: boolean } {
  const lista = String(config ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  const todos = lista.includes("todos");
  return {
    anuncia: lista.length > 0,
    paraEstaConta: todos || (!!email && lista.includes(email.toLowerCase())),
    porConta: lista.length > 0 && !todos,
  };
}
