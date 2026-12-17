/**
 * camada — banco e Storage do agente de despesas presos à empresa da chave (§6.9), no molde de
 * `camadaDaEmpresa` (_shared/conector/camada-empresa.ts), mas própria e com listas fechadas.
 *
 * - Leitura: só as tabelas de TABELAS_LEITURA, sempre com `empresa_id = <empresa>` e, quando a tabela
 *   tem exclusão lógica, `deleted_at is null`. `empresa()` lê só a linha da própria empresa.
 * - Inserção e atualização: só lote, item e documento do agente. INSERT grava `empresa_id`; UPDATE
 *   filtra por ele; `id`, `empresa_id` e `created_at` não entram no patch. Documento repetido por
 *   `(lote_id, indice)` devolve a linha existente (retomada, T25).
 * - `transacao_financeira` e `transacao_anexo` só mudam pelas RPCs; não existe método de exclusão.
 * - RPC: só as de RPCS_AGENTE, com `p_empresa_id` injetado.
 * - Storage: bucket `comprovantes`, caminhos `<empresa>/agente-despesas/...`, quatro métodos.
 * - Erro do supabase-js nunca sobe como está: vira ErroAgente com o código traduzido (§6.5).
 *
 * Puro (banco injetado): roda no Deno e no Node (node --test).
 */
import { storageDaEmpresa, type StorageConector } from "../_shared/conector/camada-empresa.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;
// deno-lint-ignore no-explicit-any
type Consulta = any;

export const TABELAS_LEITURA = [
  "transacao_financeira",
  "transacao_anexo",
  "projeto",
  "fornecedor",
  "agente_despesas_config",
  "agente_despesas_lote",
  "agente_despesas_item",
  "agente_despesas_lancamento",
  "agente_despesas_documento",
  "agente_despesas_fundo_fixo",
  "conta_financeira",
] as const;
export type TabelaLeitura = (typeof TABELAS_LEITURA)[number];

export const TABELAS_GRAVACAO = [
  "agente_despesas_lote",
  "agente_despesas_item",
  "agente_despesas_documento",
] as const;
export type TabelaGravacao = (typeof TABELAS_GRAVACAO)[number];

export const RPCS_AGENTE = [
  "agente_despesas_lancar",
  "agente_despesas_lancar_paga",
  "agente_despesas_anexar",
  "agente_despesas_descartar",
  "agente_despesas_candidatas_nota",
  "agente_despesas_buscar",
  "agente_despesas_pendencias",
  // 0192 (§7.16): o arquivo reenviado fecha a cópia aguardando de um lote mais antigo do mesmo grupo
  "agente_despesas_resolver_reenviados",
] as const;
export type RpcAgente = (typeof RPCS_AGENTE)[number];

export const BUCKET = "comprovantes";

