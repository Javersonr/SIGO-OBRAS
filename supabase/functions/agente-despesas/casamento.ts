/**
 * casamento — fornecedor, projeto, duplicidade e a decisão de D6(b) (§7.5, §7.9, §7.10).
 * Puro: os cadastros, o histórico e o resultado da RPC de candidatas chegam por parâmetro.
 */
import { soDigitos } from "../_shared/documentos/formatos.ts";
import { extrairChavesPix, semAcento } from "../_shared/financeiro/pix-boleto.ts";
import { lerObservacoes } from "../_shared/financeiro/dados-pagamento.ts";
import type { DocumentoFiscal } from "../ia-processar/financeiro-documento.ts";

// ------------------------------------------------------------------ datas e dinheiro

/** Brasília é UTC-3 o ano todo (sem horário de verão desde 2019). */
export function dataBrasilia(d: Date | string): string {
  const t = typeof d === "string" ? new Date(d) : d;
  return new Date(t.getTime() - 3 * 3600000).toISOString().slice(0, 10);
}

export function dataHoraBrasilia(d: Date | string): { data: string; hora: string } {
  const t = typeof d === "string" ? new Date(d) : d;
  const iso = new Date(t.getTime() - 3 * 3600000).toISOString();
  return { data: iso.slice(0, 10), hora: iso.slice(11, 16) };
}

export function dataBR(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}

