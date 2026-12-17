/**
 * Banco e Storage falsos, em memória, para os testes da camada e das ações do agente. Só para teste:
 * o nome não termina em .test.ts, então o node --test não o roda como teste.
 *
 * - Imita o encadeamento do supabase-js que a camada usa (select/insert/update, filtros, maybeSingle).
 * - Não existe delete nem upsert: código que os chamar quebra no teste.
 * - Cada execução vira uma linha em `chamadas` (tabela, operação, payload), na ordem.
 * - As chaves únicas do agente devolvem o erro 23505, como o Postgres.
 * - As RPCs do agente são imitadas por `rpcsDoAgente` sobre as próprias tabelas em memória.
 * Dados sempre inventados.
 */

// deno-lint-ignore-file no-explicit-any
export interface Chamada {
  tabela: string;
  op: "select" | "insert" | "update" | "rpc";
  payload: unknown;
}
export interface ChamadaStorage {
  bucket: string;
  metodo: string;
  args: unknown[];
}
type Linha = Record<string, any>;
type Filtro = (l: Linha) => boolean;

const UNICOS: Record<string, string[][]> = {
  agente_despesas_lote: [["empresa_id", "chave"]],
  agente_despesas_item: [["lote_id", "indice"]],
  agente_despesas_documento: [["lote_id", "indice"]],
  agente_despesas_lancamento: [["lote_id", "indice"], ["transacao_id"]],
};

const PADROES: Record<string, Linha> = {
  agente_despesas_lote: {
    situacao: "aberto",
    mensagens_hash: [],
    mensagens_repetidas: 0,
    resultado: null,
    motivo_ignorada: null,
    resposta: null,
    texto_original: null,
    editada_em: null,
    apagada_em: null,
  },
  agente_despesas_item: {
    ia_tentativas: 0,
    leitura: null,
    classe: null,
    motivo: null,
    arquivo_ref: null,
    arquivo_nome: null,
    arquivo_mime: null,
    arquivo_tamanho: null,
    arquivo_sha256: null,
  },
  agente_despesas_documento: {
    situacao: "aguardando",
    transacao_id: null,
    candidatas: [],
    resolvido_em: null,
    resolvido_por: null,
    motivo_descarte: null,
    arquivo_removido_em: null,
  },
};

/**
 * Colunas reais das tabelas do SIGO que o agente toca (migrações 0001 a 0185; confere com
 * `migracao.test.ts`). Coluna fora daqui, em select, filtro, ordem, insert ou update, dá o erro 42703,
 * como o PostgREST; em `inserirLinha` (montagem do cenário e RPCs imitadas) lança erro.
 */
