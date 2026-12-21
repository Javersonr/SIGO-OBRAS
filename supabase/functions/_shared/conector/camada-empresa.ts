/**
 * Camada de dados do conector do Claude, presa à empresa da chave (spec 25/09 §3, o "ponto mais
 * sensível" do desenho). A chave opaca não é JWT, então não há RLS do usuário: o mcp usa service
 * role, e TODO acesso das ferramentas a tabela passa por aqui.
 *
 * - Lista fechada de tabelas e de RPCs: o resto lança antes de chegar ao banco.
 * - Toda leitura e toda atualização filtram por `empresa_id = <empresa da chave>` (e por
 *   `deleted_at is null`, quando a tabela tem exclusão lógica).
 * - Todo INSERT grava `empresa_id = <empresa da chave>`; um `empresa_id` diferente na linha lança.
 * - Toda RPC recebe `p_empresa_id = <empresa da chave>`, injetado aqui.
 * - Não existe método de exclusão de linhas. O Storage ganhou leitura (`download`) e gravação
 *   (`upload`) de objeto, para as cópias e os arquivos gerados pelo próprio servidor.
 * - O Storage que as ferramentas recebem vem de `storageDaEmpresa`: todo método que recebe caminho
 *   confere antes que ele é da pasta `<empresa_id>/` e, se não for, lança sem chamar o Storage. O
 *   confinamento não depende de cada ferramenta lembrar; mesmo assim, toda ref vinda do banco passa
 *   por `caminhoDaEmpresa` (arquivo-servidor.ts), que também confere o bucket.
 * - `obraDaOportunidade()` lê só o nome e o status da obra que nasceu de uma oportunidade (public.projeto não está na
 *   lista: as ferramentas não leem nem gravam obra).
 * - `empresa()` lê só a linha da própria empresa da chave em public.empresa (a tabela não está na
 *   lista: nenhum outro método a alcança).
 *
 * Puro (banco injetado): roda no Deno e no Node (node --test).
 */

// deno-lint-ignore no-explicit-any
export type Admin = any;
// deno-lint-ignore no-explicit-any
export type Consulta = any; // PostgrestFilterBuilder do supabase-js

export const TABELAS_DA_EMPRESA = [
  "oportunidade",
  "oportunidade_atualizacao",
  "status_oportunidade",
  "arquivo_oportunidade",
  "arquivo_texto_pagina",
  "acervo_perfil",
  "acervo_profissional",
  "acervo_atestado",
  "acervo_quantitativo",
  "acervo_documento",
  "orcamento_item",
  "proposta_oportunidade",
  "mcp_link_envio",
  "modelo_declaracao",
] as const;
export type TabelaDaEmpresa = (typeof TABELAS_DA_EMPRESA)[number];

/** Tabelas sem deleted_at: o filtro `deleted_at is null` não é aplicado. */
export const TABELAS_SEM_EXCLUSAO_LOGICA: ReadonlySet<TabelaDaEmpresa> = new Set<TabelaDaEmpresa>([
  "mcp_link_envio",
]);

export const RPCS_DA_EMPRESA = [
  "edital_analise_mesclar",
  "edital_analise_anexar_arquivos",
  "conector_texto_disponivel",
  "conector_buscar_oportunidades",
  "conector_cadastrar_atestado",
  "conector_substituir_orcamento",
  "conector_aplicar_desconto",
  "conector_gravar_arquivo",
] as const;
export type RpcDaEmpresa = (typeof RPCS_DA_EMPRESA)[number];

export type CodigoErroCamada =
  | "tabela_nao_permitida"
  | "rpc_nao_permitida"
  | "campo_proibido"
  | "id_invalido"
  | "banco";

export class ErroCamada extends Error {
  codigo: CodigoErroCamada;
  constructor(codigo: CodigoErroCamada, mensagem: string) {
    super(mensagem);
    this.name = "ErroCamada";
    this.codigo = codigo;
  }
}