/** 1250 → "1.250,00" */
export function formatarReais(v: number): string {
  const cent = Math.round(v * 100);
  const inteiro = Math.floor(cent / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${inteiro},${String(cent % 100).padStart(2, "0")}`;
}

export function limparCurto(s: unknown, max = 80): string {
  // deno-lint-ignore no-control-regex
  return String(s ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

// ------------------------------------------------------------------ avisos

export interface Aviso {
  codigo: string;
  texto: string;
  no_grupo: boolean;
  detalhe: string | null;
}

export function aviso(
  codigo: string,
  texto: string,
  noGrupo = false,
  detalhe: string | null = null
): Aviso {
  return { codigo, texto, no_grupo: noGrupo, detalhe };
}

// ------------------------------------------------------------------ fornecedor (§7.5.1)

export interface FornecedorCad {
  id: string;
  nome: string;
  cnpj: string | null;
  dados_bancarios: string | null;
}

/** Exatamente um CPF/CNPJ distinto (sem o da empresa) vale; mais de um é ambíguo. */
export function escolherDocumento(
  candidatos: Array<string | null | undefined>,
  cnpjEmpresa: string | null
): { documento: string | null; ambiguo: boolean } {
  const propria = soDigitos(cnpjEmpresa ?? "");
  const set = new Set<string>();
  for (const c of candidatos) {
    const d = soDigitos(c ?? "");
    if ((d.length === 11 || d.length === 14) && d !== propria) set.add(d);
  }
  if (set.size === 1) return { documento: [...set][0], ambiguo: false };
  return { documento: null, ambiguo: set.size > 1 };
}

export interface ResultadoFornecedor {
  fornecedor: FornecedorCad | null;
  /** casado pelo CPF/CNPJ (e não só pela chave): base do aviso de chave diferente */
  porDocumento: boolean;
  avisos: string[];
}

/** `chavesNormalizadas` = formas normalizadas das chaves do pedido (normalizarChavePix). */
export function casarFornecedor(
  documento: string | null,
  chavesNormalizadas: string[],
  fornecedores: FornecedorCad[]
): ResultadoFornecedor {
  if (documento) {
    const achados = fornecedores.filter((f) => soDigitos(f.cnpj ?? "") === documento);
    if (achados.length === 1) return { fornecedor: achados[0], porDocumento: true, avisos: [] };
    if (achados.length > 1)
      return { fornecedor: null, porDocumento: false, avisos: ["fornecedor_cadastro_ambiguo"] };
  }
  if (chavesNormalizadas.length > 0) {
    const achados = fornecedores.filter((f) => {
      const dele = new Set(extrairChavesPix(f.dados_bancarios ?? "").map((c) => c.normalizada));
      return chavesNormalizadas.some((c) => dele.has(c));
    });
    if (achados.length === 1) return { fornecedor: achados[0], porDocumento: false, avisos: [] };
    if (achados.length > 1)
      return { fornecedor: null, porDocumento: false, avisos: ["fornecedor_cadastro_ambiguo"] };
  }
  return { fornecedor: null, porDocumento: false, avisos: [] };
}

/** Fornecedor casado pelo documento, com chave cadastrada, e nenhuma chave do pedido entre as cadastradas. */
export function chaveDiferenteDoCadastro(
  fornecedor: FornecedorCad | null,
  porDocumento: boolean,
  chavesNormalizadas: string[]
): boolean {
  if (!fornecedor || !porDocumento || chavesNormalizadas.length === 0) return false;
  const cadastradas = new Set(
    extrairChavesPix(fornecedor.dados_bancarios ?? "").map((c) => c.normalizada)
  );
  if (cadastradas.size === 0) return false;
  return !chavesNormalizadas.some((c) => cadastradas.has(c));
}

// ------------------------------------------------------------------ projeto (§7.5.2)

export interface ProjetoCad {
  id: string;
  nome: string;
  titulo?: string | null;
  numero_contrato?: string | null;
}

export function normalizarParaProjeto(s: unknown): string {
  return semAcento(String(s ?? ""))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const comoPalavras = (fonte: string, trecho: string) => ` ${fonte} `.includes(` ${trecho} `);

/** palavras que não identificam um projeto ("PM", "Prefeitura de", "Projeto", a UF...) */
const GENERICAS = new Set(
  (
    "pm prefeitura municipal municipio camara governo estado secretaria obra obras projeto projetos contrato " +
    "de do da dos das e a o em no na ltda me eireli sa " +
    "ac al ap am ba ce df es go ma mt ms mg pa pb pr pe pi rj rn rs ro rr sc sp se to"
  ).split(" ")
);

/** o núcleo de um nome: as palavras que o identificam ("PM Vereda Exemplar - TO" → vereda, exemplar) */
function nucleoDoNome(s: unknown): string[] {
  return normalizarParaProjeto(s)
    .split(" ")
    .filter((w) => w.length >= 3 && !GENERICAS.has(w) && !/^\d+$/.test(w));
}

/** a palavra aparece entre as outras (as longas casam pelo começo: "administrativo" e "administração") */
/** palavra igual; as bem longas casam pelo começo ("administração" e "administrativo"), nunca um nome de pessoa
 * com uma cidade ("Joaquim" e "Joaquimburgo") */
const mesmaPalavra = (a: string, b: string) =>
  a === b || (a.length >= 10 && b.length >= 10 && a.slice(0, 10) === b.slice(0, 10));

/** o núcleo aparece no texto com as palavras JUNTAS e na ordem; o de uma palavra só, depois de uma pista de obra */
function nucleoNoTexto(nucleo: string[], texto: string): boolean {
  const palavras = texto.split(" ");
  for (let i = 0; i + nucleo.length <= palavras.length; i++) {
    if (!nucleo.every((w, k) => mesmaPalavra(w, palavras[i + k]))) continue;
    if (nucleo.length > 1) return true;
    // núcleo de uma palavra ("Exemplino", "Exemplópolis") pode ser nome de pessoa: só com "obra", "projeto", "pm",
    // "prefeitura", "municipio", "cidade", "contrato" ou "em" logo antes (pulando "de", "do", "da")
    let j = i - 1;
    while (j >= 0 && ["de", "do", "da"].includes(palavras[j])) j--;
    if (j >= 0 && PISTAS_DE_OBRA.has(palavras[j])) return true;
  }
  return false;
}
const PISTAS_DE_OBRA = new Set([
  "obra",
  "obras",
  "projeto",
  "pm",
  "prefeitura",
  "municipio",
  "cidade",
  "contrato",
  "em",
]);

export function casarProjeto(
  projetos: ProjetoCad[],
  textoDoLote: string | null,
  projetosCitados: Array<string | null | undefined>
): { projeto: ProjetoCad | null; ambiguos: string[] } {
  const fontes = [textoDoLote, ...projetosCitados]
    .map(normalizarParaProjeto)
    .filter((s) => s.length > 0);
  const citados = projetosCitados.map(normalizarParaProjeto).filter((s) => s.length >= 4);
  const exatos: ProjetoCad[] = [];
  const peloNucleo: ProjetoCad[] = [];
  for (const p of projetos) {
    const textos = [p.nome, p.titulo, p.numero_contrato]
      .map(normalizarParaProjeto)
      .filter((s) => s.length >= 4);
    const aparece = textos.some((t) => fontes.some((f) => comoPalavras(f, t)));
    const citadoEmTexto = citados.some((c) => textos.some((t) => comoPalavras(t, c)));
    if (aparece || citadoEmTexto) {
      exatos.push(p);
      continue;
    }
    // pelo núcleo do nome ("Refletora Vereda Exemplar" → "PM Vereda Exemplar - TO"), ou o projeto que a IA citou
    // dentro do nome ("Projeto Exemplópolis" → "Prefeitura de Exemplópolis"; a IA citar já é a pista)
    const nucleos = [p.nome, p.titulo].map(nucleoDoNome).filter((n) => n.join("").length >= 4);
    const noTexto = nucleos.some((n) => nucleoNoTexto(n, normalizarParaProjeto(textoDoLote)));
    const palavrasDoProjeto = textos.join(" ").split(" ");
    const citado = projetosCitados
      .map(nucleoDoNome)
      .filter((n) => n.join("").length >= 4)
      .some((n) => n.every((w) => palavrasDoProjeto.some((q) => mesmaPalavra(w, q))));
    if (noTexto || citado) peloNucleo.push(p);
  }
  // o nome exato (ou o número do contrato) manda; o núcleo só quando nada casa exato
  const casam = exatos.length ? exatos : peloNucleo;
  if (casam.length === 1) return { projeto: casam[0], ambiguos: [] };
  return { projeto: null, ambiguos: casam.length > 1 ? casam.map((p) => p.nome) : [] };
}

// ------------------------------------------------------------------ duplicidade (§7.10)

export interface LancamentoHistorico {
  transacao_id: string;
  lote_id: string;
  criado_em: string;
  valor: number;
  descricao: string;
  arquivos_sha256: string[];
  linha_digitavel: string | null;
  copia_e_cola_sha256: string | null;
  /** chaves normalizadas */
  chaves_pix: string[];
  remetente_hash: string | null;
  /** lançado por um lote do mesmo grupo (a descrição pode ir no texto do grupo) */
  mesmo_grupo: boolean;
  /** a data da despesa (no fundo fixo, a do gasto); ausente em históricos antigos */
  data?: string | null;
  /** número do documento, chave da NF-e e CPF/CNPJ do favorecido lançados: diferentes = outro gasto */
  numero_documento?: string | null;
  chave_nfe?: string | null;
  documento_favorecido?: string | null;
}

export interface DespesaHistorico {
  transacao_id: string;
  valor: number;
  data: string;
  descricao: string;
  chave_nfe: string | null;
  observacoes: string | null;
  fornecedor_dados_bancarios: string | null;
  mesmo_grupo: boolean;
}

export interface DespesaParaDuplicidade {
  valor: number;
  arquivos_sha256: string[];
  linha_digitavel: string | null;
  copia_e_cola_sha256: string | null;
  chave_nfe: string | null;
  chaves_pix: string[];
}

const DIA = 86400000;

export function avaliarDuplicidade(
  d: DespesaParaDuplicidade,
  historico: { lancamentos: LancamentoHistorico[]; despesas: DespesaHistorico[] },
  ctx: { agora: Date; loteId: string; remetenteHash: string | null }
): Aviso[] {
  const out: Aviso[] = [];
  const lanc = historico.lancamentos.filter((l) => l.lote_id !== ctx.loteId);
  const desc = (
    descricao: string,
    mesmoGrupo: boolean
  ): { sufixo: string; detalhe: string | null } =>
    mesmoGrupo && descricao
      ? { sufixo: ` (${limparCurto(descricao)})`, detalhe: null }
      : { sufixo: "", detalhe: descricao ? limparCurto(descricao) : null };
  const idade = (iso: string) => ctx.agora.getTime() - new Date(iso).getTime();

  // 1) mesmo documento
  const porDocumento =
    lanc.find((l) => {
      if (idade(l.criado_em) > 180 * DIA) return false;
      if (d.arquivos_sha256.some((h) => l.arquivos_sha256.includes(h))) return true;
      if (d.linha_digitavel && l.linha_digitavel === d.linha_digitavel) return true;
      if (d.copia_e_cola_sha256 && l.copia_e_cola_sha256 === d.copia_e_cola_sha256) return true;
      return false;
    }) ?? null;
  const porNfe = d.chave_nfe
    ? historico.despesas.find((x) => x.chave_nfe === d.chave_nfe)
    : undefined;
  if (porDocumento || porNfe) {
    const outro = porDocumento
      ? {
          valor: porDocumento.valor,
          data: dataBrasilia(porDocumento.criado_em),
          descricao: porDocumento.descricao,
          mg: porDocumento.mesmo_grupo,
        }
      : {
          valor: porNfe!.valor,
          data: porNfe!.data,
          descricao: porNfe!.descricao,
          mg: porNfe!.mesmo_grupo,
        };
    const x = desc(outro.descricao, outro.mg);
    out.push(
      aviso(
        "possivel_duplicada_documento",
        `Possível duplicada: o mesmo documento já está na despesa de R$ ${formatarReais(outro.valor)}, lançada em ${dataBR(outro.data)}${x.sufixo}.`,
        true,
        x.detalhe
      )
    );
  }

  // 2) mesmo valor e mesma chave em poucos dias
  if (d.valor > 0 && d.chaves_pix.length > 0) {
    const cent = Math.round(d.valor * 100);
    const l = lanc.find(
      (x) =>
        idade(x.criado_em) <= 7 * DIA &&
        Math.round(x.valor * 100) === cent &&
        x.chaves_pix.some((c) => d.chaves_pix.includes(c))
    );
    let outro: { valor: number; data: string; descricao: string; mg: boolean } | null = l
      ? {
          valor: l.valor,
          data: dataBrasilia(l.criado_em),
          descricao: l.descricao,
          mg: l.mesmo_grupo,
        }
      : null;
    if (!outro) {
      const hoje = dataBrasilia(ctx.agora);
      const x = historico.despesas.find((e) => {
        if (Math.round(e.valor * 100) !== cent) return false;
        const dias = Math.abs(Date.parse(hoje) - Date.parse(e.data)) / DIA;
        if (dias > 7) return false;
        const dele = new Set<string>();
        for (const c of lerObservacoes(e.observacoes ?? "").pagamento?.chaves ?? []) {
          for (const k of extrairChavesPix(c.chave)) dele.add(k.normalizada);
          dele.add(c.chave.toLowerCase());
        }
        for (const k of extrairChavesPix(e.fornecedor_dados_bancarios ?? ""))
          dele.add(k.normalizada);
        return d.chaves_pix.some((c) => dele.has(c));
      });
      if (x) outro = { valor: x.valor, data: x.data, descricao: x.descricao, mg: x.mesmo_grupo };
    }
    if (outro) {
      const x = desc(outro.descricao, outro.mg);
      out.push(
        aviso(
          "possivel_duplicada_valor_chave",
          `Possível duplicada: já há despesa de R$ ${formatarReais(outro.valor)} para a mesma chave PIX, lançada em ${dataBR(outro.data)}${x.sufixo}.`,
          true,
          x.detalhe
        )
      );
    }
  }

  // 3) mesma pessoa e mesmo valor em 48 h
  if (d.valor > 0 && ctx.remetenteHash) {
    const cent = Math.round(d.valor * 100);
    const l = lanc.find(
      (x) =>
        x.remetente_hash === ctx.remetenteHash &&
        idade(x.criado_em) <= 2 * DIA &&
        Math.round(x.valor * 100) === cent
    );
    if (l) {
      out.push(
        aviso(
          "possivel_duplicada_mesmo_remetente",
          `Possível duplicada: a mesma pessoa pediu R$ ${formatarReais(l.valor)} há pouco (${dataBR(dataBrasilia(l.criado_em))}). Confira se é o mesmo pagamento.`,
          true,
          l.descricao ? limparCurto(l.descricao) : null
        )
      );
    }
  }
  return out;
}

// ------------------------------------------------------------------ D6(b): nota ou recibo (§7.9)

export type TipoDocumentoAgente = "nota_fiscal" | "recibo";

/** nfe, nfce, nfse, cupom ou chave de NF-e válida → nota fiscal; o resto → recibo. */
export function tipoDoDocumento(doc: Pick<DocumentoFiscal, "tipo" | "chave">): TipoDocumentoAgente {
  return ["nfe", "nfce", "nfse", "cupom"].includes(doc.tipo) || !!doc.chave
    ? "nota_fiscal"
    : "recibo";
}

export interface CandidataNota {
  transacao_id: string;
  descricao: string;
  fornecedor_nome: string | null;
  projeto_nome: string | null;
  valor: number;
  status: string | null;
  data: string;
  data_vencimento: string | null;
  mesmo_documento: boolean | null;
  mesmo_valor: boolean | null;
  tem_nota: boolean;
  /** a despesa tem CPF/CNPJ conhecido (do fornecedor ou do favorecido lançado); 0188. Ausente = não se sabe. */
  tem_documento?: boolean | null;
}

export interface RespostaCandidatas {
  exatas_total: number;
  candidatas: CandidataNota[];
}

export type DecisaoNota =
  | { acao: "anexar"; transacao_id: string }
  | { acao: "aguardando"; candidatas: CandidataNota[] }
  | { acao: "criar_despesa" };

export const ehExata = (c: CandidataNota) => !!c.mesmo_documento && !!c.mesmo_valor && !c.tem_nota;

const SUFIXOS_EMPRESA = new Set([
  "ltda",
  "me",
  "epp",
  "eireli",
  "sa",
  "s",
  "a",
  "e",
  "de",
  "da",
  "do",
  "dos",
  "das",
  "comercio",
  "industria",
  "servicos",
]);

// palavras de ramo: sozinhas não identificam a empresa ("Posto" não é o "Auto Posto Primavera")
const RAMO = new Set([
  "posto",
  "auto",
  "supermercado",
  "mercado",
  "mercearia",
  "loja",
  "lojas",
  "comercial",
  "distribuidora",
  "materiais",
  "material",
  "construcao",
  "construcoes",
  "casa",
  "farmacia",
  "drogaria",
  "restaurante",
  "lanchonete",
  "padaria",
  "hotel",
  "oficina",
  "borracharia",
  "transportes",
  "transportadora",
  "eletrica",
  "ferragens",
  "madeireira",
  "deposito",
  "atacadista",
  "atacado",
  "empresa",
  "grupo",
]);

/**
 * Dois nomes de empresa são da mesma: as palavras que contam do nome mais curto estão todas no mais longo ("PECAS EXEMPLO"
 * e "PECAS EXEMPLO & ACESSORIOS LTDA"), com pelo menos uma de 4 letras ou mais. Nome curto de UMA palavra só casa quando
 * ela é a primeira do nome longo (a marca: "Exemplar" e "EXEMPLAR SEGUROS GERAIS S.A.") e não é palavra de ramo
 * ("Posto" não é "Auto Posto Primavera"; "Joao" não é "Supermercado Sao Joao").
 */
export function nomesParecidos(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const ws = (s: string | null | undefined) =>
    normalizarParaProjeto(s ?? "")
      .split(" ")
      .filter((w) => w && !SUFIXOS_EMPRESA.has(w));
  const x = ws(a);
  const y = ws(b);
  if (x.length === 0 || y.length === 0) return false;
  const [curto, longo] = x.length <= y.length ? [x, new Set(y)] : [y, new Set(x)];
  if (curto.length === 1 && longo.size > 1) {
    const primeira = (x.length <= y.length ? y : x)[0];
    if (curto[0] !== primeira || RAMO.has(curto[0])) return false;
  }
  return curto.some((w) => w.length >= 4) && curto.every((w) => longo.has(w));
}

/**
 * `candidatas` = resposta da RPC; sem emitente ou sem valor lido, passe `{exatas_total: 0, candidatas: []}`.
 * `emitenteNome`: o nome lido na nota. Nota fiscal sem despesa exata, mas com despesa de MESMO valor, sem nota, SEM
 * CPF/CNPJ conhecido (lançada antes só com o nome) e com o nome do fornecedor parecido com o da nota: é a mesma compra
 * (09/12, a NF da peça virou uma segunda despesa). Uma só → anexa; duas ou mais → aguarda a escolha de uma pessoa.
 * Despesa de fornecedor com outro CPF/CNPJ conhecido nunca é "a mesma compra".
 */
export function decidirNotaSozinha(
  tipo: TipoDocumentoAgente,
  r: RespostaCandidatas,
  emitenteNome: string | null = null
): DecisaoNota {
  if (r.exatas_total === 1) {
    const exata = r.candidatas.find(ehExata);
    if (exata) return { acao: "anexar", transacao_id: exata.transacao_id };
    return { acao: "aguardando", candidatas: r.candidatas };
  }
  if (r.exatas_total >= 2) return { acao: "aguardando", candidatas: r.candidatas.filter(ehExata) };
  if (tipo === "nota_fiscal") {
    const mesmaCompra = r.candidatas.filter(
      (c) =>
        !!c.mesmo_valor &&
        !c.mesmo_documento &&
        !c.tem_nota &&
        c.tem_documento === false &&
        nomesParecidos(c.fornecedor_nome, emitenteNome)
    );
    if (mesmaCompra.length === 1)
      return { acao: "anexar", transacao_id: mesmaCompra[0].transacao_id };
    if (mesmaCompra.length > 1) return { acao: "aguardando", candidatas: mesmaCompra };
    return { acao: "criar_despesa" };
  }
  return { acao: "aguardando", candidatas: r.candidatas };
}

/** D6(a): com várias despesas no lote, a que tem o mesmo valor (até R$ 0,10), se for exatamente uma. */
export function escolherDespesaPorValor(
  valores: number[],
  valorNota: number | null
): number | null {
  if (valorNota === null || valorNota <= 0) return null;
  const idx = valores
    .map((v, i) => (Math.abs(v - valorNota) <= 0.1 + 1e-9 ? i : -1))
    .filter((i) => i >= 0);
  return idx.length === 1 ? idx[0] : null;
}
