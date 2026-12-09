/**
 * contrato — validação estrita da entrada de cada ação (T23) e montagem das respostas do Anexo A
 * (ponte ↔ função, versão 1). Campo desconhecido é recusado, nunca ignorado. Puro: sem rede, sem banco.
 */
import type { Acao } from "./acesso.ts";

// ------------------------------------------------------------------ hashes (Anexo A, transporte.hashes)

async function sha256Hex(texto: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const normalizarGrupo = (g: string) => g.trim().toLowerCase();

/** SHA-256 em hex minúsculo de lower(trim(grupo)). */
export function hashGrupo(grupo: string): Promise<string> {
  return sha256Hex(normalizarGrupo(grupo));
}

/** SHA-256 em hex minúsculo de lower(trim(grupo)) + "|" + id da mensagem. */
export function hashMensagem(grupo: string, mensagemId: string): Promise<string> {
  return sha256Hex(normalizarGrupo(grupo) + "|" + mensagemId);
}

// ------------------------------------------------------------------ respostas

export type Modo = "ensaio" | "real";

export function respostaOk<T extends Record<string, unknown>>(modo: Modo, dados: T) {
  return { success: true as const, versao: 1 as const, modo, ...dados };
}

export function respostaErro(codigo: string, mensagem: string, campo?: string) {
  const r: { success: false; error: string; codigo: string; campo?: string } = {
    success: false,
    error: mensagem,
    codigo,
  };
  if (campo !== undefined) r.campo = campo;
  return r;
}

const STATUS: Record<string, number> = {
  json_invalido: 400,
  versao: 400,
  acao_desconhecida: 400,
  entrada_invalida: 400,
  campo_desconhecido: 400,
  despesa_invalida: 400,
  nao_autorizado: 401,
  grupo_nao_cadastrado: 403,
  lote_nao_encontrado: 404,
  documento_nao_encontrado: 404,
  metodo: 405,
  itens_pendentes: 409,
  arquivo_nao_enviado: 409,
  documento_ja_resolvido: 409,
  modo_ensaio: 409,
  modo_mudou: 409,
  corpo_grande: 413,
  limite: 429,
  indisponivel: 503,
};

export function statusDoCodigo(codigo: string): number {
  return STATUS[codigo] ?? 500;
}

// ------------------------------------------------------------------ validação

export type ResultadoEntrada<T> =
  | { ok: true; entrada: T }
  | {
      ok: false;
      status: 400;
      codigo: "entrada_invalida" | "campo_desconhecido";
      campo: string;
      error: string;
    };

class Recusa extends Error {
  codigo: "entrada_invalida" | "campo_desconhecido";
  campo: string;
  constructor(codigo: "entrada_invalida" | "campo_desconhecido", campo: string) {
    super(codigo);
    this.codigo = codigo;
    this.campo = campo;
  }
}

const ruim = (campo: string): never => {
  throw new Recusa("entrada_invalida", campo);
};

type Obj = Record<string, unknown>;

function objeto(v: unknown, campo: string, permitidos: string[]): Obj {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return ruim(campo);
  const o = v as Obj;
  for (const k of Object.keys(o)) {
    if (!permitidos.includes(k)) {
      throw new Recusa("campo_desconhecido", campo ? `${campo}.${k}` : k);
    }
  }
  return o;
}

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RE_HEX64 = /^[0-9a-f]{64}$/;
const RE_GRUPO = /^[0-9-]{5,64}@g\.us$/;
const RE_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const RE_MIME = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i;
const RE_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const MIMES_ACEITOS = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

const uuid = (v: unknown, campo: string): string =>
  typeof v === "string" && RE_UUID.test(v) ? v.toLowerCase() : ruim(campo);

function inteiro(v: unknown, campo: string, min: number, max: number): number {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : ruim(campo);
}

function iso(v: unknown, campo: string): Date {
  if (typeof v !== "string" || !RE_ISO.test(v)) return ruim(campo);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? ruim(campo) : d;
}

function textoOuNulo(v: unknown, campo: string, max: number): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string" || v.length > max) return ruim(campo);
  return v;
}