const SEM_EXCLUSAO_LOGICA = new Set<string>([
  "agente_despesas_config",
  "agente_despesas_lote",
  "agente_despesas_item",
  "agente_despesas_lancamento",
  "agente_despesas_documento",
  "agente_despesas_fundo_fixo",
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROIBIDOS_INSERT = ["created_at", "deleted_at"];
const PROIBIDOS_UPDATE = ["id", "empresa_id", "created_at", "deleted_at"];
const PAGINA = 1000;

export type CodigoErroAgente =
  | "tabela_nao_permitida"
  | "rpc_nao_permitida"
  | "campo_proibido"
  | "caminho_proibido"
  | "id_invalido"
  | "unico"
  | "banco"
  | "defeito"
  | "modo_mudou"
  | "documento_nao_encontrado"
  | "documento_ja_resolvido"
  | "despesa_invalida";

/** Erro da camada. A mensagem é só o código: nada do banco (nem dado de entrada) vai para ela. */
export class ErroAgente extends Error {
  codigo: CodigoErroAgente;
  /** código do Postgres (só para o log) */
  pg: string | null;
  /** sufixo do erro da RPC (ex.: "campo:p_indice"), só para o log */
  interno: string | null;
  constructor(codigo: CodigoErroAgente, pg: string | null = null, interno: string | null = null) {
    super(codigo);
    this.name = "ErroAgente";
    this.codigo = codigo;
    this.pg = pg;
    this.interno = interno;
  }
}

const CODIGOS_DAS_RPCS = new Set([
  "documento_nao_encontrado",
  "documento_ja_resolvido",
  "despesa_invalida",
]);

/** Erro do supabase-js → ErroAgente (§6.5). `agente_despesas:campo:*` e `referencia:*` são defeito (500). */
export function traduzirErro(
  error: { message?: unknown; code?: unknown } | null | undefined
): ErroAgente {
  const msg = typeof error?.message === "string" ? error.message : "";
  const pg = typeof error?.code === "string" ? error.code.slice(0, 10) : null;
  const m = /^agente_despesas:([a-z_]+)(?::([a-z0-9_.:[\]]{1,60}))?/.exec(msg);
  if (m) {
    if (m[1] === "modo") return new ErroAgente("modo_mudou", pg);
    if (CODIGOS_DAS_RPCS.has(m[1])) return new ErroAgente(m[1] as CodigoErroAgente, pg);
    return new ErroAgente("defeito", pg, m[2] ? `${m[1]}:${m[2]}` : m[1]);
  }
  if (pg === "23505") return new ErroAgente("unico", pg);
  return new ErroAgente("banco", pg);
}

function resolver<T>(r: { data: T | null; error: unknown }): T | null {
  if (r.error) throw traduzirErro(r.error as { message?: unknown; code?: unknown });
  return r.data ?? null;
}

function exigirLeitura(tabela: string): TabelaLeitura {
  if (!(TABELAS_LEITURA as readonly string[]).includes(tabela)) {
    throw new ErroAgente("tabela_nao_permitida");
  }
  return tabela as TabelaLeitura;
}

function exigirGravacao(tabela: string): TabelaGravacao {
  if (!(TABELAS_GRAVACAO as readonly string[]).includes(tabela)) {
    throw new ErroAgente("tabela_nao_permitida");
  }
  return tabela as TabelaGravacao;
}

export interface StorageAgente {
  from(bucket: string): {
    createSignedUploadUrl: ReturnType<StorageConector["from"]>["createSignedUploadUrl"];
    createSignedUrl: ReturnType<StorageConector["from"]>["createSignedUrl"];
    download: ReturnType<StorageConector["from"]>["download"];
    remove: ReturnType<StorageConector["from"]>["remove"];
  };
}

export interface CamadaAgente {
  readonly empresaId: string;
  empresa<T = Record<string, unknown>>(colunas: string): Promise<T | null>;
  lerLinhas<T = Record<string, unknown>>(
    tabela: TabelaLeitura,
    colunas: string,
    filtrar?: (q: Consulta) => Consulta,
    limite?: number
  ): Promise<T[]>;
  lerUma<T = Record<string, unknown>>(
    tabela: TabelaLeitura,
    colunas: string,
    filtrar: (q: Consulta) => Consulta
  ): Promise<T | null>;
  porId<T = Record<string, unknown>>(
    tabela: TabelaLeitura,
    id: string,
    colunas: string
  ): Promise<T | null>;
  inserir<T = Record<string, unknown>>(
    tabela: TabelaGravacao,
    linhas: Record<string, unknown>[],
    colunasRetorno?: string
  ): Promise<T[]>;
  /** INSERT do documento; repetido por (lote_id, indice) → a linha que já existe (T25). */
  inserirDocumento<T = Record<string, unknown>>(linha: Record<string, unknown>): Promise<T>;
  atualizar<T = Record<string, unknown>>(
    tabela: TabelaGravacao,
    id: string,
    patch: Record<string, unknown>,
    colunasRetorno?: string,
    condicao?: (q: Consulta) => Consulta
  ): Promise<T | null>;
  rpc<T = unknown>(nome: RpcAgente, params: Record<string, unknown>): Promise<T>;
  readonly storage: StorageAgente;
}

export function camadaDoAgente(admin: Admin, empresaId: string): CamadaAgente {
  if (typeof empresaId !== "string" || !UUID.test(empresaId)) throw new ErroAgente("id_invalido");
  const empresa = empresaId.toLowerCase();

  const base = (tabela: TabelaLeitura, colunas: string): Consulta => {
    let q = admin.from(tabela).select(colunas).eq("empresa_id", empresa);
    if (!SEM_EXCLUSAO_LOGICA.has(tabela)) q = q.is("deleted_at", null);
    return q;
  };

  const lerUma = async <T>(
    tabela: TabelaLeitura,
    colunas: string,
    filtrar: (q: Consulta) => Consulta
  ) => {
    const t = exigirLeitura(tabela);
    return resolver<T>(await filtrar(base(t, colunas)).limit(1).maybeSingle());
  };

  const inserir = async <T>(
    tabela: TabelaGravacao,
    linhas: Record<string, unknown>[],
    colunasRetorno = "id"
  ): Promise<T[]> => {
    const t = exigirGravacao(tabela);
    if (!linhas.length) return [];
    const prontas = linhas.map((linha) => {
      if (PROIBIDOS_INSERT.some((c) => c in linha)) throw new ErroAgente("campo_proibido");
      const vindo = linha.empresa_id;
      if (vindo !== undefined && String(vindo).toLowerCase() !== empresa) {
        throw new ErroAgente("campo_proibido");
      }
      return { ...linha, empresa_id: empresa };
    });
    return (resolver<T[]>(await admin.from(t).insert(prontas).select(colunasRetorno)) ?? []) as T[];
  };

  const exigirCaminho = (bucket: unknown, caminho: unknown) => {
    if (bucket !== BUCKET) throw new ErroAgente("caminho_proibido");
    if (
      typeof caminho !== "string" ||
      !caminho.toLowerCase().startsWith(`${empresa}/agente-despesas/`)
    ) {
      throw new ErroAgente("caminho_proibido");
    }
  };
  const confinado = storageDaEmpresa(admin.storage, empresa);

  const storage: StorageAgente = {
    from(bucket: string) {
      return {
        async createSignedUploadUrl(caminho: string) {
          exigirCaminho(bucket, caminho);
          return confinado.from(bucket).createSignedUploadUrl(caminho);
        },
        async createSignedUrl(caminho: string, segundos: number) {
          exigirCaminho(bucket, caminho);
          return confinado.from(bucket).createSignedUrl(caminho, segundos);
        },
        async download(caminho: string) {
          exigirCaminho(bucket, caminho);
          return confinado.from(bucket).download(caminho);
        },
        async remove(caminhos: string[]) {
          if (!Array.isArray(caminhos)) throw new ErroAgente("caminho_proibido");
          const lista = [...caminhos];
          for (const c of lista) exigirCaminho(bucket, c);
          return confinado.from(bucket).remove(lista);
        },
      };
    },
  };

  return {
    empresaId: empresa,
    storage,

    async empresa<T>(colunas: string): Promise<T | null> {
      return resolver<T>(
        await admin
          .from("empresa")
          .select(colunas)
          .eq("id", empresa)
          .is("deleted_at", null)
          .maybeSingle()
      );
    },

    async lerLinhas<T>(
      tabela: TabelaLeitura,
      colunas: string,
      filtrar?: (q: Consulta) => Consulta,
      limite = 5000
    ): Promise<T[]> {
      const t = exigirLeitura(tabela);
      const todas: T[] = [];
      for (let de = 0; de < limite; de += PAGINA) {
        let q = base(t, colunas);
        if (filtrar) q = filtrar(q);
        const ate = Math.min(de + PAGINA, limite) - 1;
        const pagina = (resolver<T[]>(await q.order("id").range(de, ate)) ?? []) as T[];
        todas.push(...pagina);
        if (pagina.length < ate - de + 1) break;
      }
      return todas;
    },

    lerUma,

    async porId<T>(tabela: TabelaLeitura, id: string, colunas: string): Promise<T | null> {
      exigirLeitura(tabela);
      if (typeof id !== "string" || !UUID.test(id)) return null;
      return lerUma<T>(tabela, colunas, (q) => q.eq("id", id.toLowerCase()));
    },

    inserir,

    async inserirDocumento<T>(linha: Record<string, unknown>): Promise<T> {
      try {
        const [d] = await inserir<T>("agente_despesas_documento", [linha], "*");
        return d;
      } catch (falha) {
        if (!(falha instanceof ErroAgente) || falha.codigo !== "unico") throw falha;
        const existente = await lerUma<T>("agente_despesas_documento", "*", (q) =>
          q.eq("lote_id", linha.lote_id).eq("indice", linha.indice)
        );
        if (!existente) throw new ErroAgente("banco", "23505");
        return existente;
      }
    },

    async atualizar<T>(
      tabela: TabelaGravacao,
      id: string,
      patch: Record<string, unknown>,
      colunasRetorno = "id",
      condicao?: (q: Consulta) => Consulta
    ): Promise<T | null> {
      const t = exigirGravacao(tabela);
      if (PROIBIDOS_UPDATE.some((c) => c in patch)) throw new ErroAgente("campo_proibido");
      if (typeof id !== "string" || !UUID.test(id)) return null;
      let q = admin.from(t).update(patch).eq("id", id.toLowerCase()).eq("empresa_id", empresa);
      if (condicao) q = condicao(q);
      return resolver<T>(await q.select(colunasRetorno).maybeSingle());
    },

    async rpc<T>(nome: RpcAgente, params: Record<string, unknown>): Promise<T> {
      if (!(RPCS_AGENTE as readonly string[]).includes(nome))
        throw new ErroAgente("rpc_nao_permitida");
      if ("p_empresa_id" in params) throw new ErroAgente("campo_proibido");
      return resolver<T>(await admin.rpc(nome, { ...params, p_empresa_id: empresa })) as T;
    },
  };
}