export const ESQUEMAS: Record<string, readonly string[]> = {
  fornecedor: [
    "ativo",
    "avaliacao",
    "categorias",
    "cep",
    "cidade",
    "cnpj",
    "complemento_bairro",
    "contato_nome",
    "contato_principal",
    "created_at",
    "created_by",
    "dados_bancarios",
    "deleted_at",
    "email",
    "empresa_id",
    "endereco",
    "estado",
    "id",
    "inscricao_estadual",
    "inscricao_municipal",
    "nome_fantasia",
    "nome_razao",
    "numero",
    "observacoes",
    "telefone",
    "tipo_pessoa",
    "updated_at",
  ],
  projeto: [
    "arquivado",
    "bairro",
    "cep",
    "cidade",
    "cliente_id",
    "cliente_nome",
    "complemento",
    "created_at",
    "created_by",
    "data_fechamento_prevista",
    "data_vencimento_contrato",
    "deleted_at",
    "descricao",
    "empresa_id",
    "endereco",
    "estado",
    "etiquetas_ids",
    "id",
    "inss_percentual",
    "iss_percentual",
    "licitacao_data",
    "licitacao_horario",
    "licitacao_modalidade",
    "nome",
    "numero",
    "numero_contrato",
    "observacoes",
    "oportunidade_origem_id",
    "origem_id",
    "origem_nome",
    "probabilidade",
    "proximo_aprovador_orcamento_id",
    "responsaveis_emails",
    "responsaveis_ids",
    "responsaveis_nomes",
    "responsavel_email",
    "responsavel_id",
    "responsavel_nome",
    "retencao_percentual",
    "status_aprovacao_orcamento",
    "status_id",
    "status_nome",
    "titulo",
    "updated_at",
    "valor_contrato",
    "valor_estimado",
  ],
  empresa: [
    "ativo",
    "bairro",
    "cep",
    "cidade",
    "cnae_principal",
    "cnpj",
    "complemento",
    "compras_pular_cotacao_valor_max",
    "conector_claude",
    "created_at",
    "created_by",
    "deleted_at",
    "email",
    "endereco",
    "estado",
    "grupo_id",
    "id",
    "inscricao_estadual",
    "inscricao_municipal",
    "is_holding",
    "logo_url",
    "nome",
    "nome_fantasia",
    "numero",
    "observacoes",
    "pcmso_ref",
    "razao_social",
    "regime_tributario",
    "representante_cargo",
    "representante_cpf",
    "representante_nome",
    "responsavel_principal",
    "responsavel_tecnico_conselho",
    "responsavel_tecnico_cpf",
    "responsavel_tecnico_nome",
    "responsavel_tecnico_registro",
    "responsavel_tecnico_titulo",
    "telefone",
    "tema_cores",
    "updated_at",
    "whatsapp_financeiro",
  ],
  transacao_financeira: [
    "anexos",
    "categoria_id",
    "categoria_nome",
    "centro_custo_id",
    "centro_custo_nome",
    "chave_nfe",
    "cliente_id",
    "cliente_nome",
    "conciliado",
    "conta_id",
    "conta_nome",
    "created_at",
    "created_by",
    "data",
    "data_pagamento",
    "data_vencimento",
    "deleted_at",
    "descricao",
    "empresa_id",
    "extrato_id",
    "forma_pagamento",
    "fornecedor_id",
    "fornecedor_nome",
    "gerou_entrada_estoque",
    "id",
    "numero_documento",
    "observacoes",
    "oportunidade_id",
    "oportunidade_nome",
    "parcelado",
    "parcelas",
    "pre_lancamento_aprovado",
    "pre_lancamento_id",
    "projeto_id",
    "projeto_nome",
    "referencia_id",
    "referencia_tipo",
    "status",
    "tipo",
    "tipo_receita",
    "updated_at",
    "valor",
  ],
  transacao_anexo: [
    "created_at",
    "created_by",
    "deleted_at",
    "empresa_id",
    "id",
    "nome",
    "tipo",
    "transacao_id",
    "updated_at",
    "url",
  ],
  // 0188: sem coluna id (a chave é config_id + grupo_hash): ordenar por id falha como no PostgREST
  agente_despesas_fundo_fixo: ["config_id", "empresa_id", "grupo_hash", "conta_id", "created_at"],
  conta_financeira: [
    "id",
    "empresa_id",
    "nome",
    "tipo",
    "ativo",
    "banco",
    "agencia",
    "numero_conta",
    "saldo_inicial",
    "saldo_atual",
    "chave_pix",
    "created_at",
    "updated_at",
    "deleted_at",
  ],
};

function colunaInexistente(nome: string, colunas: Iterable<string>): string | null {
  const e = ESQUEMAS[nome];
  if (!e) return null;
  for (const c of colunas) if (!e.includes(c)) return c;
  return null;
}
const erroColuna = (nome: string, c: string) => ({
  message: `column ${nome}.${c} does not exist`,
  code: "42703",
});
/** colunas de um select do PostgREST ("a,b", "apelido:a"); ignora "*" e recursos embutidos */
const colunasDoSelect = (c: string | null) =>
  !c
    ? []
    : c
        .split(",")
        .map((x) => x.trim())
        .filter((x) => x && x !== "*" && !x.includes("("))
        .map((x) => x.split(":").pop()!.trim());

function projetar(l: Linha, colunas: string | null): Linha {
  if (!colunas || colunas.includes("*")) return { ...l };
  const out: Linha = {};
  for (const c of colunas.split(",").map((x) => x.trim())) if (c in l) out[c] = l[c];
  return out;
}