/** Sem caractere de controle, espaços juntados, cortado em `max`. */
function sanear(s: string, max: number): string {
  // deno-lint-ignore no-control-regex
  return s
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function lerMensagem(v: unknown, i: number, agora: Date) {
  const c = `lote.mensagens[${i}]`;
  const m = objeto(v, c, ["id", "enviada_em", "tipo", "texto", "arquivo", "recusa"]);
  if (typeof m.id !== "string" || !RE_ID.test(m.id)) ruim(`${c}.id`);
  const enviada = iso(m.enviada_em, `${c}.enviada_em`);
  if (
    enviada.getTime() < agora.getTime() - 7 * 86400000 ||
    enviada.getTime() > agora.getTime() + 10 * 60000
  ) {
    ruim(`${c}.enviada_em`);
  }
  const tipo = m.tipo;
  if (!["texto", "imagem", "documento", "audio", "outro"].includes(tipo as string))
    ruim(`${c}.tipo`);
  const texto = textoOuNulo(m.texto, `${c}.texto`, 10000);
  const recusa = m.recusa ?? null;
  if (recusa !== null && !["formato", "tamanho", "download"].includes(recusa as string))
    ruim(`${c}.recusa`);
  let arquivo: {
    nome: string | null;
    mime: string;
    tamanho: number;
    sha256: string | null;
  } | null = null;
  if (m.arquivo !== null && m.arquivo !== undefined) {
    if (tipo !== "imagem" && tipo !== "documento") ruim(`${c}.arquivo`);
    const a = objeto(m.arquivo, `${c}.arquivo`, ["nome", "mime", "tamanho", "sha256"]);
    if (typeof a.mime !== "string" || !RE_MIME.test(a.mime)) ruim(`${c}.arquivo.mime`);
    const mime = (a.mime as string).toLowerCase();
    if (recusa === null && !MIMES_ACEITOS.includes(mime)) ruim(`${c}.arquivo.mime`);
    const tamanho = inteiro(a.tamanho, `${c}.arquivo.tamanho`, 0, 2_000_000_000);
    let sha: string | null = null;
    if (a.sha256 === null || a.sha256 === undefined) {
      if (recusa === null) ruim(`${c}.arquivo.sha256`);
    } else if (typeof a.sha256 === "string" && RE_HEX64.test(a.sha256)) sha = a.sha256;
    else ruim(`${c}.arquivo.sha256`);
    const nome = textoOuNulo(a.nome, `${c}.arquivo.nome`, 255);
    arquivo = { nome, mime, tamanho, sha256: sha };
  }
  return {
    id: m.id as string,
    enviada_em: enviada.toISOString(),
    tipo: tipo as "texto" | "imagem" | "documento" | "audio" | "outro",
    texto,
    arquivo,
    recusa: recusa as "formato" | "tamanho" | "download" | null,
  };
}

function lerLote(v: unknown, agora: Date) {
  const l = objeto(v, "lote", ["chave", "grupo", "remetente", "mensagens"]);
  if (typeof l.chave !== "string" || !RE_HEX64.test(l.chave)) ruim("lote.chave");
  if (typeof l.grupo !== "string" || !RE_GRUPO.test(l.grupo)) ruim("lote.grupo");
  const r = objeto(l.remetente, "lote.remetente", ["chave", "nome"]);
  if (typeof r.chave !== "string" || !RE_HEX64.test(r.chave)) ruim("lote.remetente.chave");
  if (r.nome !== null && r.nome !== undefined && typeof r.nome !== "string")
    ruim("lote.remetente.nome");
  const nome = sanear(typeof r.nome === "string" ? r.nome : "", 80) || "Participante";
  if (!Array.isArray(l.mensagens) || l.mensagens.length < 1 || l.mensagens.length > 10)
    ruim("lote.mensagens");
  const mensagens = (l.mensagens as unknown[]).map((m, i) => lerMensagem(m, i, agora));
  const ids = new Set<string>();
  mensagens.forEach((m, i) => {
    if (ids.has(m.id)) ruim(`lote.mensagens[${i}].id`);
    ids.add(m.id);
  });
  return {
    chave: l.chave as string,
    grupo: l.grupo as string,
    remetente: { chave: r.chave as string, nome },
    mensagens,
  };
}

/** Valida e normaliza a entrada da ação (já com `versao` e `acao` conferidas pelo envelope). */
// deno-lint-ignore no-explicit-any
export function validarEntrada(acao: Acao, corpo: unknown, agora: Date): ResultadoEntrada<any> {
  try {
    const base = ["versao", "acao"];
    switch (acao) {
      case "estado":
      case "documentos_aguardando":
      case "limpeza":
        objeto(corpo, "", base);
        return { ok: true, entrada: {} };
      case "abrir_lote": {
        const o = objeto(corpo, "", [...base, "lote"]);
        return { ok: true, entrada: { lote: lerLote(o.lote, agora) } };
      }
      case "ler_item": {
        const o = objeto(corpo, "", [...base, "lote_id", "indice"]);
        return {
          ok: true,
          entrada: {
            lote_id: uuid(o.lote_id, "lote_id"),
            indice: inteiro(o.indice, "indice", 0, 10),
          },
        };
      }
      case "concluir_lote": {
        const o = objeto(corpo, "", [...base, "lote_id", "forcar"]);
        if (o.forcar !== undefined && typeof o.forcar !== "boolean") ruim("forcar");
        return {
          ok: true,
          entrada: { lote_id: uuid(o.lote_id, "lote_id"), forcar: o.forcar === true },
        };
      }
      case "registrar_edicao": {
        const o = objeto(corpo, "", [...base, "grupo", "mensagem_id", "evento", "em"]);
        if (typeof o.grupo !== "string" || !RE_GRUPO.test(o.grupo)) ruim("grupo");
        if (typeof o.mensagem_id !== "string" || !RE_ID.test(o.mensagem_id)) ruim("mensagem_id");
        if (o.evento !== "editada" && o.evento !== "apagada") ruim("evento");
        return {
          ok: true,
          entrada: {
            grupo: o.grupo,
            mensagem_id: o.mensagem_id,
            evento: o.evento,
            em: iso(o.em, "em").toISOString(),
          },
        };
      }
      case "pendencias": {
        const o = objeto(corpo, "", [...base, "limite_por_lista"]);
        const lim =
          o.limite_por_lista === undefined
            ? 500
            : inteiro(o.limite_por_lista, "limite_por_lista", 1, 2000);
        return { ok: true, entrada: { limite_por_lista: lim } };
      }
      case "buscar_despesas": {
        const o = objeto(corpo, "", [...base, "texto", "valor"]);
        let texto: string | null = null;
        if (o.texto !== null && o.texto !== undefined) {
          if (typeof o.texto !== "string") ruim("texto");
          texto = (o.texto as string).trim();
          if (texto.length < 2 || texto.length > 60) ruim("texto");
        }
        let valor: number | null = null;
        if (o.valor !== null && o.valor !== undefined) {
          if (typeof o.valor !== "number" || !Number.isFinite(o.valor) || o.valor <= 0)
            ruim("valor");
          valor = o.valor as number;
        }
        if (texto === null && valor === null) ruim("texto");
        return { ok: true, entrada: { texto, valor } };
      }
      case "ligar_documento": {
        const o = objeto(corpo, "", [...base, "documento_id", "transacao_id"]);
        return {
          ok: true,
          entrada: {
            documento_id: uuid(o.documento_id, "documento_id"),
            transacao_id: uuid(o.transacao_id, "transacao_id"),
          },
        };
      }
      case "descartar_documento": {
        const o = objeto(corpo, "", [...base, "documento_id", "motivo"]);
        if (typeof o.motivo !== "string") ruim("motivo");
        const motivo = (o.motivo as string).trim();
        if (motivo.length < 3 || motivo.length > 300) ruim("motivo");
        return {
          ok: true,
          entrada: { documento_id: uuid(o.documento_id, "documento_id"), motivo },
        };
      }
    }
  } catch (recusa) {
    if (recusa instanceof Recusa) {
      return {
        ok: false,
        status: 400,
        codigo: recusa.codigo,
        campo: recusa.campo,
        error:
          recusa.codigo === "campo_desconhecido"
            ? "Campo desconhecido no pedido"
            : "Pedido fora do contrato",
      };
    }
    throw recusa; // defeito do próprio código (não é erro do banco)
  }
  return {
    ok: false,
    status: 400,
    codigo: "entrada_invalida",
    campo: "acao",
    error: "Pedido fora do contrato",
  };
}