/** A obra que nasceu de uma oportunidade (o "Ganho"). */
export interface ObraDaOportunidade {
  id: string;
  nome: string;
  status_nome: string | null;
  /** Quando a obra nasceu (o "Ganho"): o link de envio gerado antes dela não passou pela trava. */
  created_at: string | null;
}

export interface CamadaEmpresa {
  readonly empresaId: string;
  /** A linha da própria empresa da chave em public.empresa (null se ela sumiu). Só leitura. */
  empresa<T = Record<string, unknown>>(colunas: string): Promise<T | null>;
  /** A obra que nasceu desta oportunidade, ou null (não virou obra, é de outra empresa ou o id não é UUID). Só leitura. */
  obraDaOportunidade(oportunidadeId: string): Promise<ObraDaOportunidade | null>;
  /** select(colunas) já com .eq("empresa_id", empresaId) e, se a tabela tiver, .is("deleted_at", null). */
  ler(tabela: TabelaDaEmpresa, colunas: string, opcoes?: { incluirExcluidos?: boolean }): Consulta;
  /** Todas as linhas, paginando de 1000 em 1000 (.order("id").range); `filtrar` acrescenta filtros. Lança ErroCamada("banco") se passar de `limite`. */
  lerTodos<T = Record<string, unknown>>(
    tabela: TabelaDaEmpresa,
    colunas: string,
    filtrar?: (q: Consulta) => Consulta,
    limite?: number
  ): Promise<T[]>;
  /** Linha da empresa por id (null se não existe, se é de outra empresa ou se o id não é UUID). */
  porId<T = Record<string, unknown>>(
    tabela: TabelaDaEmpresa,
    id: string,
    colunas: string
  ): Promise<T | null>;
  /**
   * INSERT com empresa_id = empresaId SEMPRE (sobrescreve o que vier).
   * Linha com "id", "empresa_id" divergente, "created_at" ou "deleted_at" → ErroCamada("campo_proibido").
   */
  inserir<T = Record<string, unknown>>(
    tabela: TabelaDaEmpresa,
    linhas: Record<string, unknown>[],
    colunasRetorno?: string
  ): Promise<T[]>;
  /**
   * UPDATE … where id = $id and empresa_id = empresaId [and deleted_at is null]; `condicao` acrescenta filtros
   * (ex.: q => q.is("usado_em", null).gt("expira_em", agoraIso)). Devolve a linha ou null (nada casou).
   * patch com id, empresa_id, created_at ou deleted_at → ErroCamada("campo_proibido").
   */
  atualizar<T = Record<string, unknown>>(
    tabela: TabelaDaEmpresa,
    id: string,
    patch: Record<string, unknown>,
    colunasRetorno?: string,
    condicao?: (q: Consulta) => Consulta
  ): Promise<T | null>;
  /** RPC com p_empresa_id = empresaId injetado; params com p_empresa_id → ErroCamada("campo_proibido"). */
  rpc<T = unknown>(nome: RpcDaEmpresa, params: Record<string, unknown>): Promise<T>;
}