function comparar(a: any, b: any): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  return a < b ? -1 : 1;
}

export function criarBanco(agora: () => Date = () => new Date()) {
  const tabelas: Record<string, Linha[]> = {};
  const chamadas: Chamada[] = [];
  const chamadasStorage: ChamadaStorage[] = [];
  const objetos = new Map<string, Uint8Array>();
  const rpcs: Record<string, (p: Linha) => { data?: unknown; error?: any }> = {};
  /** devolve um erro para a chamada (ou undefined para seguir) */
  let falhar: (c: Chamada) => { message: string; code?: string } | undefined = () => undefined;
  let falharStorage: (c: ChamadaStorage) => { message: string } | undefined = () => undefined;

  const t = (nome: string) => (tabelas[nome] ??= []);

  function violaUnico(nome: string, linha: Linha, ignorar?: Linha): boolean {
    for (const cols of UNICOS[nome] ?? []) {
      if (
        t(nome).some(
          (x) => x !== ignorar && cols.every((c) => x[c] !== undefined && x[c] === linha[c])
        )
      )
        return true;
    }
    return false;
  }

  function inserirLinha(nome: string, linha: Linha): Linha {
    const iso = agora().toISOString();
    const nova: Linha = {
      id: crypto.randomUUID(),
      created_at: iso,
      updated_at: iso,
      ...(PADROES[nome] ?? {}),
      ...structuredClone(linha),
    };
    const ruim = colunaInexistente(nome, Object.keys(nova));
    if (ruim) throw new Error(`42703: ${erroColuna(nome, ruim).message}`);
    t(nome).push(nova);
    return nova;
  }

  function consulta(nome: string) {
    const filtros: Filtro[] = [];
    let op: Chamada["op"] = "select";
    let payload: any = null;
    let colunas: string | null = null;
    let ordem: Array<[string, boolean]> = [];
    let de = 0;
    let ate = Infinity;
    let terminal: "lista" | "um" = "lista";
    const usadas: string[] = [];
    const q: any = {
      select(c?: string) {
        colunas = c ?? "*";
        return q;
      },
      insert(l: unknown) {
        op = "insert";
        payload = l;
        return q;
      },
      update(p: unknown) {
        op = "update";
        payload = p;
        return q;
      },
      eq: (c: string, v: any) => (filtros.push((l) => l[c] === v), q),
      neq: (c: string, v: any) => (filtros.push((l) => l[c] !== v), q),
      is: (c: string, v: any) => (filtros.push((l) => (l[c] ?? null) === v), q),
      in: (c: string, vs: any[]) => (filtros.push((l) => vs.includes(l[c])), q),
      gt: (c: string, v: any) => (filtros.push((l) => comparar(l[c], v) > 0), q),
      gte: (c: string, v: any) => (filtros.push((l) => comparar(l[c], v) >= 0), q),
      lt: (c: string, v: any) => (filtros.push((l) => l[c] != null && comparar(l[c], v) < 0), q),
      lte: (c: string, v: any) => (filtros.push((l) => l[c] != null && comparar(l[c], v) <= 0), q),
      like: (c: string, p: string) => {
        const re = new RegExp(
          "^" + p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$"
        );
        filtros.push((l) => typeof l[c] === "string" && re.test(l[c]));
        return q;
      },
      not: (c: string, o: string, v: any) => {
        if (o === "is") filtros.push((l) => (l[c] ?? null) !== v);
        else filtros.push((l) => l[c] !== v);
        return q;
      },
      contains: (c: string, vs: any[]) => (
        filtros.push((l) => Array.isArray(l[c]) && vs.every((v) => l[c].includes(v))),
        q
      ),
      overlaps: (c: string, vs: any[]) => (
        filtros.push((l) => Array.isArray(l[c]) && vs.some((v) => l[c].includes(v))),
        q
      ),
      order: (c: string, o: { ascending?: boolean } = {}) => (
        ordem.push([c, o.ascending !== false]),
        q
      ),
      range: (a: number, b: number) => ((de = a), (ate = b), q),
      limit: (n: number) => ((ate = de + n - 1), q),
      maybeSingle: () => ((terminal = "um"), q),
      single: () => ((terminal = "um"), q),
      then(ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) {
        const c: Chamada = { tabela: nome, op, payload: structuredClone(payload) };
        chamadas.push(c);
        const erro = falhar(c);
        const responder = (data: unknown, error: unknown = null) =>
          Promise.resolve({ data, error }).then(ok, ko);
        if (erro) return responder(null, erro);
        const escritas = op === "select" ? [] : Array.isArray(payload) ? payload : [payload];
        const ruim = colunaInexistente(nome, [
          ...colunasDoSelect(colunas),
          ...usadas,
          ...escritas.flatMap((l: Linha) => Object.keys(l ?? {})),
        ]);
        if (ruim) return responder(null, erroColuna(nome, ruim));
        let linhas: Linha[];
        if (op === "insert") {
          const lista = Array.isArray(payload) ? payload : [payload];
          for (const l of lista) {
            if (violaUnico(nome, l))
              return responder(null, {
                message: "duplicate key value violates unique constraint",
                code: "23505",
              });
          }
          linhas = lista.map((l: Linha) => inserirLinha(nome, l));
        } else {
          linhas = t(nome).filter((l) => filtros.every((f) => f(l)));
          if (op === "update") {
            for (const l of linhas) Object.assign(l, structuredClone(payload));
            for (const l of linhas) l.updated_at = agora().toISOString();
          }
          for (const [col, asc] of [...ordem].reverse()) {
            linhas = [...linhas].sort((a, b) => comparar(a[col], b[col]) * (asc ? 1 : -1));
          }
          linhas = linhas.slice(de, ate === Infinity ? undefined : ate + 1);
        }
        const saida = linhas.map((l) => projetar(structuredClone(l), colunas));
        return responder(terminal === "um" ? (saida[0] ?? null) : saida);
      },
    };
    for (const m of [
      "eq",
      "neq",
      "is",
      "in",
      "gt",
      "gte",
      "lt",
      "lte",
      "like",
      "not",
      "contains",
      "overlaps",
      "order",
    ]) {
      const original = q[m];
      q[m] = (c: string, ...resto: any[]) => (usadas.push(c), original(c, ...resto));
    }
    return q;
  }

  const storage = {
    from(bucket: string) {
      const reg = (metodo: string, args: unknown[]) => {
        const c = { bucket, metodo, args };
        chamadasStorage.push(c);
        return falharStorage(c);
      };
      return {
        async createSignedUploadUrl(caminho: string) {
          const e = reg("createSignedUploadUrl", [caminho]);
          if (e) return { data: null, error: e };
          return {
            data: {
              signedUrl: `https://armazenamento.exemplo/envio/${bucket}/${caminho}?token=t`,
              token: "t",
              path: caminho,
            },
            error: null,
          };
        },
        async createSignedUrl(caminho: string, segundos: number) {
          const e = reg("createSignedUrl", [caminho, segundos]);
          if (e) return { data: null, error: e };
          return {
            data: { signedUrl: `https://armazenamento.exemplo/ler/${bucket}/${caminho}` },
            error: null,
          };
        },
        async download(caminho: string) {
          const e = reg("download", [caminho]);
          if (e) return { data: null, error: e };
          const b = objetos.get(`${bucket}/${caminho}`);
          if (!b) return { data: null, error: { message: "Object not found", statusCode: "404" } };
          return { data: new Blob([b as unknown as ArrayBuffer]), error: null };
        },
        async remove(caminhos: string[]) {
          const e = reg("remove", [caminhos]);
          if (e) return { data: null, error: e };
          for (const c of caminhos) objetos.delete(`${bucket}/${c}`);
          return { data: caminhos.map((name) => ({ name })), error: null };
        },
        async list() {
          return { data: [], error: null };
        },
        async upload(caminho: string, corpo: Uint8Array) {
          objetos.set(`${bucket}/${caminho}`, corpo);
          return { data: { path: caminho }, error: null };
        },
      };
    },
  };

  const admin = {
    from: (nome: string) => consulta(nome),
    async rpc(nome: string, params: Linha) {
      const c: Chamada = { tabela: nome, op: "rpc", payload: structuredClone(params) };
      chamadas.push(c);
      const erro = falhar(c);
      if (erro) return { data: null, error: erro };
      const h = rpcs[nome];
      if (!h) return { data: null, error: null };
      const r = h(params);
      return { data: r.data ?? null, error: r.error ?? null };
    },
    storage,
  };

  return {
    admin,
    tabelas,
    tabela: t,
    chamadas,
    chamadasStorage,
    objetos,
    rpcs,
    inserirLinha,
    aoFalhar(f: typeof falhar) {
      falhar = f;
    },
    aoFalharStorage(f: typeof falharStorage) {
      falharStorage = f;
    },
  };
}

export type BancoFalso = ReturnType<typeof criarBanco>;

/**
 * As seis RPCs do agente (e o limitador), imitadas sobre as tabelas em memória, com as recusas que a
 * migração 0185 faz e que os testes precisam (modo, idempotência, documento já resolvido).
 */
export function rpcsDoAgente(
  b: BancoFalso,
  opcoes: { candidatas?: (p: Linha) => { exatas_total: number; candidatas: unknown[] } } = {}
) {
  const erro = (codigo: string) => ({
    error: { message: `agente_despesas:${codigo}`, code: "P0001" },
  });
  b.rpcs.auth_rate_limit_consumir = () => ({ data: true });
  /** "lote:indice" → fornecedor que aquela chamada cadastrou (a 0186 guarda isso no audit_log) */
  const cadastradosPor = new Map<string, string>();
  b.rpcs.agente_despesas_lancar = (p) => {
    const lote = b.tabela("agente_despesas_lote").find((l) => l.id === p.p_lote_id);
    if (!lote || lote.empresa_id !== p.p_empresa_id) return erro("lote_nao_encontrado");
    if (lote.modo !== "real") return erro("modo");
    if (!Number.isInteger(p.p_indice) || p.p_indice < 0 || p.p_indice > 4)
      return erro("campo:p_indice");
    for (const a of p.p_anexos ?? []) {
      const extra = Object.keys(a).find((k) => !["ref", "nome", "tipo"].includes(k));
      if (extra) return erro(`campo:${extra}`);
    }
    const chaveLanc = `${p.p_lote_id}:${p.p_indice}`;
    const ja = b
      .tabela("agente_despesas_lancamento")
      .find((l) => l.lote_id === p.p_lote_id && l.indice === p.p_indice);
    if (ja) {
      const txJa = b.tabela("transacao_financeira").find((x) => x.id === ja.transacao_id);
      return {
        data: {
          transacao_id: ja.transacao_id,
          criada: false,
          chave_nfe_descartada: false,
          fornecedor_id: txJa?.fornecedor_id ?? null,
          fornecedor_nome: txJa?.fornecedor_nome ?? null,
          fornecedor_criado:
            !!txJa?.fornecedor_id && cadastradosPor.get(chaveLanc) === txJa.fornecedor_id,
        },
      };
    }
    // 0186: o favorecido fora do cadastro — acha pelo CPF/CNPJ (com ou sem máscara) entre os vivos, senão cadastra
    const { fornecedor_novo: novo, ...despesa } = p.p_despesa as Linha;
    let fornecedorId = (despesa.fornecedor_id as string | null) ?? null;
    let fornecedorNome = (despesa.fornecedor_nome as string | null) ?? null;
    let criado = false;
    if (novo && !fornecedorId) {
      const doc = String(novo.documento);
      const achados = b
        .tabela("fornecedor")
        .filter(
          (f) =>
            f.empresa_id === p.p_empresa_id &&
            !f.deleted_at &&
            String(f.cnpj ?? "").replace(/\D/g, "") === doc
        );
      if (achados.length === 1) {
        fornecedorId = achados[0].id as string;
        fornecedorNome = (achados[0].nome_razao as string) || fornecedorNome;
      } else if (achados.length === 0) {
        const f = b.inserirLinha("fornecedor", {
          empresa_id: p.p_empresa_id,
          nome_razao: novo.nome,
          tipo_pessoa: doc.length === 11 ? "PF" : "PJ",
          cnpj: doc,
          endereco: novo.endereco ?? null,
          dados_bancarios: novo.dados_bancarios ?? null,
          observacoes: novo.observacoes,
          ativo: true,
          deleted_at: null,
        });
        fornecedorId = f.id as string;
        fornecedorNome = f.nome_razao as string;
        criado = true;
        cadastradosPor.set(chaveLanc, fornecedorId);
      }
    }
    let chave = despesa.chave_nfe ?? null;
    let descartada = false;
    if (chave && b.tabela("transacao_financeira").some((x) => x.chave_nfe === chave)) {
      chave = null;
      descartada = true;
    }
    const tx = b.inserirLinha("transacao_financeira", {
      empresa_id: p.p_empresa_id,
      tipo: "despesa",
      status: "em_aberto",
      conta_id: null,
      deleted_at: null,
      ...despesa,
      fornecedor_id: fornecedorId,
      fornecedor_nome: fornecedorNome,
      chave_nfe: chave,
    });
    for (const a of p.p_anexos ?? [])
      b.inserirLinha("transacao_anexo", {
        empresa_id: p.p_empresa_id,
        transacao_id: tx.id,
        nome: a.nome,
        url: a.ref,
        tipo: "documento",
        deleted_at: null,
      });
    b.inserirLinha("agente_despesas_lancamento", {
      empresa_id: p.p_empresa_id,
      lote_id: p.p_lote_id,
      indice: p.p_indice,
      transacao_id: tx.id,
      ...p.p_marcas,
      // ligado a um fornecedor, o "faltando fornecedor" sai (como a 0186 faz)
      ...(fornecedorId
        ? {
            faltando: ((p.p_marcas?.faltando ?? []) as string[]).filter((f) => f !== "fornecedor"),
          }
        : {}),
    });
    return {
      data: {
        transacao_id: tx.id,
        criada: true,
        chave_nfe_descartada: descartada,
        fornecedor_id: fornecedorId,
        fornecedor_nome: fornecedorNome,
        fornecedor_criado: criado,
      },
    };
  };
  // 0188: o lote é de um grupo de fundo fixo ainda ligado ao canal, com a conta viva → lança e marca paga
  b.rpcs.agente_despesas_lancar_paga = (p) => {
    const lote = b.tabela("agente_despesas_lote").find((l) => l.id === p.p_lote_id);
    if (!lote || lote.empresa_id !== p.p_empresa_id) return erro("lote_nao_encontrado");
    const vinculo = b
      .tabela("agente_despesas_fundo_fixo")
      .find((v) => v.config_id === lote.config_id && v.grupo_hash === lote.grupo_hash);
    const conta = vinculo
      ? b
          .tabela("conta_financeira")
          .find((c) => c.id === vinculo.conta_id && !c.deleted_at && c.ativo !== false)
      : null;
    if (!conta) return erro("fundo_fixo");
    const r = b.rpcs.agente_despesas_lancar(p);
    if (r.error) return r;
    const lancada = r.data as Linha;
    const tx = b.tabela("transacao_financeira").find((x) => x.id === lancada.transacao_id)!;
    const pg = (p.p_pagamento ?? {}) as Linha;
    if (lancada.criada && tx.status === "em_aberto" && !tx.conta_id) {
      const data = pg.data_pagamento ?? String(lote.primeira_mensagem_em).slice(0, 10);
      Object.assign(tx, {
        status: "pago",
        conta_id: conta.id,
        conta_nome: conta.nome,
        data_pagamento: data,
        data,
        data_vencimento: data,
        forma_pagamento: pg.forma_pagamento ?? tx.forma_pagamento ?? null,
      });
    }
    return {
      data: {
        ...lancada,
        paga:
          tx.status === "pago"
            ? { conta_nome: tx.conta_nome, data_pagamento: tx.data_pagamento }
            : null,
      },
    };
  };
  b.rpcs.agente_despesas_anexar = (p) => {
    const doc = b
      .tabela("agente_despesas_documento")
      .find((d) => d.id === p.p_documento_id && d.empresa_id === p.p_empresa_id);
    if (!doc) return erro("documento_nao_encontrado");
    const lote = b.tabela("agente_despesas_lote").find((l) => l.id === doc.lote_id);
    if (lote?.modo !== "real") return erro("modo");
    if (doc.situacao === "anexado" && doc.transacao_id === p.p_transacao_id)
      return { data: { anexo_id: null, ja_estava: true } };
    if (doc.situacao !== "aguardando") return erro("documento_ja_resolvido");
    const tx = b
      .tabela("transacao_financeira")
      .find((x) => x.id === p.p_transacao_id && x.empresa_id === p.p_empresa_id);
    if (!tx) return erro("despesa_invalida");
    const anexo = b.inserirLinha("transacao_anexo", {
      empresa_id: p.p_empresa_id,
      transacao_id: tx.id,
      nome: doc.arquivo_nome,
      url: doc.arquivo_ref,
      tipo: "nota_fiscal",
      deleted_at: null,
    });
    Object.assign(doc, {
      situacao: "anexado",
      transacao_id: tx.id,
      resolvido_por: p.p_por,
      resolvido_em: new Date().toISOString(),
    });
    return { data: { anexo_id: anexo.id, ja_estava: false } };
  };
  b.rpcs.agente_despesas_candidatas_nota = (p) => ({
    data: opcoes.candidatas?.(p) ?? { exatas_total: 0, candidatas: [] },
  });
  b.rpcs.agente_despesas_descartar = () => ({ data: { ja_estava: false } });
  b.rpcs.agente_despesas_buscar = () => ({ data: [] });
  b.rpcs.agente_despesas_pendencias = () => ({ data: {} });
  // 0192 (§7.16): o arquivo que o lote guardou fecha a cópia aguardando, com os mesmos bytes, de um lote real MAIS
  // ANTIGO do mesmo canal e grupo; só valem os sha dos itens do próprio lote. Idempotente
  b.rpcs.agente_despesas_resolver_reenviados = (p) => {
    const nada = { data: { resolvidos: 0, documentos: [] } };
    const shas = p.p_shas as unknown;
    if (shas === null || shas === undefined || (Array.isArray(shas) && shas.length === 0))
      return nada;
    if (
      !Array.isArray(shas) ||
      shas.length > 200 ||
      shas.some((s) => typeof s !== "string" || !/^[0-9a-f]{64}$/.test(s))
    )
      return erro("campo:p_shas");
    const lote = b
      .tabela("agente_despesas_lote")
      .find((l) => l.id === p.p_lote_id && l.empresa_id === p.p_empresa_id);
    if (!lote) return erro("lote_nao_encontrado");
    if (lote.modo !== "real") return nada;
    const doLote = new Set(
      b
        .tabela("agente_despesas_item")
        .filter((i) => i.lote_id === lote.id)
        .map((i) => i.arquivo_sha256)
    );
    const validos = new Set(shas.filter((s) => doLote.has(s)));
    const quando = (l: Linha) => Date.parse(l.primeira_mensagem_em);
    const maisAntigo = (l: Linha) =>
      quando(l) < quando(lote) || (quando(l) === quando(lote) && l.id < lote.id);
    const docs = b
      .tabela("agente_despesas_documento")
      .filter((d) => {
        const l = b.tabela("agente_despesas_lote").find((x) => x.id === d.lote_id);
        return (
          !!l &&
          d.empresa_id === lote.empresa_id &&
          d.situacao === "aguardando" &&
          validos.has(d.arquivo_sha256) &&
          d.lote_id !== lote.id &&
          l.modo === "real" &&
          l.situacao === "concluido" &&
          l.config_id === lote.config_id &&
          l.grupo_hash === lote.grupo_hash &&
          maisAntigo(l)
        );
      })
      .sort((x, y) => (x.id < y.id ? -1 : 1));
    for (const d of docs)
      Object.assign(d, {
        situacao: "descartado",
        motivo_descarte: "O mesmo arquivo foi reenviado no grupo: ficou o envio mais novo.",
        resolvido_em: new Date().toISOString(),
        resolvido_por: "agente",
      });
    return { data: { resolvidos: docs.length, documentos: docs.map((d) => d.id) } };
  };
}