/** Só o Storage que as ferramentas usam (injetado: admin.storage em produção, fake nos testes). */
export interface StorageConector {
  from(bucket: string): {
    createSignedUploadUrl(caminho: string): Promise<{
      data: { signedUrl: string; token: string; path: string } | null;
      error: { message: string } | null;
    }>;
    createSignedUrl(
      caminho: string,
      segundos: number
    ): Promise<{ data: { signedUrl: string } | null; error: { message: string } | null }>;
    list(
      pasta: string,
      opcoes: { search: string; limit: number }
    ): Promise<{
      data: { name: string; metadata: { size?: number; mimetype?: string } | null }[] | null;
      error: { message: string } | null;
    }>;
    remove(caminhos: string[]): Promise<{ data: unknown; error: { message: string } | null }>;
    download(caminho: string): Promise<{ data: Blob | null; error: { message: string } | null }>;
    upload(
      caminho: string,
      corpo: Blob | Uint8Array,
      opcoes: { contentType: string; upsert: boolean }
    ): Promise<{ data: unknown; error: { message: string } | null }>;
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGINA = 1000;
const LIMITE_PADRAO = 20000;
const CAMPOS_PROIBIDOS_INSERT = ["id", "created_at", "deleted_at"];
const CAMPOS_PROIBIDOS_UPDATE = ["id", "empresa_id", "created_at", "deleted_at"];

function exigirTabela(tabela: string): TabelaDaEmpresa {
  if (!(TABELAS_DA_EMPRESA as readonly string[]).includes(tabela)) {
    throw new ErroCamada("tabela_nao_permitida", `Tabela fora da camada do conector: ${tabela}`);
  }
  return tabela as TabelaDaEmpresa;
}

/** Resposta do supabase-js → dados, ou ErroCamada("banco") com a mensagem do banco. */
export function dadosOuErro<T>(r: { data: T | null; error: { message: string } | null }): T | null {
  if (r.error) throw new ErroCamada("banco", r.error.message);
  return r.data ?? null;
}

/** empresaId que não é UUID → ErroCamada("id_invalido"). Não existe método de exclusão. */
export function camadaDaEmpresa(admin: Admin, empresaId: string): CamadaEmpresa {
  if (typeof empresaId !== "string" || !UUID.test(empresaId)) {
    throw new ErroCamada("id_invalido", "Empresa da chave inválida");
  }
  const empresa = empresaId.toLowerCase();

  const ler = (
    tabela: TabelaDaEmpresa,
    colunas: string,
    opcoes: { incluirExcluidos?: boolean } = {}
  ): Consulta => {
    const t = exigirTabela(tabela);
    let q = admin.from(t).select(colunas).eq("empresa_id", empresa);
    if (!TABELAS_SEM_EXCLUSAO_LOGICA.has(t) && !opcoes.incluirExcluidos)
      q = q.is("deleted_at", null);
    return q;
  };

  return {
    empresaId: empresa,
    ler,

    async empresa<T = Record<string, unknown>>(colunas: string): Promise<T | null> {
      return dadosOuErro<T>(
        await admin
          .from("empresa")
          .select(colunas)
          .eq("id", empresa)
          .is("deleted_at", null)
          .maybeSingle()
      );
    },

    async obraDaOportunidade(oportunidadeId: string): Promise<ObraDaOportunidade | null> {
      if (typeof oportunidadeId !== "string" || !UUID.test(oportunidadeId)) return null;
      // uma oportunidade pode ter gerado mais de uma obra: a primeira basta para saber que virou
      const obras = dadosOuErro<ObraDaOportunidade[]>(
        await admin
          .from("projeto")
          .select("id, nome, status_nome, created_at")
          .eq("empresa_id", empresa)
          .eq("oportunidade_origem_id", oportunidadeId.toLowerCase())
          .is("deleted_at", null)
          .order("created_at", { ascending: true })
          .limit(1)
      );
      return obras?.[0] ?? null;
    },

    async lerTodos<T = Record<string, unknown>>(
      tabela: TabelaDaEmpresa,
      colunas: string,
      filtrar?: (q: Consulta) => Consulta,
      limite = LIMITE_PADRAO
    ): Promise<T[]> {
      const todas: T[] = [];
      for (let de = 0; ; de += PAGINA) {
        let q = ler(tabela, colunas);
        if (filtrar) q = filtrar(q);
        const pagina = (dadosOuErro<T[]>(await q.order("id").range(de, de + PAGINA - 1)) ??
          []) as T[];
        todas.push(...pagina);
        if (todas.length > limite) {
          throw new ErroCamada("banco", `Mais de ${limite} linhas em ${tabela}`);
        }
        if (pagina.length < PAGINA) return todas;
      }
    },

    async porId<T = Record<string, unknown>>(
      tabela: TabelaDaEmpresa,
      id: string,
      colunas: string
    ): Promise<T | null> {
      exigirTabela(tabela);
      if (typeof id !== "string" || !UUID.test(id)) return null;
      return dadosOuErro<T>(await ler(tabela, colunas).eq("id", id.toLowerCase()).maybeSingle());
    },

    async inserir<T = Record<string, unknown>>(
      tabela: TabelaDaEmpresa,
      linhas: Record<string, unknown>[],
      colunasRetorno = "id"
    ): Promise<T[]> {
      const t = exigirTabela(tabela);
      if (!linhas.length) return [];
      const prontas = linhas.map((linha) => {
        const proibido = CAMPOS_PROIBIDOS_INSERT.find((c) => c in linha);
        if (proibido)
          throw new ErroCamada("campo_proibido", `Campo não aceito no INSERT: ${proibido}`);
        const vindo = linha.empresa_id;
        if (vindo !== undefined && String(vindo).toLowerCase() !== empresa) {
          throw new ErroCamada("campo_proibido", "empresa_id diferente da empresa da chave");
        }
        return { ...linha, empresa_id: empresa };
      });
      return (dadosOuErro<T[]>(await admin.from(t).insert(prontas).select(colunasRetorno)) ??
        []) as T[];
    },

    async atualizar<T = Record<string, unknown>>(
      tabela: TabelaDaEmpresa,
      id: string,
      patch: Record<string, unknown>,
      colunasRetorno = "id",
      condicao?: (q: Consulta) => Consulta
    ): Promise<T | null> {
      const t = exigirTabela(tabela);
      const proibido = CAMPOS_PROIBIDOS_UPDATE.find((c) => c in patch);
      if (proibido)
        throw new ErroCamada("campo_proibido", `Campo não aceito no UPDATE: ${proibido}`);
      if (typeof id !== "string" || !UUID.test(id)) return null;
      let q = admin.from(t).update(patch).eq("id", id.toLowerCase()).eq("empresa_id", empresa);
      if (!TABELAS_SEM_EXCLUSAO_LOGICA.has(t)) q = q.is("deleted_at", null);
      if (condicao) q = condicao(q);
      return dadosOuErro<T>(await q.select(colunasRetorno).maybeSingle());
    },

    async rpc<T = unknown>(nome: RpcDaEmpresa, params: Record<string, unknown>): Promise<T> {
      if (!(RPCS_DA_EMPRESA as readonly string[]).includes(nome)) {
        throw new ErroCamada("rpc_nao_permitida", `RPC fora da camada do conector: ${nome}`);
      }
      if ("p_empresa_id" in params) {
        throw new ErroCamada("campo_proibido", "p_empresa_id vem da chave, não dos parâmetros");
      }
      const r = await admin.rpc(nome, { ...params, p_empresa_id: empresa });
      return dadosOuErro<T>(r) as T;
    },
  };
}

/**
 * A ÚNICA regra de "caminho seguro dentro da pasta da empresa" do conector (o `storageDaEmpresa` abaixo e o
 * `caminhoDaEmpresa` de arquivo-servidor.ts usam esta função; nenhum dos dois repete a regra).
 *
 * Por que tantas regras: o storage-js monta a URL do pedido com o caminho CRU e o parser de URL mexe nele —
 * REMOVE tab, LF e CR de qualquer ponto (".\t." vira ".." e o pedido sai da pasta da empresa), tira espaço e
 * controle do fim da URL, trata "\" como "/" e "%2e" como ".". Em ordem, o caminho só vale se:
 *  1. é texto, sem caractere de controle (U+0000–U+001F e U+007F–U+009F) e sem espaço no começo ou no fim;
 *  2. não tem "\", "?", "#" nem "%";
 *  3. dividido por "/", nenhum segmento é vazio, "." ou ".." (pontos DENTRO de um nome, "Ltda..pdf", passam);
 *  4. o primeiro segmento é a empresa (sem diferenciar maiúsculas de minúsculas);
 *  5. há ao menos um segmento depois da empresa (`comoPasta`: a pasta do `list` pode ser só a empresa).
 * Sem lista branca de caracteres: acento, espaço no meio e emoji passam (a tela só grava [A-Za-z0-9._/-],
 * mas refs antigas ou editadas à mão podem ter mais, e isso não sai da pasta).
 */
export function caminhoSeguroDaEmpresa(
  caminho: unknown,
  empresaId: string,
  comoPasta = false
): boolean {
  if (typeof caminho !== "string" || typeof empresaId !== "string") return false;
  if (/[\u0000-\u001f\u007f-\u009f]/.test(caminho) || /^ | $/.test(caminho)) return false;
  if (/[\\?#%]/.test(caminho)) return false;
  const partes = caminho.split("/");
  if (partes.some((p) => p === "" || p === "." || p === "..")) return false;
  if (partes[0].toLowerCase() !== empresaId.toLowerCase()) return false;
  return comoPasta || partes.length >= 2;
}

/**
 * O Storage das ferramentas, confinado à pasta da empresa da chave POR CONSTRUÇÃO (o conector usa a
 * chave de serviço: o Storage não confere nada sozinho). Todo método que recebe caminho confere,
 * antes de chamar o Storage de verdade, com `caminhoSeguroDaEmpresa` (começa pela empresa da chave, sem
 * segmento vazio, "." ou "..", sem caractere de controle nem "\", "?", "#", "%"; em `list`, a pasta pode
 * ser só `<empresaId>`).
 * Fora disso lança ErroCamada("campo_proibido") ANTES de qualquer chamada, com uma mensagem que traz só
 * o bucket (o caminho pode ser de outra empresa). A recusa é sempre promessa rejeitada.
 *
 * Só os métodos de StorageConector existem no objeto devolvido: o que o supabase-js tem além deles
 * (copy, move, getPublicUrl…) não passa. Qualquer bucket vale; o bucket certo de cada ref continua
 * sendo conferido por quem lê a ref (caminhoDaEmpresa).
 */
export function storageDaEmpresa(storage: StorageConector, empresaId: string): StorageConector {
  if (typeof empresaId !== "string" || !UUID.test(empresaId)) {
    throw new ErroCamada("id_invalido", "Empresa da chave inválida");
  }
  const empresa = empresaId.toLowerCase();

  const exigir = (bucket: string, caminho: unknown, pasta = false): void => {
    if (!caminhoSeguroDaEmpresa(caminho, empresa, pasta)) {
      throw new ErroCamada(
        "campo_proibido",
        `Caminho fora da pasta da empresa no bucket "${String(bucket)}"`
      );
    }
  };

  return {
    from(bucket: string) {
      // o objeto do bucket é pedido a cada chamada e só depois da conferência; o método é chamado
      // sobre ele (nunca solto), porque o do supabase-js usa `this`
      const balde = () => storage.from(bucket);
      return {
        async createSignedUploadUrl(caminho: string) {
          exigir(bucket, caminho);
          return balde().createSignedUploadUrl(caminho);
        },
        async createSignedUrl(caminho: string, segundos: number) {
          exigir(bucket, caminho);
          return balde().createSignedUrl(caminho, segundos);
        },
        async list(pasta: string, opcoes: { search: string; limit: number }) {
          exigir(bucket, pasta, true);
          return balde().list(pasta, opcoes);
        },
        async remove(caminhos: string[]) {
          if (!Array.isArray(caminhos)) {
            throw new ErroCamada(
              "campo_proibido",
              `Lista de caminhos inválida no bucket "${String(bucket)}"`
            );
          }
          // um item fora da pasta recusa a lista inteira: nenhum é removido
          const lista = [...caminhos];
          for (const caminho of lista) exigir(bucket, caminho);
          return balde().remove(lista);
        },
        async download(caminho: string) {
          exigir(bucket, caminho);
          return balde().download(caminho);
        },
        async upload(
          caminho: string,
          corpo: Blob | Uint8Array,
          opcoes: { contentType: string; upsert: boolean }
        ) {
          exigir(bucket, caminho);
          return balde().upload(caminho, corpo, opcoes);
        },
      };
    },
  };
}
