/**
 * montagem — itens lidos → despesas, anexos, documentos, avisos, descrição e observações (§7.3 a §7.10).
 * Puro: devolve o PLANO do lote; quem grava (RPCs) e quem decide D6(b) (RPC de candidatas) é o index/camada.
 * A despesa sai SEMPRE em aberto, sem conta e sem pagamento (a RPC fixa isso); a IA nunca decide status.
 */
import { soDigitos, validarCpf } from "../_shared/documentos/formatos.ts";
import {
  extrairChavesPix,
  lerLinhaDigitavel,
  lerPixCopiaECola,
  normalizarChavePix,
  semAcento,
  validarCnpj,
  type TipoChave,
} from "../_shared/financeiro/pix-boleto.ts";
import {
  ancorarDataDaIA,
  dataDaIAEhFracaoOuContagem,
  extrairDocumentos,
  extrairValoresDinheiro,
  valorUnicoSemIA,
  lerPedidoTexto,
  type ParcelasLidas,
  type PedidoLido,
} from "../_shared/financeiro/pedido-texto.ts";
import { montarObservacoes, type DadosPagamento } from "../_shared/financeiro/dados-pagamento.ts";
import type { DocumentoFiscal } from "../ia-processar/financeiro-documento.ts";
import type { LeituraFinal, LeituraItem } from "./leitura.ts";
import { conferirValorPedido, dinheiroEscrito, type ValorPedido } from "./valor-pedido.ts";
import {
  aviso,
  avaliarDuplicidade,
  casarFornecedor,
  casarProjeto,
  chaveDiferenteDoCadastro,
  dataBR,
  dataBrasilia,
  dataHoraBrasilia,
  escolherDespesaPorValor,
  escolherDocumento,
  formatarReais,
  limparCurto,
  nomesParecidos,
  normalizarParaProjeto,
  tipoDoDocumento,
  type Aviso,
  type DespesaHistorico,
  type FornecedorCad,
  type LancamentoHistorico,
  type ProjetoCad,
  type TipoDocumentoAgente,
} from "./casamento.ts";

// ------------------------------------------------------------------ entrada e saída

export interface ItemMontagem {
  indice: number;
  tipo: "texto" | "arquivo" | "audio" | "outro";
  estado: "pendente" | "aguardando_envio" | "lido" | "nao_lido" | "recusado" | "sem_sinal";
  motivo: string | null;
  leitura: LeituraItem | null;
  arquivo: { nome: string | null; mime: string; sha256: string; ref: string } | null;
}

export interface EntradaMontagem {
  loteId: string;
  itens: ItemMontagem[];
  /** texto do lote: item 0, mensagens juntadas com linha em branco (já cortado em 10.000) */
  textoLote: string | null;
  textoCortado: boolean;
  remetente: { nome: string; hash: string | null };
  primeiraMensagemEm: string;
  mensagensRepetidas: number;
  agora: Date;
  valorAlerta: number | null;
  empresaCnpj: string | null;
  fornecedores: FornecedorCad[];
  projetos: ProjetoCad[];
  historico: { lancamentos: LancamentoHistorico[]; despesas: DespesaHistorico[] };
  /**
   * Grupo de fundo fixo (0188, decisão do dono de 15/12): o gasto já foi pago com o dinheiro do fundo; a despesa sai
   * paga, na conta do fundo (o nome dela vai no fim da descrição, para o filtro do fechamento). null = grupo de pedidos.
   */
  fundoFixo?: { conta_nome: string } | null;
}

export interface MarcasDespesa {
  documento_favorecido: string | null;
  chaves_pix: string[];
  linha_digitavel: string | null;
  copia_e_cola_sha256: string | null;
  arquivos_sha256: string[];
  valor_lido: number | null;
  faltando: string[];
  vencimento_padrao: string | null;
}

export interface DespesaPlano {
  indice: number;
  origem: "pedido" | "nota_fiscal";
  p_despesa: {
    valor: number;
    data: string;
    data_vencimento: string;
    descricao: string;
    projeto_id: string | null;
    projeto_nome: string | null;
    fornecedor_id: string | null;
    fornecedor_nome: string | null;
    forma_pagamento: string | null;
    numero_documento: string | null;
    chave_nfe: string | null;
    observacoes: string;
  };
  /** só `documento` (nota e recibo nunca vão aqui) */
  p_anexos: Array<{ item: number; ref: string; nome: string; tipo: "documento" }>;
  p_marcas: MarcasDespesa;
  /** itens cujo arquivo foi anexado nesta despesa (não podem sair do Storage) */
  itens_anexados: number[];
  /**
   * Favorecido fora do cadastro, com CPF/CNPJ válido e nome: a RPC (0186) procura pelo documento e, se não achar,
   * cadastra e liga à despesa na mesma transação. null = nada a cadastrar. No ensaio a RPC não roda: nada é criado.
   */
  fornecedor_novo: FornecedorNovo | null;
  /** Só no grupo de fundo fixo: a RPC agente_despesas_lancar_paga (0188) lança paga com estes dados. */
  pagamento?: {
    data_pagamento: string | null;
    forma_pagamento: string | null;
    /** o gasto vai com o cupom, nota, recibo ou comprovante: conta como comprovado na varredura (0188) */
    com_prova?: boolean;
  } | null;
  resumo: {
    indice: number;
    origem: "pedido" | "nota_fiscal";
    transacao_id: string | null;
    valor: number;
    a_completar: boolean;
    descricao: string;
    /**
     * cadastrado = a despesa está ligada a um fornecedor do cadastro; criado_agora = o agente acabou de cadastrá-lo
     * (só no modo real, depois da RPC; no ensaio sempre false). Contrato com a ponte, compatível com a versão 1.
     */
    fornecedor: { nome: string | null; cadastrado: boolean; criado_agora: boolean };
    projeto: { nome: string } | null;
    data_vencimento: string;
    vencimento_informado: boolean;
    /**
     * Só na despesa montada como parcelada (2 ou mais parcelas escritas no texto): em reais, em ordem de data.
     * Nos outros casos o campo não vem (contrato com a ponte, compatível com a versão 1).
     */
    parcelas?: Array<{ valor: number; data: string }>;
    forma_pagamento: string | null;
    pagamento: {
      chaves_pix: Array<{ tipo: TipoChave; chave: string }>;
      copia_e_cola: boolean;
      linha_digitavel: boolean;
    };
    anexos: Array<{ nome: string; tipo: string }>;
    faltando: string[];
    avisos: Aviso[];
    /** Só no grupo de fundo fixo: a conta do fundo e a data do pagamento (no real, as que a RPC gravou). */
    paga?: { conta_nome: string; data_pagamento: string } | null;
  };
}

/** O fornecedor que a RPC cadastra quando não acha o documento entre os vivos da empresa (0186). */
export interface FornecedorNovo {
  /** CPF (11) ou CNPJ (14), só dígitos, DV conferido */
  documento: string;
  /** razão social do documento a pagar; senão o nome que a IA leu no texto */
  nome: string;
  /** endereço do emitente do documento a pagar (só do documento) */
  endereco: string | null;
  /** "PIX (<TIPO>): <chave>" quando o pedido tem uma chave PIX */
  dados_bancarios: string | null;
  observacoes: string;
}

/**
 * Tipo do documento gravado (0191): nota e recibo (os únicos que passam pelo D6); boleto (documento a pagar) e
 * comprovante só existem retidos no fundo fixo (§7.15) e nunca vão ao D6(b).
 */
export type TipoDocumentoPlano = TipoDocumentoAgente | "boleto" | "comprovante";

export interface DocumentoPlano {
  /** índice do item de arquivo */
  indice: number;
  tipo: TipoDocumentoPlano;
  arquivo_ref: string;
  arquivo_nome: string;
  arquivo_sha256: string;
  valor: number | null;
  emitente_nome: string | null;
  emitente_documento: string | null;
  data_emissao: string | null;
  chave_nfe: string | null;
  documento: DocumentoFiscal;
  /** despesa do lote em que a nota foi anexada (D6a) ou null */
  despesa_indice: number | null;
  /** sem despesa de pedido no lote: o index decide por D6(b) (§7.9) */
  sozinho: boolean;
  /**
   * Só no grupo de fundo fixo (0191, §7.15): o arquivo (nota, boleto ou comprovante) não entrou num gasto lançado e fica
   * aguardando uma pessoa em Documentos do WhatsApp. Nunca passa pelo D6(b); o boleto e o comprovante vão sem
   * candidatas, a nota com os gastos do lote como candidatas (D6(a), como antes).
   */
  retido_fundo?: boolean;
}

export type Motivo =
  | "conversa"
  | "comprovante"
  | "sem_pedido"
  | "audio"
  | "eco"
  | "formato"
  | "repetida";

export interface PlanoLote {
  despesas: DespesaPlano[];
  documentos: DocumentoPlano[];
  avisos_lote: Aviso[];
  /** itens de arquivo a apagar do Storage (nunca os de `itens_anexados` nem os de documentos) */
  apagar_itens: number[];
  /** itens que ficam com leitura = {final: {classe}} (T19) */
  classes_finais: Array<{ indice: number; classe: string }>;
  /** próximo índice livre para despesas de D15 */
  proximo_indice: number;
  /** resultado sem contar os desfechos de D6(b) */
  base: {
    resultado: "lancada" | "aguardando" | "nao_lido" | "ignorada";
    motivo_ignorada: Motivo | null;
  };
  nao_lido_ia: boolean;
  /** o texto diz que já foi pago (Tc): a despesa que nascer de nota sozinha (D15) leva `texto_diz_pago` (§7.3, item 1) */
  texto_diz_pago: boolean;
}

// ------------------------------------------------------------------ avisos (§7.10)

const NO_GRUPO = new Set([
  "chave_diferente_cadastro",
  "codigo_pix_invalido",
  "linha_digitavel_invalida",
  "arquivo_recusado",
  "restante_corrigido",
  "valor_do_anexo",
  "valor_da_nota",
  "valor_parte",
  "valor_parte_documento",
  "valor_no_texto",
  "pix_e_boleto",
  "pix_sem_valor",
  "valor_a_completar",
  "varios_favorecidos",
  "valor_nao_conferido",
  "valor_calculado",
  "anexo_outro_favorecido",
  "anexos_valores_diferentes",
  "nota_valor_diferente",
  // recusas do modo conservador das parcelas: a despesa sai A COMPLETAR e o grupo sabe o que conferir
  "parcela_ja_paga",
  "parcela_passada",
  "parcelas_sem_total",
  "parcelas_nao_fecham",
  "parcelas_nao_conferidas",
  "parcelas_varios_favorecidos",
  "parcelas_varios_pedidos",
  // grupo de fundo fixo (0188)
  "fundo_fixo_sem_valor",
  "fundo_fixo_so_pago",
  "fundo_fixo_gastos_demais",
  "fundo_fixo_sem_comprovante",
  "fundo_fixo_repetido",
  "fundo_fixo_valor_diferente",
  "fundo_fixo_mesmo_documento",
  "fundo_fixo_comprovante_sem_par",
  "fundo_fixo_nota_duvida",
  "fundo_fixo_nao_lido",
]);

/** 0191 (§7.15): o arquivo do fundo fixo que não foi lançado fica aguardando uma pessoa nesta aba do SIGO */
const ARQUIVO_NOS_DOCUMENTOS = "O arquivo ficou em Documentos do WhatsApp, no Financeiro do SIGO.";

const MODELOS: Record<string, (p: Record<string, string>) => string> = {
  chave_diferente_cadastro: (p) =>
    `A chave PIX do pedido é diferente da cadastrada para ${p.fornecedor}. O cadastro não foi alterado: confirme com o fornecedor antes de pagar.`,
  conta_nova: (p) =>
    `O pedido fala em conta ou chave nova ("${p.trecho}"): confirme por outro canal antes de pagar.`,
  pressao: (p) =>
    `O pedido usa palavras de pressão ("${p.trecho}"). Pedido com pressa é o golpe mais comum: confirme com quem pediu por outro canal.`,
  texto_diz_pago: () =>
    "A mensagem diz que já foi pago, mas veio um documento a pagar ou uma nota fiscal: confira antes de pagar.",
  pedido_atrasado: (p) =>
    `Pedido enviado em ${p.data_hora} e só lido agora: confira se já não foi lançado à mão.`,
  valor_alto: (p) => `Valor igual ou acima de R$ ${p.limite}: confira antes de pagar.`,
  codigo_pix_invalido: () =>
    "O código PIX copia e cola não confere (CRC). Nada foi usado dele: peça o código de novo.",
  linha_digitavel_invalida: () =>
    "A linha digitável do boleto não confere (dígito verificador). Nada foi usado dela: confira o código.",
  chave_nfe_repetida: () =>
    "A chave desta nota fiscal já está em outra despesa: esta foi lançada sem a chave.",
  pix_e_boleto: () => "O pedido traz PIX e boleto: confira qual pagar.",
  varias_chaves: () => "O pedido tem mais de uma chave PIX: confira qual usar.",
  varios_valores: (p) => `O pedido tem mais de um valor (${p.valores}): confira o valor.`,
  restante_corrigido: (p) =>
    `O texto diz R$ ${p.escrito} no restante, mas a conta dá R$ ${p.conta} (R$ ${p.total} − R$ ${p.outras}): lancei R$ ${p.conta} no restante. Confira.`,
  parcela_ja_paga: (p) =>
    `O pedido diz que uma parte já foi paga ("${p.trecho}"): a despesa saiu A COMPLETAR. Confira o valor que falta pagar.`,
  parcela_passada: (p) =>
    `O pedido tem parcela com data que já passou (${p.data}): a despesa saiu A COMPLETAR. Confira se essa parcela já foi paga.`,
  parcelas_sem_total: (p) =>
    `O pedido tem parcelas (${p.valores}), mas não diz o total: a despesa saiu A COMPLETAR. Confira o valor.`,
  parcelas_nao_fecham: (p) =>
    `As parcelas (${p.valores}) não fecham com o total (R$ ${p.total}): a despesa saiu A COMPLETAR. Confira o valor.`,
  parcelas_nao_conferidas: (p) =>
    `Não deu para conferir as parcelas do pedido ("${p.trecho}"): a despesa saiu A COMPLETAR. Confira o valor e as datas.`,
  parcelas_varios_favorecidos: () =>
    "O pedido parece parcelado, mas tem mais de uma chave PIX ou mais de um CPF/CNPJ: a despesa saiu A COMPLETAR. Confira quem recebe e o valor.",
  parcelas_varios_pedidos: () =>
    "O lote parece ter mais de um pedido com parcelas: a despesa saiu A COMPLETAR. Confira e lance cada pedido separado.",
  valor_do_anexo: (p) => `O valor (R$ ${p.valor}) foi lido do anexo ${p.nome}: confira.`,
  pix_sem_valor: () =>
    "O código PIX não traz o valor (o valor fica no sistema de quem cobra): a despesa saiu A COMPLETAR. Confira quanto pagar.",
  valor_a_completar: () =>
    "Não deu para conferir o valor deste pedido: a despesa saiu A COMPLETAR. Confira quanto pagar.",
  valor_no_texto: () =>
    "O pedido tem um número que pode ser o valor e não deu para conferir: a despesa saiu A COMPLETAR. Confira quanto pagar.",
  varios_favorecidos: () =>
    "O pedido tem mais de uma chave PIX ou CPF/CNPJ: a despesa saiu A COMPLETAR. Se são pagamentos diferentes, mande cada um separado.",
  valor_parte_documento: (p) =>
    `O pedido fala de uma parte ("${p.trecho}") e o documento anexado é de R$ ${p.valor}: a despesa saiu A COMPLETAR. Confira se o documento é a parte a pagar.`,
  valor_parte: (p) =>
    `O pedido é de uma parte ("${p.trecho}") e não diz quanto: a despesa saiu A COMPLETAR. Confira quanto pagar.`,
  valor_nao_conferido: (p) =>
    `Não consegui conferir o valor do pedido (lido: ${p.valor}): a despesa saiu A COMPLETAR. Confira quanto pagar.`,
  valor_calculado: (p) => `Calculei o valor: R$ ${p.valor} (${p.conta}). Confira antes de pagar.`,
  valor_da_nota: (p) =>
    `O pedido não tinha valor: usei o valor ${p.documento} do mesmo CPF/CNPJ da chave PIX (R$ ${p.valor}). Confira antes de pagar.`,
  anexo_outro_favorecido: (p) =>
    `O anexo é de outro CPF/CNPJ (${p.documento}), não o de quem recebe o pagamento: o valor ficou a completar. Confira o documento.`,
  anexos_valores_diferentes: (p) =>
    `Os anexos têm valores diferentes (${p.valores}): a despesa saiu A COMPLETAR. Confira o valor.`,
  nota_valor_diferente: (p) =>
    `A nota anexada é de R$ ${p.nota}, mas a despesa saiu com R$ ${p.valor}: confira o valor antes de pagar.`,
  valor_texto_diferente_codigo: (p) =>
    `O valor escrito (R$ ${p.escrito}) é diferente do valor do código (R$ ${p.codigo}): foi usado o do código.`,
  varios_vencimentos: (p) =>
    `O documento tem ${p.n} vencimentos: foi lançado o total com o primeiro vencimento.`,
  arquivo_recusado: (p) => `Um arquivo (${p.rotulo}) não foi lido (${p.motivo}): anexe pelo SIGO.`,
  audio_nao_lido: () => "Áudio não é lido: mande o pedido por texto.",
  arquivo_sem_despesa: (p) =>
    `O arquivo ${p.nome} não foi anexado: o lote tem mais de uma despesa.`,
  texto_com_varios_documentos: (p) =>
    `O texto veio com ${p.n} documentos: valor e chave do texto não foram usados.`,
  fornecedor_cadastro_ambiguo: () =>
    "Mais de um fornecedor do cadastro casa com o pedido: nenhum foi escolhido.",
  documento_ambiguo: () => "O pedido tem mais de um CPF/CNPJ: o fornecedor não foi escolhido.",
  projeto_ambiguo: (p) =>
    `O texto casa com mais de um projeto (${p.nomes}): o projeto ficou em branco.`,
  chave_ilegivel: () =>
    "Uma chave PIX lida no documento não passou na conferência e foi descartada.",
  texto_cortado: () => "O texto passou de 10.000 caracteres e foi cortado.",
  mensagem_ja_processada: (p) =>
    `${p.n} mensagem(ns) deste lote já estava(m) em outro lote e não foi(ram) lida(s) de novo.`,
  ia_nao_leu: () =>
    "A IA não leu este pedido: a despesa saiu só com o que o código conferiu (valor, PIX copia e cola ou linha digitável). Confira antes de pagar.",
  // (`arquivo`: o gasto veio com arquivo, que ficou em Documentos do WhatsApp; o gasto só de texto não tem)
  fundo_fixo_sem_valor: (p) =>
    `Não achei o valor do gasto${p.nome ? ` (${p.nome})` : ""}: não lancei. Lance no SIGO.${p.arquivo ? ` ${ARQUIVO_NOS_DOCUMENTOS}` : ""}`,
  fundo_fixo_so_pago: () =>
    'No grupo de fundo fixo eu só lanço gasto já pago (cupom, nota, comprovante ou "paguei R$ ..."): esta mensagem não foi lançada.',
  fundo_fixo_gastos_demais: (p) =>
    `Vieram ${p.n} gastos juntos: lancei os 5 primeiros. O resto ficou em Documentos do WhatsApp, no Financeiro do SIGO: mande de novo, separado, que eu lanço.`,
  fundo_fixo_sem_comprovante: () =>
    `Veio um documento a pagar (boleto, fatura) sem o comprovante: no fundo fixo só lanço o que já foi pago. ${ARQUIVO_NOS_DOCUMENTOS} Depois de pagar, mande o documento de novo junto com o comprovante.`,
  fundo_fixo_repetido: (p) =>
    `O gasto de R$ ${p.valor} parece o mesmo de um lançamento anterior: não lancei de novo. Se for outro gasto, lance no SIGO.${p.arquivo ? ` ${ARQUIVO_NOS_DOCUMENTOS}` : ""}`,
  fundo_fixo_valor_diferente: (p) =>
    `O comprovante (R$ ${p.pago}) e a nota ou o boleto (R$ ${p.nota}) têm valores diferentes: lancei o valor do comprovante.`,
  fundo_fixo_mesmo_documento: (p) =>
    `Dois arquivos parecem o mesmo documento de R$ ${p.valor}: lancei um gasto só. Se forem dois gastos, lance o outro no SIGO.`,
  fundo_fixo_nota_duvida: (p) =>
    `A nota de R$ ${p.nota} é da mesma loja do boleto pago de R$ ${p.boleto}, mas não sei se é a mesma compra: não lancei a nota. Ela ficou em Documentos do WhatsApp, no Financeiro do SIGO.`,
  fundo_fixo_comprovante_sem_par: (p) =>
    `Não tive certeza de qual nota ou boleto do lote é o comprovante de R$ ${p.valor}: não lancei. Confira e lance no SIGO. ${ARQUIVO_NOS_DOCUMENTOS}`,
  // o arquivo que a IA não leu e não foi anexo do gasto: sai do Storage (não fica em Documentos do WhatsApp)
  fundo_fixo_nao_lido: (p) =>
    `Não consegui ler ${p.n === "1" ? "1 arquivo" : `${p.n} arquivos`} deste lote: não lancei. Confira no grupo e lance no SIGO.`,
};

/** Os campos entre chaves são saneados e cortados em 80 caracteres. */
export function criarAviso(
  codigo: string,
  params: Record<string, string> = {},
  detalhe: string | null = null
): Aviso {
  const p: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) p[k] = limparCurto(v, 80);
  const modelo = MODELOS[codigo];
  return aviso(codigo, modelo ? modelo(p) : codigo, NO_GRUPO.has(codigo), detalhe);
}

// ------------------------------------------------------------------ pequenos ajudantes

async function sha256Hex(texto: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const rotuloMime = (mime: string) => (mime === "application/pdf" ? "PDF" : "imagem");

/** O valor aparece escrito no texto (`1234,56`, `1.234,56`, `1234.56` ou, sem centavos, o inteiro). */
export function valorEscritoNoTexto(texto: string, v: number): boolean {
  const cent = Math.round(v * 100);
  const reais = Math.floor(cent / 100);
  const cc = String(cent % 100).padStart(2, "0");
  const milhar = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const formas = [`${reais},${cc}`, `${milhar(reais)},${cc}`, `${reais}.${cc}`];
  if (cent % 100 === 0) formas.push(String(reais), milhar(reais));
  return formas.some((f) => {
    const esc = f.replace(/\./g, "\\.");
    return new RegExp(`(?<![\\d.,])${esc}(?!\\d|[.,]\\d)`).test(texto);
  });
}

const RE_EMAIL_LIVRE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const RE_TEL_LIVRE = /(?:\+?55[\s.-]?)?\(?\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4}/g;

/** Tira de um texto da IA tudo que parece chave, documento, código PIX, linha digitável, e-mail ou telefone. */
export function tirarDadosDePagamento(s: string | null): string {
  let t = String(s ?? "");
  const copia = lerPixCopiaECola(t);
  if (copia) t = t.slice(0, copia.inicio) + "…" + t.slice(copia.fim);
  const linha = lerLinhaDigitavel(t);
  if (linha) t = t.slice(0, linha.inicio) + "…" + t.slice(linha.fim);
  for (const c of extrairChavesPix(t).reverse()) t = t.slice(0, c.inicio) + "…" + t.slice(c.fim);
  t = t.replace(RE_EMAIL_LIVRE, "…").replace(RE_TEL_LIVRE, "…");
  // CPF e CNPJ (válidos) por último, já sobre o texto limpo
  for (const d of extrairDocumentos(t)) {
    const re = new RegExp(d.split("").join("[.\\-/\\s]?"), "g");
    t = t.replace(re, "…");
  }
  return limparCurto(t, 400);
}

// ------------------------------------------------------------------ parcelas do texto (regras do dono)

export type PlanoParcelas =
  /** não é pedido parcelado: o valor e o vencimento saem como antes */
  | { tipo: "nao" }
  /** UMA despesa com o total (centavos), vencimento na 1ª parcela e as parcelas (centavos) em ordem de data */
  | {
      tipo: "montada";
      total: number;
      primeiraData: string;
      parcelas: Array<{ centavos: number; data: string }>;
      aviso: { codigo: "restante_corrigido"; params: Record<string, string> } | null;
    }
  /** parece parcelado, mas não confere: A COMPLETAR (valor 0) com o aviso no grupo */
  | { tipo: "recusa"; codigo: string; params: Record<string, string> };

const DIA_MS = 86400000;
const diasEntre = (de: string, ate: string) =>
  Math.round((Date.parse(ate + "T00:00:00Z") - Date.parse(de + "T00:00:00Z")) / DIA_MS);

/**
 * Pedido parcelado vira UMA despesa com o TOTAL, vencimento no 1º pagamento e as parcelas na descrição — no modo
 * conservador. Só monta com palavra de parcelamento, um só favorecido, um só pedido, todo valor do texto explicado
 * (o total e as parcelas), as linhas conferidas e TOTAL explícito:
 * - soma das parcelas = total → o total;
 * - um "restante" que não bate, com o total só com o valor ou "total" escrito → restante = total − outras (> 0), com
 *   `restante_corrigido` no grupo; "restante" com data e sem valor → a conta, sem aviso (a linha Parcelas mostra);
 * - parcela já paga, sem total, desencontro, data que já passou → A COMPLETAR com aviso no grupo;
 * - valor que sobra no texto, ou uma parcela só → não é parcelado (como antes).
 */
export function planejarParcelas(
  l: ParcelasLidas,
  ctx: {
    /** AAAA-MM-DD da mensagem (Brasília) */
    dataMensagem: string;
    /** mais de uma chave PIX ou mais de um CPF/CNPJ no lote */
    variosFavorecidos: boolean;
    /** os valores do texto inteiro pelo leitor comum (B.5), em centavos */
    valoresTexto: number[];
  }
): PlanoParcelas {
  const nao: PlanoParcelas = { tipo: "nao" };
  const reais = (c: number) => `R$ ${formatarReais(c / 100)}`;
  const recusa = (codigo: string, params: Record<string, string> = {}): PlanoParcelas => ({
    tipo: "recusa",
    codigo,
    params,
  });
  const lidas = l.parcelas.map((p) => ({
    centavos: p.valor === null ? null : Math.round(p.valor * 100),
    data: p.data,
    restante: p.restante,
    semAno: p.semAno,
  }));
  const comValor = lidas.filter((p) => p.centavos !== null) as Array<
    (typeof lidas)[number] & { centavos: number }
  >;
  const semValor = lidas.filter((p) => p.centavos === null);
  const temRestanteSemValor = semValor.some((p) => p.restante);
  if (!l.palavra) return nao;
  const contexto =
    l.unidades >= 2 ||
    (l.unidades === 1 && (l.ocorrencias >= 2 || temRestanteSemValor)) ||
    (l.jaPago !== null && l.ocorrencias >= 2);
  if (!contexto) return nao;
  if (l.jaPago !== null) return recusa("parcela_ja_paga", { trecho: l.jaPago });
  if (ctx.variosFavorecidos) return recusa("parcelas_varios_favorecidos");
  if (l.variosPedidos) return recusa("parcelas_varios_pedidos");
  if (l.sobra.length > 0) return nao; // valor que não é total nem parcela: como antes
  if (l.duvida !== null) return recusa("parcelas_nao_conferidas", { trecho: l.duvida });
  const total = l.total ? Math.round(l.total.valor * 100) : null;
  // o leitor comum (B.5) também tem de estar explicado: cada valor dele é o total ou uma parcela escrita
  const explicados = new Set<number>([
    ...(total !== null ? [total] : []),
    ...comValor.map((p) => p.centavos),
  ]);
  if (ctx.valoresTexto.some((v) => !explicados.has(v))) return nao;
  const listaValores = (l.valoresDinheiro.length ? l.valoresDinheiro : [])
    .map((v) => reais(Math.round(v * 100)))
    .join("; ");
  if (lidas.length === 1) {
    const p = lidas[0];
    if (total === null || (p.centavos !== null && p.centavos === total)) return nao;
    return recusa("parcelas_nao_fecham", {
      valores: listaValores,
      total: formatarReais(total / 100),
    });
  }
  if (total === null) return recusa("parcelas_sem_total", { valores: listaValores });
  const naoFecha = recusa("parcelas_nao_fecham", {
    valores: listaValores,
    total: formatarReais(total / 100),
  });
  if (!(total > 0 && total < 1_000_000_000)) return naoFecha;
  const soma = comValor.reduce((s, p) => s + p.centavos, 0);
  let parcelas: Array<{ centavos: number; data: string; semAno: boolean }>;
  let aviso: Extract<PlanoParcelas, { tipo: "montada" }>["aviso"] = null;
  if (semValor.length === 0) {
    if (soma === total) parcelas = comValor;
    else {
      const restantes = comValor.filter((p) => p.restante);
      if (restantes.length !== 1 || !l.total!.estrito) return naoFecha;
      const resto = restantes[0];
      const outras = soma - resto.centavos;
      const conta = total - outras;
      if (conta <= 0) return naoFecha;
      parcelas = comValor.map((p) => (p === resto ? { ...p, centavos: conta } : p));
      aviso = {
        codigo: "restante_corrigido",
        params: {
          escrito: formatarReais(resto.centavos / 100),
          conta: formatarReais(conta / 100),
          total: formatarReais(total / 100),
          outras: formatarReais(outras / 100),
        },
      };
    }
  } else {
    if (semValor.length !== 1 || !temRestanteSemValor || !l.total!.estrito || !comValor.length)
      return naoFecha;
    const conta = total - soma;
    if (conta <= 0) return naoFecha;
    parcelas = lidas.map((p) => ({
      centavos: p.centavos ?? conta,
      data: p.data,
      semAno: p.semAno,
    }));
  }
  // parcela com data que já passou; e a escrita sem ano que cai a mais de 6 meses da mensagem, que é o dd/mm que
  // passou há mais de 60 dias e a âncora mandou para o ano seguinte (20/09 numa mensagem de 26/11 → 2027-09-20)
  const passada = parcelas.find(
    (p) => p.data < ctx.dataMensagem || (p.semAno && diasEntre(ctx.dataMensagem, p.data) > 183)
  );
  if (passada) return recusa("parcela_passada", { data: dataBR(passada.data) });
  return {
    tipo: "montada",
    total,
    primeiraData: parcelas.reduce((m, p) => (p.data < m ? p.data : m), parcelas[0].data),
    parcelas: parcelas.map(({ centavos, data }) => ({ centavos, data })),
    aviso,
  };
}

// ------------------------------------------------------------------ descrição (§7.6) e fornecedor novo

const EXTENSAO_ARQUIVO = /\.(?:pdf|jpe?g|png|webp|heic|gif|docx?|xlsx?)\s*$/i;
/** palavras que sozinhas não descrevem o que está sendo pago (rótulo de pagamento, projeto, genéricas) */
const NAO_DESCREVEM = new Set([
  "chave",
  "pix",
  "cnpj",
  "cpf",
  "email",
  "mail",
  "telefone",
  "celular",
  "aleatoria",
  "banco",
  "agencia",
  "conta",
  "favorecido",
  "beneficiario",
  "titular",
  "nome",
  "razao",
  "social",
  "tipo",
  "projeto",
  "obra",
  "pagamento",
  "pagar",
  "pague",
  "pedido",
  "valor",
  "total",
  "despesa",
  "referente",
  "segue",
  "anexo",
  "arquivo",
  "documento",
  "para",
  "com",
  "por",
  "pelo",
  "pela",
  "dos",
  "das",
  // "nota em aberto", "programação do pagamento": a cobrança do fornecedor, não o que está sendo pago (08/12)
  "nota",
  "notas",
  "fiscal",
  "aberto",
  "aberta",
  "programacao",
]);

const palavras = (s: string | null | undefined) =>
  normalizarParaProjeto(s ?? "")
    .split(" ")
    .filter(Boolean);

const RE_SAUDACAO = /\b(?:bom dia|boa tarde|boa noite|oi|ola|ok|obrigad[oa]|blz|beleza)\b/;
// a despedida no fim ("Segue boleto. Bom fim de semana", "bom trabalho") não descreve nada
const RE_DESPEDIDA =
  /(?:(?:^|[.!,;]\s*|\s)(?:bom|boa|otimo|otima)\s+(?:fim de semana|final de semana|trabalho|semana|descanso|feriado)|(?:^|[.!,;]\s*)(?:obrigad[oa]|grat[oa]|valeu|abracos?|abs))\b[\s.!]*$/;
const RE_ABERTURA =
  /^(?:(?:segue|seguem|boleto|nota|nf|nfe|fatura|pagar|pagamento|pix)\b[\s:,.\-–—]*)+(?:(?:d[aeo]s?|referente\s+a[o]?|ref\.?)\s+)?/i;

/**
 * A legenda que vem com o documento ("Garantia da proposta Vila Exemplo - SP", "ART da obra X"): diz a que se refere o
 * pagamento, mas a IA lê como conversa e não dá descrição (09-14/12). Só texto curto: até 2 linhas que sobram depois
 * de tirar saudação ("Fulana bom dia"), linha só de chave, número ou rótulo e a palavra do documento no começo
 * ("boleto ..."). Mensagem longa (cobrança encaminhada) não é legenda.
 */
/** Uma linha sem chave, documento, código, dinheiro e data: só as palavras de quem escreveu. */
function semDadosDaLinha(linha: string): string {
  return tirarDadosDePagamento(linha)
    .replace(/R\$\s*[\d.,]+/gi, " ")
    .replace(/\b\d+(?:\.\d{3})*,\d{2}\b/g, " ")
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, " ")
    .replace(/\s*…\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// palavras de cortesia, prazo e dado bancário: não dizem o que está sendo pago (revisão de 15/12)
const FRACAS_LEGENDA = new Set([
  "hoje",
  "amanha",
  "favor",
  "urgente",
  "valor",
  "reais",
  "real",
  "tudo",
  "bem",
  "obrigado",
  "obrigada",
  "att",
  "atenciosamente",
  "ag",
  "agencia",
  "cc",
  // a palavra do documento sozinha ("segue o boleto", "segue comprovante") não diz o que é
  "boleto",
  "boletos",
  "fatura",
  "faturas",
  "comprovante",
  "comprovantes",
  "recibo",
  "cupom",
  "nf",
  "nfe",
  "pagar",
  "pago",
  "paguei",
  "anexo",
  "anexos",
  "abaixo",
  "acima",
  "segue",
  "seguem",
]);

/** A linha diz alguma coisa além de rótulo, chave, valor, data e cortesia? */
const linhaDescreve = (semDados: string) =>
  palavras(semDados).some(
    (w) => !NAO_DESCREVEM.has(w) && !FRACAS_LEGENDA.has(w) && /[a-z]/.test(w) && w.length >= 2
  );

// rótulos e ligações que saem das pontas da legenda ("PIX ... chave", "pagar ... dia"); "obra" e "projeto" ficam
const PONTA_FRACA = new Set(
  [
    ...NAO_DESCREVEM,
    ...FRACAS_LEGENDA,
    "dia",
    "em",
    "no",
    "na",
    "de",
    "do",
    "da",
    "e",
    "o",
    "a",
  ].filter((w) => !["obra", "projeto", "razao", "social"].includes(w))
);

const RE_SAUDACAO_INICIO =
  /^(?:(?:bom dia|boa tarde|boa noite|oi|ola|opa|prezad[oa]s?|ok|blz|beleza)\b[\s,!.;:-]*)+/;
const RE_COMO_VAI = /^(?:tudo bem|tudo bom|td bem|como vai|como vao)\b[\s?,!.;:-]*/;
// "Ag 1234 cc 98765-4", "Banco 001 agência 1234 conta 5678-9": o rótulo seguido logo do número (dado bancário). Sai
// da linha do rótulo até o fim; "Conta de luz", "Banco de capacitores 300 kvar" não casam (revisão de 15/12)
const RE_DADO_BANCARIO =
  /\b(?:(?:ag|agencia|cc|c\/c|conta(?: corrente| poupanca)?|banco)\b\.?\s*(?:n[o.]?\s*)?[:.\-]?\s*\d{3,}|op\s*\d{3}\b|conta (?:corrente|poupanca)\b)[\s\S]*$/;
// o nome do banco logo antes da agência e da conta ("Banco do Brasil ag 1234", "Itaú conta 5678-9") sai junto
const RE_SO_BANCO =
  /^(?:pix\s+)?(?:(?:banco(?: do brasil)?|bb|itau|bradesco|caixa(?: economica(?: federal)?)?|cef|santander|nubank|inter|sicoob|sicredi|c6(?: bank)?|safra|btg|mercado pago|pagbank|pagseguro|picpay)\s*[-–—:,]?\s*)+$/;
const RE_NOME_DE_BANCO =
  /(?:\b(?:banco(?: do brasil)?|bb|itau|bradesco|caixa(?: economica(?: federal)?)?|cef|santander|nubank|inter|sicoob|sicredi|c6(?: bank)?|safra|btg|mercado pago|pagbank|pagseguro|picpay)\s*[-–—:,]?\s*)+$/;
// depois da saudação com pontuação ("Boa tarde! Cimento, areia"), a palavra com vírgula só é vocativo se o resto
// começa como conversa ou pedido ("Bom dia, Fulana, segue o boleto", "Bom dia, Maria, boleto do aluguel"), se é
// tratamento ("Seu Joao,") ou se termina em exclamação ("Bom dia, Pedro! Frete")
const RE_DEPOIS_DO_VOCATIVO =
  /^(?:segue|seguem|tudo|td|como|por favor|favor|pode|poderia|preciso|precisa|pagar|paga|consegue|me|o|a|os|as|aqui|em anexo|anexo|estou|envio|referente|boleto|nota|nf|fatura|pix|comprovante|recibo)\b/;
const RE_TRATAMENTO = /^(?:seu|dona|sr|sra|dr|dra)\b/;
/** O resto da linha continua uma lista ("areia e brita", "areia, brita"): a palavra antes é item, não nome. */
const continuaLista = (resto: string) => {
  const r = semAcento(resto).toLowerCase().trim();
  return !RE_DEPOIS_DO_VOCATIVO.test(r) && /,|\se\s/.test(r);
};

/** Tira do começo da linha a saudação, o vocativo que vem depois dela e o "tudo bem?". */
function semSaudacao(l: string): string {
  let r = l;
  for (let i = 0; i < 3; i++) {
    const norm = semAcento(r).toLowerCase();
    const m = RE_SAUDACAO_INICIO.exec(norm);
    if (m) {
      r = r.slice(m[0].length);
      // o vocativo: até 2 palavras com maiúscula seguidas de vírgula, ponto ou exclamação ("Bom dia Fulana, ...");
      // se a saudação já terminou em pontuação, só quando o resto começa como conversa (senão é o 1º item da lista)
      const pontuada = /[,!.;:]\s*$/.test(m[0]);
      const voc = /^\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*)?\s*[,!.;:]+\s*/u.exec(r);
      // "Bom dia, Fulana, ..." (a saudação segue com vírgula): é nome, a menos que o resto continue uma lista
      // ("Boa tarde, Cimento, areia e brita"); "Bom dia. Combustível, caminhão" (a frase acabou): só com abertura
      const vocNorm = voc ? semAcento(voc[0]).toLowerCase() : "";
      const resto = voc ? r.slice(voc[0].length) : "";
      // depois da frase acabada, só sai se o resto ainda diz o que é ("Bom dia! Maria, boleto do aluguel"); senão a
      // palavra é a descrição ("Bom dia! Areia, boleto em anexo", "Bom dia! Cimento Exemplo, 20 sacos")
      const restoNorm = semAcento(resto).toLowerCase().trim();
      // (as ligações "em", "na", "do" não contam: "boleto em anexo" não diz o que é)
      const restoDescreve =
        !/^\d/.test(restoNorm) &&
        palavras(semDadosDaLinha(resto.replace(RE_ABERTURA, ""))).some(
          (w) => !PONTA_FRACA.has(w) && /[a-z]/.test(w) && w.length >= 2
        );
      if (
        voc &&
        (!pontuada ||
          (/,\s*$/.test(m[0]) && !continuaLista(resto)) ||
          RE_TRATAMENTO.test(vocNorm) ||
          (restoDescreve &&
            (RE_DEPOIS_DO_VOCATIVO.test(restoNorm) ||
              /^\p{Lu}\S*\s+\p{Lu}/u.test(voc[0]) ||
              /!/.test(voc[0]))))
      )
        r = resto;
      continue;
    }
    const c = RE_COMO_VAI.exec(norm);
    if (c) {
      r = r.slice(c[0].length);
      continue;
    }
    break;
  }
  return r.trim();
}

export function legendaDoTexto(texto: string | null | undefined): string | null {
  const linhas: string[] = [];
  const brutas = String(texto ?? "")
    .normalize("NFC")
    .split(/\r?\n/)
    .map((b) => b.replace(/[*_~]/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  for (const [k, l0] of brutas.entries()) {
    const norm0 = semAcento(l0).toLowerCase();
    if (RE_SAUDACAO.test(norm0) && l0.split(" ").length <= 4 && !RE_SAUDACAO_INICIO.test(norm0))
      continue;
    // "Fulana" sozinha na primeira linha: é o vocativo quando termina em vírgula ou exclamação, quando vem antes de uma
    // saudação, ou antes de um "segue ..." que já diz o que é ("Fulana\nsegue o boleto da areia"). "Areia\nsegue o
    // boleto" fica: a primeira linha é a descrição.
    const proxima = brutas[k + 1] ?? "";
    const proximaNorm = semAcento(proxima).toLowerCase();
    if (
      k === 0 &&
      /^\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*)?[,!.]?$/u.test(l0) &&
      (/!$/.test(l0) ||
        (/,$/.test(l0) && !continuaLista(proxima)) ||
        RE_SAUDACAO_INICIO.test(proximaNorm) ||
        (/^(?:segue|seguem)\b/.test(proximaNorm) && linhaDescreve(semDadosDaLinha(proxima))))
    )
      continue;
    const l0sem = semSaudacao(l0);
    // o dado bancário sai da linha (do rótulo até o fim); o valor em dinheiro não conta como número da conta
    const semValor = l0sem
      .replace(/R\$\s*[\d.,]+/gi, " ")
      .replace(/\b\d+(?:\.\d{3})*,\d{2}\b/g, " ");
    const banco = RE_DADO_BANCARIO.exec(semAcento(semValor).toLowerCase());
    let l = (banco ? semValor.slice(0, banco.index) : l0sem).trim();
    if (banco) {
      const nome = RE_NOME_DE_BANCO.exec(semAcento(l).toLowerCase());
      if (nome) l = l.slice(0, nome.index).trim();
    }
    // a linha só com o nome do banco ("Banco Inter", "Pix Itaú") e a despedida no fim saem
    const lNorm = semAcento(l).toLowerCase();
    if (/^(?:pix|banco)\b/.test(lNorm) && RE_SO_BANCO.test(lNorm)) continue;
    for (let i = 0; i < 2; i++) {
      const d = RE_DESPEDIDA.exec(semAcento(l).toLowerCase());
      if (d) l = l.slice(0, d.index).trim();
    }
    if (!l) continue;
    const semDados = semDadosDaLinha(l);
    if (!linhaDescreve(semDados)) continue;
    // tira do começo e do fim os rótulos (PIX, chave, CNPJ, boleto, segue...) e a pontuação solta
    let limpa = semDados.replace(RE_ABERTURA, "");
    for (let i = 0; i < 8; i++) {
      const antes = limpa;
      limpa = limpa
        .replace(/^[\s\-–—:;,.]+|[\s\-–—:;,.]+$/g, "")
        .replace(/^(\S+)\s*/, (m, w: string) =>
          PONTA_FRACA.has(normalizarParaProjeto(w)) ? "" : m
        )
        .replace(/\s*(\S+)$/, (m, w: string) =>
          PONTA_FRACA.has(normalizarParaProjeto(w)) ? "" : m
        );
      if (limpa === antes) break;
    }
    if (limpa) linhas.push(limpa);
  }
  if (linhas.length === 0 || linhas.length > 2) return null;
  const t = linhas.join(" - ");
  return t.length <= 100 ? t.charAt(0).toUpperCase() + t.slice(1) : null;
}

/**
 * A descrição curta da IA só vale quando descreve o que está sendo pago: nunca o nome de um arquivo do lote
 * (Orcamento_900.pdf), nem uma linha que é só rótulo (Chave Pix Cnpj, PIX, CNPJ), o próprio documento ou chave,
 * o projeto que já virou projeto ou o nome do favorecido.
 */
function descricaoQueDescreve(
  curta: string | null | undefined,
  ctx: { nomesArquivos: string[]; naoContam: Set<string> }
): string | null {
  const t = limparCurto(curta ?? "", 200);
  if (!t) return null;
  if (EXTENSAO_ARQUIVO.test(t)) return null;
  const norm = (s: string) => semAcento(s).toLowerCase().replace(/\s+/g, " ").trim();
  if (
    ctx.nomesArquivos.some(
      (n) => norm(n) === norm(t) || norm(n).replace(/\.[a-z0-9]{2,5}$/, "") === norm(t)
    )
  )
    return null;
  const sobra = palavras(tirarDadosDePagamento(t)).filter(
    (w) => !NAO_DESCREVEM.has(w) && !ctx.naoContam.has(w) && (w.length >= 3 || /\d/.test(w))
  );
  return sobra.length ? t : null;
}

/** Texto todo em maiúsculas vira letra normal (só a 1ª maiúscula); a lista "A, B, C" vira "A, B e C". */
export function descricaoEmLetraNormal(s: string): string {
  let t = limparCurto(s, 400).replace(/[\s,;.]+$/, "");
  if (!t) return "";
  const letras = t.replace(/[^A-Za-zÀ-ÿ]/g, "");
  if (letras.length >= 4 && letras === letras.toUpperCase()) t = t.toLowerCase();
  t = t.charAt(0).toUpperCase() + t.slice(1);
  const partes = t.split(/,\s+/);
  if (
    partes.length >= 2 &&
    partes.every((x) => /[A-Za-zÀ-ÿ]/.test(x)) &&
    !/^e\s/i.test(partes[partes.length - 1])
  )
    t = `${partes.slice(0, -1).join(", ")} e ${partes[partes.length - 1]}`;
  return t;
}

/** "Orçamento", "NF", "Boleto"... pelo tipo do documento e, no "outro", pelo nome do arquivo e o que a IA leu. */
function rotuloDoDocumento(
  doc: DocumentoFiscal,
  pistas: Array<string | null | undefined>
): { nome: string; feminino: boolean } {
  if (["nfe", "nfce", "nfse", "cupom"].includes(doc.tipo)) return { nome: "NF", feminino: true };
  if (doc.tipo === "recibo") return { nome: "Recibo", feminino: false };
  if (doc.tipo === "boleto") return { nome: "Boleto", feminino: false };
  const p = semAcento([...pistas, doc.descricao].filter(Boolean).join(" ")).toLowerCase();
  if (/orcamento/.test(p)) return { nome: "Orçamento", feminino: false };
  if (/fatura/.test(p)) return { nome: "Fatura", feminino: true };
  if (/proposta/.test(p)) return { nome: "Proposta", feminino: true };
  if (/pedido/.test(p)) return { nome: "Pedido", feminino: false };
  return { nome: "Documento", feminino: false };
}

function numeroDoDocumento(doc: DocumentoFiscal): string | null {
  const n = limparCurto(doc.numero ?? "", 30).replace(/^n\s*[º°o.]?\s*/i, "");
  return /\d/.test(n) ? n : null;
}

/** A descrição do documento anexado: a dele (ou a dos itens), em letra normal, com "Orçamento nº 900". */
function descricaoDoDocumento(
  doc: DocumentoFiscal | null,
  pistas: Array<string | null | undefined>
): string {
  if (!doc) return "";
  const itens = (doc.itens ?? [])
    .map((i) => limparCurto(i.descricao, 80))
    .filter(Boolean)
    .slice(0, 6);
  const base = descricaoEmLetraNormal(
    tirarDadosDePagamento(doc.descricao ?? "") || tirarDadosDePagamento(itens.join(", "))
  );
  if (!base) return "";
  const numero = numeroDoDocumento(doc);
  return numero ? `${base} · ${rotuloDoDocumento(doc, pistas).nome} nº ${numero}` : base;
}

const ROTULO_CHAVE: Record<TipoChave, string> = {
  cpf: "CPF",
  cnpj: "CNPJ",
  email: "E-MAIL",
  telefone: "TELEFONE",
  aleatoria: "CHAVE ALEATÓRIA",
};

const documentoValido = (d: string | null): d is string =>
  !!d && ((d.length === 11 && validarCpf(d)) || (d.length === 14 && validarCnpj(d)));

/** Nome bom para o cadastro: sem dados de pagamento, com letras. */
function nomeParaCadastro(s: string | null | undefined): string | null {
  const t = limparCurto(tirarDadosDePagamento(s ?? "").replace(/…/g, " "), 200).replace(
    /^[\s\-–—:;,.]+|[\s\-–—:;,.]+$/g,
    ""
  );
  return (t.match(/[A-Za-zÀ-ÿ]/g) ?? []).length >= 2 ? t : null;
}

/** "2 × 180,00", "1.200,00 + 150,00", "50% de 3.000,00": a conta que a IA fez, para o aviso no grupo */
function descreverConta(vp: ValorPedido): string {
  const n = (v: number) => formatarReais(v).replace(/,00$/, "");
  const ns = vp.conta_numeros;
  if (vp.conta_operacao === "porcentagem" && ns.length === 2) return `${n(ns[0])}% de ${n(ns[1])}`;
  return ns.map(n).join(vp.conta_operacao === "soma" ? " + " : " × ");
}

// ------------------------------------------------------------------ montagem de uma despesa

interface ParamsDespesa {
  indice: number;
  origem: "pedido" | "nota_fiscal";
  /** arquivo lido que origina a despesa (A) ou a própria nota (D15) */
  fonte: ItemMontagem | null;
  ehNota: boolean;
  textoModo: "completo" | "so_projeto";
  det: PedidoLido | null;
  textoFinal: LeituraFinal | null;
  iaNaoLeu: boolean;
  anexosExtra: ItemMontagem[];
  notas: DocumentoPlano[];
  textoDizPago: boolean;
  variosDocumentos: number;
  /**
   * A despesa é a única do lote: o que o texto diz (a descrição da IA do texto ou a legenda curta) vai na frente da
   * descrição do documento (09-14/12: "Garantia da proposta ..." perdia para "Seguro Empresarial ...").
   */
  usarLegenda?: boolean;
  /**
   * Fundo fixo: o valor que saiu do fundo, em centavos (o do comprovante; sem ele, o da nota). Passa na frente do valor
   * do código (a linha digitável lida no comprovante é o valor nominal do boleto, sem juros nem desconto).
   */
  valorDoGasto?: number | null;
}

async function construirDespesa(e: EntradaMontagem, p: ParamsDespesa): Promise<DespesaPlano> {
  const final = p.fonte?.leitura?.final ?? null;
  const doc = final?.documento ?? null;
  const completo = p.textoModo === "completo";
  const det = completo ? p.det : null;
  const textoLote = e.textoLote ?? "";
  const empresa = soDigitos(e.empresaCnpj ?? "");
  const dataMsg = dataBrasilia(e.primeiraMensagemEm);
  // o texto relido com a data da mensagem: data sem ano, parcelas e os sinais de pressão
  const releitura = e.textoLote
    ? lerPedidoTexto(e.textoLote, {
        documentosIgnorados: e.empresaCnpj ? [e.empresaCnpj] : [],
        dataReferencia: dataMsg,
      })
    : null;
  const avisos: Aviso[] = [];
  const add = (
    codigo: string,
    params: Record<string, string> = {},
    detalhe: string | null = null
  ) => {
    if (!avisos.some((a) => a.codigo === codigo)) avisos.push(criarAviso(codigo, params, detalhe));
  };

  // códigos de pagamento válidos (arquivo e texto)
  const copias = [
    final?.pagamento.copia ?? null,
    det?.copiaECola?.ok ? det.copiaECola : null,
  ].filter(Boolean) as NonNullable<LeituraFinal["pagamento"]["copia"]>[];
  const linhas = [
    final?.pagamento.linha ?? null,
    det?.linhaDigitavel?.ok ? det.linhaDigitavel : null,
  ].filter(Boolean) as NonNullable<LeituraFinal["pagamento"]["linha"]>[];
  const copiaDoTexto = !!det?.copiaECola?.ok;
  const linhaDoTexto = !!det?.linhaDigitavel?.ok && !final?.pagamento.linha;
  for (const a of det?.avisos ?? []) {
    if (
      [
        "codigo_pix_invalido",
        "linha_digitavel_invalida",
        "pix_e_boleto",
        "varias_chaves",
        "varios_valores",
        "documento_ambiguo",
      ].includes(a)
    ) {
      // pix_e_boleto, varias_chaves e documento_ambiguo são recalculados sobre a união abaixo
      if (["codigo_pix_invalido", "linha_digitavel_invalida"].includes(a)) add(a);
    }
  }
  for (const a of final?.avisos ?? []) add(a);

  // chaves: a do copia e cola primeiro; sem o CNPJ/CPF da própria empresa
  const chavesTodas: Array<{ tipo: TipoChave; chave: string; normalizada: string }> = [];
  const vistas = new Set<string>();
  const empurrar = (tipo: TipoChave, chave: string, normalizada: string) => {
    if ((tipo === "cpf" || tipo === "cnpj") && normalizada === empresa) return;
    const id = `${tipo}:${normalizada}`;
    if (vistas.has(id)) return;
    vistas.add(id);
    chavesTodas.push({ tipo, chave, normalizada });
  };
  for (const c of copias) {
    if (c.chave && c.tipoChave)
      empurrar(c.tipoChave, c.chave, normalizarChavePix(c.tipoChave, c.chave));
  }
  for (const c of final?.pagamento.chaves_pix ?? [])
    empurrar(c.tipo, c.chave, normalizarChavePix(c.tipo, c.chave));
  for (const c of det?.chaves ?? []) empurrar(c.tipo, c.chave, c.normalizada);
  if (chavesTodas.length > 1) add("varias_chaves");

  // o documento anexado à despesa do texto (os arquivos "outro" lidos que vão como anexo): dá o valor quando o
  // texto não tem nenhum (B), a descrição (C) e o emitente para o cadastro (D); comprovante e nota nunca
  const lidosTodos = p.fonte
    ? []
    : p.anexosExtra.filter(
        (x) =>
          x.estado === "lido" &&
          !!x.leitura?.final &&
          !["comprovante_pagamento", "nota_ou_recibo"].includes(x.leitura.final.classe)
      );
  // anexo emitido por OUTRO CPF/CNPJ que não o do favorecido do pedido (chave PIX CPF/CNPJ ou documento do texto)
  // nunca dá valor, descrição nem cadastro: é documento de outra pessoa
  // quem recebe é a chave PIX de CPF/CNPJ; só sem ela valem os documentos escritos no texto (conferência 07/12)
  const docsDaChave = chavesTodas
    .filter((c) => c.tipo === "cpf" || c.tipo === "cnpj")
    .map((c) => c.normalizada)
    .filter((d) => !!d && d !== empresa);
  const docsFavorecido = new Set(
    docsDaChave.length > 0
      ? docsDaChave
      : [
          ...(det?.documentos ?? []).map((d) => soDigitos(d)),
          ...(det?.documentoFavorecido ? [soDigitos(det.documentoFavorecido)] : []),
        ].filter((d) => !!d && d !== empresa)
  );
  const deOutroFavorecido = (x: ItemMontagem) => {
    const d = soDigitos(x.leitura?.final?.documento.emitente?.documento ?? "");
    return docsFavorecido.size > 0 && !!d && !docsFavorecido.has(d);
  };
  const anexosDeOutro = lidosTodos.filter(deOutroFavorecido);
  const lidosAnexo = lidosTodos.filter((x) => !deOutroFavorecido(x));
  const anexosComValor = lidosAnexo.filter((x) => {
    const v = x.leitura!.final!.documento.valor_total;
    return v !== null && v > 0 && v < 10_000_000;
  });
  const valoresAnexos = [
    ...new Set(
      anexosComValor.map((x) => Math.round(x.leitura!.final!.documento.valor_total! * 100))
    ),
  ];
  const itemAnexo =
    valoresAnexos.length === 1
      ? anexosComValor[0]
      : lidosAnexo.length === 1 && valoresAnexos.length === 0
        ? lidosAnexo[0]
        : null;
  const docAnexo = itemAnexo?.leitura?.final?.documento ?? null;
  /** o documento a pagar desta despesa: o arquivo que a origina (ou a nota) ou o anexado à do texto */
  const docRef = doc ?? docAnexo;

  // favorecido (§7.5.1): escolhido aqui (o parcelamento precisa saber se há um só); os avisos saem lá embaixo
  const docsCand: Array<string | null | undefined> = [
    ...(det?.documentos ?? []),
    ...chavesTodas.filter((c) => c.tipo === "cpf" || c.tipo === "cnpj").map((c) => c.normalizada),
    doc?.emitente.documento,
    docAnexo?.emitente.documento,
  ];
  const escolha = escolherDocumento(docsCand, e.empresaCnpj);

  // valor (§7.4)
  const valoresCodigo = [
    ...new Set(
      [...copias, ...linhas]
        .map((c) => c.valor)
        .filter((v): v is number => v !== null)
        .map((v) => Math.round(v * 100))
    ),
  ];
  const valoresTexto = det ? [...new Set(det.valoresTexto.map((v) => Math.round(v * 100)))] : [];
  // parcelas escritas no texto: só na despesa que sai do texto, sem código com valor e sem boleto
  const parc =
    det && releitura && !p.fonte && valoresCodigo.length === 0 && linhas.length === 0
      ? planejarParcelas(releitura.parcelamento, {
          dataMensagem: dataMsg,
          variosFavorecidos:
            chavesTodas.length > 1 || escolha.ambiguo || det.avisos.includes("documento_ambiguo"),
          valoresTexto,
        })
      : null;
  const parcelada = parc?.tipo === "montada" ? parc : null;
  const parcelasRecusadas = parc?.tipo === "recusa";
  let valorC: number | null = null;
  if (typeof p.valorDoGasto === "number" && p.valorDoGasto > 0) {
    valorC = p.valorDoGasto;
  } else if (valoresCodigo.length === 1) {
    valorC = valoresCodigo[0];
    const diferente = valoresTexto.find((v) => v !== valorC);
    if (diferente !== undefined) {
      add("valor_texto_diferente_codigo", {
        escrito: formatarReais(diferente / 100),
        codigo: formatarReais(valorC / 100),
      });
    }
  } else if (valoresCodigo.length === 0) {
    if (parcelada) {
      valorC = parcelada.total;
      if (parcelada.aviso) add(parcelada.aviso.codigo, parcelada.aviso.params);
    } else if (parc?.tipo === "recusa") {
      add(parc.codigo, parc.params); // A COMPLETAR: nem a IA nem o anexo dão o valor
    }
  }
  let valor = valorC !== null ? valorC / 100 : null;

  // o texto (§7.4, revisão de 07/12): a IA diz QUANTO e COMO a mensagem diz; o código só aceita o valor que acha
  // escrito na mensagem. Vale para a despesa que sai do texto e para a que sai de um arquivo lido (o valor escrito no
  // texto passa na frente do valor do documento). Documento anexado só dá o valor quando a IA diz que o pedido é do
  // documento inteiro (ou não diz nada) e o texto não tem valor em dinheiro escrito.
  let documentoPodeDar = false;
  let textoBarra = false; // "parte" ou valor que não conferiu: nem o documento que origina a despesa dá o valor
  if (valor === null && valoresCodigo.length === 0 && !parcelada && !parcelasRecusadas && det) {
    const dinheiro = [...new Set(extrairValoresDinheiro(textoLote))];
    // os números escritos como dinheiro (R$, reais, centavos, "mil", extenso), um por ocorrência (§7.4, 07/12)
    const ocorrencias = dinheiroEscrito(textoLote);
    const distintos = [...new Set(ocorrencias.map((o) => o[0]))];
    const vp = p.textoFinal?.valor_pedido ?? null;
    // mais de uma chave PIX ou CPF/CNPJ E mais de um valor em dinheiro: são dois pedidos; o valor não é aceito
    // (uma segunda chave do mesmo favorecido, como o e-mail para o comprovante, com um valor só, não barra)
    const variosFavorecidos = (chavesTodas.length > 1 || escolha.ambiguo) && distintos.length > 1;
    if (vp) {
      const r0 = conferirValorPedido(textoLote, vp);
      // o valor conferido que não está escrito como dinheiro, com outro dinheiro escrito no texto: a IA pode ter
      // pego quantidade, número de nota, pedido ou placa
      const foraDoDinheiro =
        r0.tipo === "valor" &&
        !r0.dinheiro &&
        ocorrencias.some((o) => !o.includes(Math.round(r0.valor * 100)));
      const r: typeof r0 =
        r0.tipo === "valor" && (variosFavorecidos || foraDoDinheiro)
          ? { tipo: "nao_conferido", valorIA: r0.valor }
          : r0;
      if (r0.tipo === "valor" && variosFavorecidos) add("varios_favorecidos");
      if (r.tipo === "valor") {
        valor = r.valor;
        if (r.calculado)
          add("valor_calculado", { valor: formatarReais(r.valor), conta: descreverConta(vp) });
        const sobra = ocorrencias
          .filter(
            (o) => !o.includes(Math.round(r.valor * 100)) && !o.some((v) => r.numeros.includes(v))
          )
          .map((o) => o[0]);
        if (sobra.length > 0)
          add("varios_valores", {
            valores: [Math.round(r.valor * 100), ...new Set(sobra)]
              .map((v) => formatarReais(v / 100))
              .join(", "),
          });
      } else if (r.tipo === "nao_conferido") {
        textoBarra = true;
        // recusado só por serem dois pedidos: o aviso varios_favorecidos já diz o motivo
        if (!(r0.tipo === "valor" && variosFavorecidos))
          add("valor_nao_conferido", {
            valor: r.valorIA !== null ? `R$ ${formatarReais(r.valorIA)}` : "nenhum valor",
          });
      } else if (r.tipo === "parte") {
        textoBarra = true;
        const trecho = limparCurto(r.trecho ?? "", 60) || "uma parte";
        const doDocumento = p.fonte ? (doc?.valor_total ?? null) : null;
        if (doDocumento !== null)
          add("valor_parte_documento", { trecho, valor: formatarReais(doDocumento) });
        else add("valor_parte", { trecho });
      } else if (ocorrencias.length > 0) {
        // a IA não achou valor, mas o texto escreve dinheiro ("Restante 1.500,00", "800.00", "quinhentos reais",
        // "2 mil e 500"): nenhum documento (nem o que origina a despesa) passa na frente dele
        textoBarra = true;
        add("valor_no_texto");
      } else documentoPodeDar = !p.fonte && !variosFavorecidos;
    } else {
      // a IA não leu o texto (falha, cota ou legenda sem sinal de pedido): na despesa que sai de um arquivo, o
      // documento manda; na do texto, só um único valor explícito (R$, reais, rótulo com centavos) e nenhum outro
      // número no texto
      const todos = [...new Set([...dinheiro, ...valoresTexto])];
      const unico = variosFavorecidos ? null : valorUnicoSemIA(textoLote);
      if (p.fonte) {
        // a IA não leu: o documento manda, a não ser que o texto escreva outro valor em dinheiro ("Pagar R$ 500,00
        // de entrada desse orçamento"): aí A COMPLETAR
        const doDoc = doc?.valor_total != null ? Math.round(doc.valor_total * 100) : null;
        // só dinheiro explícito (R$, reais, rótulo com centavos): "Fatura do cabo 2,50" não barra a fatura
        const outro = dinheiro.filter((v) => v !== doDoc);
        if (outro.length > 0) {
          textoBarra = true;
          add("valor_nao_conferido", {
            valor: outro.map((v) => `R$ ${formatarReais(v / 100)}`).join(", "),
          });
        }
      } else if (unico !== null) valor = unico / 100;
      else if (todos.length > 1)
        add("varios_valores", { valores: todos.map((v) => formatarReais(v / 100)).join(", ") });
    }
  }
  // despesa que sai de um arquivo lido: o total dele quando o texto não deu nem barrou o valor; com o valor escrito
  // diferente do documento, o escrito fica e o resumo mostra os dois
  if (p.fonte && valoresCodigo.length === 0) {
    const doDocumento = doc?.valor_total ?? null;
    if (valor === null && !textoBarra) valor = doDocumento;
    else if (
      valor !== null &&
      doDocumento !== null &&
      Math.round(valor * 100) !== Math.round(doDocumento * 100)
    )
      add("varios_valores", {
        valores: [valor, doDocumento].map((v) => formatarReais(v)).join(", "),
      });
  }

  // com mais de um favorecido possível, nenhum documento dá o valor (o aviso documento_ambiguo já sai)
  const favorecidoClaro = docsFavorecido.size <= 1 && !escolha.ambiguo;
  // B: o total do ÚNICO documento lido do favorecido (orçamento, pedido), com aviso no grupo
  if (valor === null && documentoPodeDar) {
    if (valoresAnexos.length === 1 && favorecidoClaro) {
      valor = valoresAnexos[0] / 100;
      add("valor_do_anexo", {
        valor: formatarReais(valor),
        nome: limparCurto(itemAnexo?.arquivo?.nome ?? "", 80) || "do pedido",
      });
    } else if (valoresAnexos.length > 1) {
      add("anexos_valores_diferentes", {
        valores: valoresAnexos.map((c) => `R$ ${formatarReais(c / 100)}`).join("; "),
      });
    } else if (valoresAnexos.length === 0 && anexosDeOutro.length > 0) {
      add("anexo_outro_favorecido", {
        documento: soDigitos(anexosDeOutro[0].leitura?.final?.documento.emitente?.documento ?? ""),
      });
    }
  }
  // C (regra do dono, 04/12): a nota fiscal ou o recibo emitido pelo CPF/CNPJ da ÚNICA chave PIX do pedido, sem outro
  // documento no texto, anexo de outra pessoa, arquivo sem leitura no lote nem duas notas com valores diferentes
  const chaveDoc =
    chavesTodas.length === 1 && (chavesTodas[0].tipo === "cpf" || chavesTodas[0].tipo === "cnpj")
      ? chavesTodas[0].normalizada
      : null;
  const outroDocNoTexto = (det?.documentos ?? [])
    .map((d) => soDigitos(d))
    .some((d) => !!d && d !== empresa && d !== chaveDoc);
  if (
    valor === null &&
    documentoPodeDar &&
    chaveDoc &&
    !outroDocNoTexto &&
    !escolha.ambiguo &&
    valoresAnexos.length === 0 &&
    anexosDeOutro.length === 0 &&
    !e.itens.some((i) => i.tipo === "arquivo" && i.estado !== "lido")
  ) {
    const daChave = p.notas.filter(
      (n) =>
        n.valor !== null &&
        n.valor > 0 &&
        n.valor < 10_000_000 &&
        soDigitos(n.emitente_documento ?? "") === chaveDoc
    );
    const valoresDaChave = [...new Set(daChave.map((n) => Math.round(n.valor! * 100)))];
    const deOutraPessoa = p.notas.some(
      (n) =>
        !!soDigitos(n.emitente_documento ?? "") &&
        soDigitos(n.emitente_documento ?? "") !== chaveDoc
    );
    if (valoresDaChave.length === 1 && !deOutraPessoa) {
      valor = valoresDaChave[0] / 100;
      add("valor_da_nota", {
        valor: formatarReais(valor),
        documento: daChave.every((n) => n.tipo === "recibo") ? "do recibo" : "da nota fiscal",
      });
    }
  }
  if (valor !== null && !(valor > 0 && valor < 10_000_000)) valor = null;
  // A COMPLETAR sempre com o motivo no grupo (revisão de 07/12)
  if (valor === null) {
    const docFonte = soDigitos(doc?.emitente?.documento ?? "");
    const deOutraEmpresa = p.fonte
      ? p.anexosExtra.find((x) => {
          const d = x.leitura?.final?.documento;
          const emitente = soDigitos(d?.emitente?.documento ?? "");
          return (
            x.estado === "lido" &&
            !!d?.valor_total &&
            !!emitente &&
            !!docFonte &&
            emitente !== docFonte
          );
        })
      : undefined;
    if (deOutraEmpresa)
      add("anexo_outro_favorecido", {
        documento: soDigitos(deOutraEmpresa.leitura?.final?.documento.emitente?.documento ?? ""),
      });
    if (copias.length > 0 && copias.every((c) => c.valor === null)) add("pix_sem_valor");
    if (!avisos.some((a) => NO_GRUPO.has(a.codigo))) add("valor_a_completar");
  }
  // a nota ou o recibo anexado confere o valor: nem uma delas nem a soma igual → aviso no grupo (o valor não muda)
  const valoresNotas = p.notas
    .map((n) => n.valor)
    .filter((v): v is number => v !== null && v > 0)
    .map((v) => Math.round(v * 100));
  // uma duplicata (vencimento) da nota com o mesmo valor também confere: o boleto de uma parcela da nota
  const parcelasDasNotas = p.notas.flatMap((n) =>
    (n.documento?.vencimentos ?? [])
      .map((v) => v.valor)
      .filter((v): v is number => typeof v === "number" && v > 0)
      .map((v) => Math.round(v * 100))
  );
  if (valor !== null && valoresNotas.length > 0) {
    const c = Math.round(valor * 100);
    if (
      !valoresNotas.includes(c) &&
      !parcelasDasNotas.includes(c) &&
      valoresNotas.reduce((s, v) => s + v, 0) !== c
    )
      add("nota_valor_diferente", {
        nota: valoresNotas.map((v) => formatarReais(v / 100)).join(" + R$ "),
        valor: formatarReais(valor),
      });
  }
  const faltando: string[] = [];
  if (valor === null) faltando.push("valor");
  const valorFinal = valor ?? 0;
  if (e.valorAlerta !== null && valorFinal >= e.valorAlerta)
    add("valor_alto", { limite: formatarReais(e.valorAlerta) });

  // forma de pagamento
  const temPix = copias.length > 0 || chavesTodas.length > 0;
  const temBoleto = linhas.length > 0 || doc?.tipo === "boleto";
  let forma: string | null = null;
  if (temPix && temBoleto) add("pix_e_boleto");
  else if (temPix) forma = "pix";
  else if (temBoleto) forma = "boleto";
  else {
    const lida = doc?.forma_pagamento ?? p.textoFinal?.documento.forma_pagamento ?? null;
    forma =
      lida && ["pix", "boleto", "cartao", "dinheiro", "transferencia"].includes(lida) ? lida : null;
  }

  // vencimento
  // data que a IA leu do TEXTO: sem o ano escrito no texto, o dia/mês ganha o ano ancorado na mensagem; a que no
  // texto só existe como fração (3/4) ou contagem (2/3) não vale (a do arquivo fica como está)
  const vencIATexto = (completo && !p.fonte ? (p.textoFinal?.documento.vencimentos ?? []) : [])
    .filter((v) => !dataDaIAEhFracaoOuContagem(v.data, textoLote))
    .map((v) => ({ ...v, data: ancorarDataDaIA(v.data, textoLote, dataMsg) }))
    .sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
  const vencIA = [...(doc?.vencimentos ?? []), ...vencIATexto];
  // a 1ª parcela só na despesa montada como parcelada; fora disso a ordem de antes (código, leitor, IA)
  let vencimento: string | null =
    final?.pagamento.linha?.vencimento ??
    (parcelada ? parcelada.primeiraData : null) ??
    (det ? (det.vencimento ?? releitura?.vencimento ?? null) : null) ??
    vencIA[0]?.data ??
    null;
  if (vencIA.length > 1 && !parcelada) add("varios_vencimentos", { n: String(vencIA.length) });
  let vencimentoPadrao: string | null = null;
  if (!vencimento) {
    vencimento = dataMsg;
    vencimentoPadrao = dataMsg;
    faltando.push("vencimento");
  }

  // fornecedor (§7.5.1)
  if (escolha.ambiguo) add("documento_ambiguo");
  const cas = casarFornecedor(
    escolha.documento,
    chavesTodas.map((c) => c.normalizada),
    e.fornecedores
  );
  for (const a of cas.avisos) add(a);
  const fornecedor = cas.fornecedor;
  const nomeFavorecido =
    limparCurto(
      (completo ? det?.nome : null) ??
        copias[0]?.nome ??
        doc?.emitente.nome ??
        p.textoFinal?.documento.emitente.nome ??
        "",
      200
    ) || null;
  if (!fornecedor) faltando.push("fornecedor");

  // D: favorecido fora do cadastro, com CPF/CNPJ válido, um nome e um favorecido só → a RPC cadastra (ou acha) e liga
  let fornecedorNovo: FornecedorNovo | null = null;
  if (
    !fornecedor &&
    cas.avisos.length === 0 &&
    !escolha.ambiguo &&
    documentoValido(escolha.documento) &&
    chavesTodas.length <= 1
  ) {
    const doFavorecido = (d: string | null | undefined) => !d || soDigitos(d) === escolha.documento;
    const emit = docRef?.emitente ?? null;
    const doDocumento = emit && doFavorecido(emit.documento) ? nomeParaCadastro(emit.nome) : null;
    const iaTexto = completo ? (p.textoFinal?.documento.emitente ?? null) : null;
    const nome =
      doDocumento ??
      (iaTexto && doFavorecido(iaTexto.documento) ? nomeParaCadastro(iaTexto.nome) : null) ??
      (completo ? nomeParaCadastro(det?.nome) : null);
    if (nome) {
      const chave = chavesTodas[0] ?? null;
      let origem = "do pedido enviado";
      if (doDocumento && docRef) {
        const r = rotuloDoDocumento(docRef, [
          (docRef === doc ? p.fonte : itemAnexo)?.arquivo?.nome,
          (docRef === doc ? final : itemAnexo?.leitura?.final)?.descricao_curta,
        ]);
        const numero = numeroDoDocumento(docRef);
        const nomeDoc = r.nome === "NF" ? "NF" : r.nome.toLowerCase();
        origem = `${r.feminino ? "da" : "do"} ${nomeDoc}${numero ? ` nº ${numero}` : ""} ${r.feminino ? "enviada" : "enviado"}`;
      }
      fornecedorNovo = {
        documento: escolha.documento,
        nome,
        endereco: doDocumento ? limparCurto(emit?.endereco ?? "", 300) || null : null,
        dados_bancarios: chave ? `PIX (${ROTULO_CHAVE[chave.tipo]}): ${chave.chave}` : null,
        observacoes: `Cadastrado pelo agente de Despesas (WhatsApp) em ${dataBR(dataBrasilia(e.agora))}, a partir ${origem} no grupo.`,
      };
    }
  }
  /** o nome que vai na despesa e no resumo: o do cadastro, o do fornecedor a cadastrar ou o do favorecido */
  const nomeDaDespesa = fornecedor ? fornecedor.nome : (fornecedorNovo?.nome ?? nomeFavorecido);
  if (
    fornecedor &&
    chaveDiferenteDoCadastro(
      fornecedor,
      cas.porDocumento,
      chavesTodas.map((c) => c.normalizada)
    )
  ) {
    add("chave_diferente_cadastro", { fornecedor: fornecedor.nome });
  }

  // projeto (§7.5.2)
  const proj = casarProjeto(e.projetos, e.textoLote, [
    final?.projeto_citado,
    p.textoFinal?.projeto_citado,
  ]);
  if (proj.ambiguos.length > 1) add("projeto_ambiguo", { nomes: proj.ambiguos.join(", ") });
  if (!proj.projeto) faltando.push("projeto");

  // sinais do texto
  if (releitura?.contaNova) add("conta_nova", { trecho: releitura.contaNova });
  if (releitura?.pressao) add("pressao", { trecho: releitura.pressao });
  if (p.textoDizPago) add("texto_diz_pago");
  if (p.iaNaoLeu) add("ia_nao_leu");
  if (p.variosDocumentos > 1) add("texto_com_varios_documentos", { n: String(p.variosDocumentos) });
  const atraso = e.agora.getTime() - new Date(e.primeiraMensagemEm).getTime();
  if (atraso > 6 * 3600000) {
    const hm = dataHoraBrasilia(e.primeiraMensagemEm);
    add("pedido_atrasado", { data_hora: `${dataBR(hm.data)} ${hm.hora}` });
  }

  // nota fiscal anexada nesta despesa (D6a ou D15): chave e número só com exatamente uma nota fiscal
  const notasFiscais = [
    ...p.notas.filter((n) => n.tipo === "nota_fiscal"),
    ...(p.ehNota && doc && tipoDoDocumento(doc) === "nota_fiscal" && p.fonte
      ? [{ chave_nfe: doc.chave, documento: doc } as unknown as DocumentoPlano]
      : []),
  ];
  let chaveNfe: string | null = null;
  let numeroDoc: string | null = null;
  if (notasFiscais.length === 1) {
    const nd = notasFiscais[0].documento;
    chaveNfe = nd.chave ?? null;
    numeroDoc = ["nfe", "nfce", "nfse", "cupom"].includes(nd.tipo)
      ? limparCurto(nd.numero ?? "", 60) || null
      : null;
  }

  // descrição (§7.6)
  const primeiraChave = chavesTodas[0] ?? null;
  const copiaBruta = copias[0]?.bruto ?? null;
  const linhaTexto = linhaDoTexto ? (det!.linhaDigitavel as { bruto: string }).bruto : null;
  // C: nunca nome de arquivo, rótulo, chave, documento, o projeto ou só o nome do favorecido como descrição
  const naoContam = new Set<string>([
    ...palavras(proj.projeto?.nome),
    ...palavras(proj.projeto?.titulo),
    ...palavras(fornecedor?.nome),
    ...palavras(fornecedorNovo?.nome),
    ...palavras(nomeFavorecido),
    ...palavras(docRef?.emitente.nome),
    ...palavras(p.textoFinal?.documento.emitente.nome),
  ]);
  const ctxDescricao = {
    nomesArquivos: e.itens.map((i) => i.arquivo?.nome ?? "").filter(Boolean),
    naoContam,
  };
  const curtaDoc = descricaoQueDescreve(final?.descricao_curta, ctxDescricao);
  const curtaTexto = descricaoQueDescreve(p.textoFinal?.descricao_curta, ctxDescricao);
  const curta = tirarDadosDePagamento(curtaDoc ?? curtaTexto);
  const docDesc = descricaoDoDocumento(docRef, [
    (docRef === doc ? p.fonte : itemAnexo)?.arquivo?.nome,
    (docRef === doc ? final : itemAnexo?.leitura?.final)?.descricao_curta,
  ]);
  // a única despesa do lote: o que o texto diz vem na frente e o documento completa ("Garantia da proposta Vila
  // Exemplo - SP · Seguro Empresarial Exemplo")
  const doTexto = p.usarLegenda
    ? tirarDadosDePagamento(
        curtaTexto ?? descricaoQueDescreve(legendaDoTexto(textoLote), ctxDescricao)
      )
    : "";
  const complemento = tirarDadosDePagamento(curtaDoc) || docDesc;
  const jaDito = (a: string, b: string) => {
    const n = (s: string) =>
      semAcento(s)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
    return n(a).includes(n(b)) || n(b).includes(n(a));
  };
  let base: string;
  if (doTexto)
    base = complemento && !jaDito(doTexto, complemento) ? `${doTexto} · ${complemento}` : doTexto;
  else if (curta) base = curta;
  else if (docDesc) base = docDesc;
  else if (p.ehNota && doc?.emitente.nome)
    base = `Nota fiscal - ${tirarDadosDePagamento(doc.emitente.nome)}`;
  else if (forma === "pix" && nomeDaDespesa) base = `PIX - ${tirarDadosDePagamento(nomeDaDespesa)}`;
  else if (forma === "boleto" && nomeDaDespesa)
    base = `Boleto - ${tirarDadosDePagamento(nomeDaDespesa)}`;
  else base = "Pedido de pagamento (WhatsApp)";
  base = base.slice(0, 120);
  let sufixo = "";
  if (primeiraChave) sufixo = ` · PIX ${primeiraChave.chave}`;
  else if (linhaTexto) sufixo = ` · Boleto ${linhaTexto}`;
  else if (copiaBruta) sufixo = ` · PIX copia e cola: ${copiaBruta}`;
  const contaNova = avisos.some((a) => a.codigo === "conta_nova");
  const prefixo = (valor === null ? "A COMPLETAR — " : "") + (contaNova ? "[CHAVE NOVA] " : "");
  // parcelas antes do sufixo; o que passa de 600 sai da base, nunca das parcelas nem do sufixo.
  // Só quando nem a base de 1 caractere cabe (dezenas de parcelas e sufixo enorme) o trecho fica de fora:
  // as parcelas continuam no resumo e o texto original nas observações.
  let trechoParcelas = parcelada
    ? " · Parcelas: " +
      parcelada.parcelas
        .map((x) => `R$ ${formatarReais(x.centavos / 100)} em ${dataBR(x.data)}`)
        .join("; ")
    : "";
  if (prefixo.length + 1 + trechoParcelas.length + sufixo.length > 600) trechoParcelas = "";
  const sobra = 600 - prefixo.length - trechoParcelas.length - sufixo.length;
  const descricao = prefixo + base.slice(0, Math.max(1, sobra)).trimEnd() + trechoParcelas + sufixo;

  // observações (§7.7)
  const hm = dataHoraBrasilia(e.agora);
  const livre = `Lançada pelo agente de Despesas (WhatsApp) em ${dataBR(hm.data)} ${hm.hora}, a partir da mensagem de ${limparCurto(e.remetente.nome, 80)}.`;
  const pagamento: DadosPagamento = {
    chaves: chavesTodas.map((c) => ({ tipo: c.tipo, chave: c.chave })),
    copiaECola: copiaBruta,
    linhaDigitavel: linhas[0]?.bruto ?? null,
    recebedor:
      copias[0] && (copias[0].nome || copias[0].cidade)
        ? `${copias[0].nome ?? ""} — ${copias[0].cidade ?? ""}`
        : null,
  };
  const observacoes = montarObservacoes(
    livre,
    pagamento,
    textoLote || "(mensagem sem texto)"
  ).slice(0, 12000);

  // anexos
  const anexos: DespesaPlano["p_anexos"] = [];
  const itensAnexados: number[] = [];
  const nomeArq = (i: ItemMontagem, padrao: string) =>
    limparCurto(i.arquivo?.nome ?? "", 200) || padrao;
  if (p.fonte && !p.ehNota && p.fonte.arquivo) {
    anexos.push({
      item: p.fonte.indice,
      ref: p.fonte.arquivo.ref,
      nome: nomeArq(p.fonte, "Documento do pedido (WhatsApp)"),
      tipo: "documento",
    });
    itensAnexados.push(p.fonte.indice);
  }
  for (const x of p.anexosExtra) {
    if (!x.arquivo) continue;
    anexos.push({
      item: x.indice,
      ref: x.arquivo.ref,
      nome: nomeArq(x, "Documento do pedido (WhatsApp)"),
      tipo: "documento",
    });
    itensAnexados.push(x.indice);
  }

  // marcas e duplicidade
  const sha = [
    ...anexos.map((a) => e.itens.find((i) => i.indice === a.item)?.arquivo?.sha256 ?? ""),
    ...(p.ehNota && p.fonte?.arquivo ? [p.fonte.arquivo.sha256] : []),
    ...p.notas.map((n) => n.arquivo_sha256),
  ].filter(Boolean);
  const copiaSha = copiaBruta ? await sha256Hex(copiaBruta) : null;
  const linhaDigitos = linhas[0]?.digitos ?? null;
  const marcas: MarcasDespesa = {
    documento_favorecido: escolha.documento,
    chaves_pix: chavesTodas.map((c) => c.normalizada),
    linha_digitavel: linhaDigitos,
    copia_e_cola_sha256: copiaSha,
    arquivos_sha256: [...new Set(sha)],
    valor_lido: valor,
    faltando: [...faltando],
    vencimento_padrao: vencimentoPadrao,
  };
  if (p.ehNota)
    marcas.documento_favorecido =
      escolha.documento ?? soDigitos(doc?.emitente.documento ?? "") ?? null;
  for (const a of avaliarDuplicidade(
    {
      valor: valorFinal,
      arquivos_sha256: marcas.arquivos_sha256,
      linha_digitavel: linhaDigitos,
      copia_e_cola_sha256: copiaSha,
      chave_nfe: chaveNfe,
      chaves_pix: marcas.chaves_pix,
    },
    e.historico,
    { agora: e.agora, loteId: e.loteId, remetenteHash: e.remetente.hash }
  )) {
    if (!avisos.some((x) => x.codigo === a.codigo)) avisos.push(a);
  }

  const todosAnexos = [
    ...anexos.map((a) => ({ nome: a.nome, tipo: a.tipo })),
    ...p.notas.map((n) => ({ nome: n.arquivo_nome, tipo: n.tipo })),
  ];
  return {
    indice: p.indice,
    origem: p.origem,
    p_despesa: {
      valor: valorFinal,
      data: dataMsg,
      data_vencimento: vencimento,
      descricao,
      projeto_id: proj.projeto?.id ?? null,
      projeto_nome: proj.projeto?.nome ?? null,
      fornecedor_id: fornecedor?.id ?? null,
      fornecedor_nome: nomeDaDespesa,
      forma_pagamento: forma,
      numero_documento: numeroDoc,
      chave_nfe: chaveNfe,
      observacoes,
    },
    p_anexos: anexos,
    p_marcas: marcas,
    itens_anexados: itensAnexados,
    fornecedor_novo: fornecedorNovo,
    resumo: {
      indice: p.indice,
      origem: p.origem,
      transacao_id: null,
      valor: valorFinal,
      a_completar: valor === null,
      descricao,
      fornecedor: { nome: nomeDaDespesa, cadastrado: !!fornecedor, criado_agora: false },
      projeto: proj.projeto ? { nome: proj.projeto.nome } : null,
      data_vencimento: vencimento,
      vencimento_informado: vencimentoPadrao === null,
      ...(parcelada
        ? {
            parcelas: parcelada.parcelas.map((x) => ({ valor: x.centavos / 100, data: x.data })),
          }
        : {}),
      forma_pagamento: forma,
      pagamento: {
        chaves_pix: pagamento.chaves,
        copia_e_cola: !!copiaBruta,
        linha_digitavel: !!pagamento.linhaDigitavel,
      },
      anexos: todosAnexos,
      faltando,
      avisos,
    },
  };
}

// ------------------------------------------------------------------ nota fiscal de D6 / D15

function planoDeNota(i: ItemMontagem): DocumentoPlano {
  const d = i.leitura!.final!.documento;
  return {
    indice: i.indice,
    tipo: tipoDoDocumento(d),
    arquivo_ref: i.arquivo!.ref,
    arquivo_nome:
      limparCurto(i.arquivo!.nome ?? "", 200) ||
      (tipoDoDocumento(d) === "nota_fiscal" ? "Nota fiscal (WhatsApp)" : "Recibo (WhatsApp)"),
    arquivo_sha256: i.arquivo!.sha256,
    valor: d.valor_total,
    emitente_nome: d.emitente.nome,
    emitente_documento: d.emitente.documento ? soDigitos(d.emitente.documento) : null,
    data_emissao: d.data_emissao,
    chave_nfe: d.chave,
    documento: d,
    despesa_indice: null,
    sozinho: false,
  };
}

/**
 * 0191 (§7.15): o documento a pagar (→ `boleto`) ou o comprovante do fundo fixo que não virou anexo de um gasto lançado
 * fica aguardando uma pessoa. Valor, emitente e data como o casamento do fundo fixo os lê: o valor do documento (no
 * boleto sem valor lido, o da linha digitável); no comprovante, o emitente é quem recebeu (o favorecido) e a data é a
 * do pagamento.
 */
function planoRetido(i: ItemMontagem, tipo: "boleto" | "comprovante"): DocumentoPlano {
  const final = i.leitura!.final!;
  const d = final.documento;
  const reais = (v: unknown) =>
    typeof v === "number" && v > 0 && v < 10_000_000 ? Math.round(v * 100) / 100 : null;
  const valor =
    reais(d.valor_total) ?? (tipo === "boleto" ? reais(final.pagamento?.linha?.valor) : null);
  return {
    indice: i.indice,
    tipo,
    arquivo_ref: i.arquivo!.ref,
    arquivo_nome:
      limparCurto(i.arquivo!.nome ?? "", 200) ||
      (tipo === "boleto" ? "Boleto (WhatsApp)" : "Comprovante (WhatsApp)"),
    arquivo_sha256: i.arquivo!.sha256,
    valor,
    emitente_nome: d.emitente.nome,
    emitente_documento: d.emitente.documento ? soDigitos(d.emitente.documento) : null,
    data_emissao: d.data_emissao,
    // (boleto e comprovante não têm chave de NF-e)
    chave_nfe: null,
    documento: d,
    despesa_indice: null,
    sozinho: false,
    retido_fundo: true,
  };
}

/** D15: a despesa nova que nasce de uma nota fiscal sem despesa que case (sem a nota em `p_anexos`). */
export function montarDespesaDeNota(
  e: EntradaMontagem,
  nota: DocumentoPlano,
  indice: number,
  /** `PlanoLote.texto_diz_pago` do lote (§7.3, item 1) */
  textoDizPago: boolean
): Promise<DespesaPlano> {
  const item = e.itens.find((i) => i.indice === nota.indice)!;
  return construirDespesa(e, {
    indice,
    origem: "nota_fiscal",
    fonte: item,
    ehNota: true,
    textoModo: "so_projeto",
    det: null,
    textoFinal: null,
    iaNaoLeu: false,
    anexosExtra: [],
    notas: [],
    textoDizPago,
    variosDocumentos: 0,
  });
}

// ------------------------------------------------------------------ o lote

const ARQUIVO_RECUSA_MOTIVOS = [
  "formato",
  "tamanho",
  "download",
  "arquivos_demais",
  "arquivo_diferente",
];

export async function montarLote(e: EntradaMontagem): Promise<PlanoLote> {
  const avisosLote: Aviso[] = [];
  if (e.textoCortado) avisosLote.push(criarAviso("texto_cortado"));
  if (e.mensagensRepetidas > 0)
    avisosLote.push(criarAviso("mensagem_ja_processada", { n: String(e.mensagensRepetidas) }));

  const item0 = e.itens.find((i) => i.indice === 0 && i.tipo === "texto") ?? null;
  const arquivos = e.itens.filter((i) => i.tipo === "arquivo");
  const A: ItemMontagem[] = [];
  const N: ItemMontagem[] = [];
  const C: ItemMontagem[] = [];
  const O: ItemMontagem[] = [];
  const Onl: ItemMontagem[] = []; // arquivos que a IA não leu (viram O com ia_nao_leu)
  let recusados = 0;
  const classesFinais: PlanoLote["classes_finais"] = [];
  for (const i of arquivos) {
    if (i.estado === "recusado") {
      recusados++;
      const motivo = ARQUIVO_RECUSA_MOTIVOS.includes(i.motivo ?? "")
        ? (i.motivo as string)
        : "formato";
      avisosLote.push(
        criarAviso("arquivo_recusado", { rotulo: rotuloMime(i.arquivo?.mime ?? ""), motivo })
      );
      continue;
    }
    if (i.estado === "nao_lido") {
      O.push(i);
      Onl.push(i);
      continue;
    }
    const classe = i.leitura?.final?.classe;
    if (i.estado !== "lido" || !classe) continue;
    if (classe === "documento_a_pagar") A.push(i);
    else if (classe === "nota_ou_recibo") N.push(i);
    else if (classe === "comprovante_pagamento") C.push(i);
    else O.push(i);
  }
  const audios = e.itens.filter((i) => i.tipo === "audio");
  if (audios.length > 0) avisosLote.push(criarAviso("audio_nao_lido"));

  // item 0
  const ignorar = e.empresaCnpj ? [e.empresaCnpj] : [];
  const det0: PedidoLido | null = item0
    ? (item0.leitura?.deterministico ??
      lerPedidoTexto(e.textoLote ?? "", { documentosIgnorados: ignorar }))
    : null;
  let P = false;
  let Pd = false;
  let Tc = false;
  let textoConversa = false;
  let textoNaoLidoComSinal = false;
  if (item0) {
    if (item0.estado === "sem_sinal")
      textoConversa = recusados === 0; // com itens recusados vale "formato"
    else if (item0.estado === "lido" && det0 && !det0.sinal) {
      // legenda lida só porque veio com arquivo: ajuda a despesa do documento e pode dizer que já foi pago, mas
      // nunca vira pedido sozinha
      if (item0.leitura?.final?.classe === "comprovante_pagamento") Tc = true;
      else textoConversa = recusados === 0;
    } else if (item0.estado === "lido") {
      const c = item0.leitura?.final?.classe;
      if (c === "pedido_em_texto") P = true;
      else if (c === "comprovante_pagamento") Tc = true;
      else textoConversa = true;
    } else if (item0.estado === "nao_lido") {
      const achou =
        !!det0 && (det0.valor !== null || !!det0.copiaECola?.ok || !!det0.linhaDigitavel?.ok);
      if (achou) Pd = true;
      else if (det0?.sinal) textoNaoLidoComSinal = true;
    }
  }
  // só uma chave PIX ou um CPF/CNPJ, sem valor, sem descrição e sem arquivo (alguém completa um pedido já lançado): não
  // é pedido novo; a despesa A COMPLETAR de R$ 0 duplicava a de antes (08 e 09/12)
  if (
    P &&
    arquivos.length === 0 &&
    soChaveSemPedido(e.textoLote, det0, item0?.leitura?.final ?? null)
  ) {
    P = false;
    textoConversa = true;
  }
  const despesasPedidoTexto = P || Pd;
  const textoFinal = item0?.leitura?.final ?? null;
  const textoDizPago = Tc && A.length > 0;

  if (e.fundoFixo)
    return montarFundoFixo(e, e.fundoFixo, {
      item0,
      arquivos,
      A,
      N,
      C,
      O,
      Onl,
      audios,
      recusados,
      avisosLote,
      det0,
      Tc,
      P,
      Pd,
      textoFinal,
      textoConversa,
      textoNaoLidoComSinal,
    });

  const apagar: number[] = [];
  const despesas: DespesaPlano[] = [];
  const paramsDespesa: ParamsDespesa[] = [];
  const construir = async (p: ParamsDespesa) => {
    paramsDespesa.push(p);
    return construirDespesa(e, p);
  };
  const documentos: DocumentoPlano[] = [];
  let usouTexto = false;

  if (Tc && A.length === 0) {
    for (const i of [...O, ...C]) apagar.push(i.indice);
  } else {
    // despesas de pedido: o mesmo valor do mesmo emitente (apólice e o boleto dela) é uma despesa só (09/12)
    const { principais, juntos } = juntarMesmoDocumento(A);
    const fontes = principais.slice(0, 5);
    const anexosParaUma = (despesasCount: number) => (despesasCount === 1 ? O : []);
    if (fontes.length > 0) {
      const um = fontes.length === 1;
      const total = fontes.length;
      for (let k = 0; k < fontes.length; k++) {
        despesas.push(
          await construir({
            indice: k,
            origem: "pedido",
            fonte: fontes[k],
            ehNota: false,
            textoModo: um && !textoDizPago ? "completo" : um ? "so_projeto" : "so_projeto",
            det: det0,
            textoFinal,
            iaNaoLeu: anexosParaUma(total).some((x) => Onl.includes(x)),
            anexosExtra: [...(juntos.get(fontes[k].indice) ?? []), ...anexosParaUma(total)],
            notas: [],
            textoDizPago,
            variosDocumentos: um ? 0 : total,
            usarLegenda: um && !textoDizPago,
          })
        );
      }
      usouTexto = true;
    } else if (despesasPedidoTexto) {
      despesas.push(
        await construir({
          indice: 0,
          origem: "pedido",
          fonte: null,
          ehNota: false,
          textoModo: "completo",
          det: det0,
          textoFinal,
          iaNaoLeu: Pd || anexosParaUma(1).some((x) => Onl.includes(x)),
          anexosExtra: anexosParaUma(1),
          notas: [],
          textoDizPago: false,
          variosDocumentos: 0,
        })
      );
      usouTexto = true;
    }
    // O sem despesa única: apagados
    const anexadosO = new Set(despesas.flatMap((d) => d.itens_anexados));
    for (const i of O) {
      if (anexadosO.has(i.indice)) continue;
      apagar.push(i.indice);
      if (despesas.length > 1)
        avisosLote.push(criarAviso("arquivo_sem_despesa", { nome: i.arquivo?.nome ?? "arquivo" }));
    }
    for (const i of C) apagar.push(i.indice);
  }
  void usouTexto;

  // notas e recibos
  for (const i of N) {
    const nota = planoDeNota(i);
    if (despesas.length === 0) nota.sozinho = true;
    else if (despesas.length === 1) nota.despesa_indice = despesas[0].indice;
    else {
      const idx = escolherDespesaPorValor(
        despesas.map((d) => d.p_despesa.valor),
        nota.valor
      );
      nota.despesa_indice = idx === null ? null : despesas[idx].indice;
    }
    documentos.push(nota);
  }
  // as despesas que recebem nota ganham o documento e, com uma só nota fiscal, chave e número
  for (let k = 0; k < despesas.length; k++) {
    const suas = documentos.filter((n) => n.despesa_indice === despesas[k].indice);
    if (suas.length === 0) continue;
    paramsDespesa[k] = { ...paramsDespesa[k], notas: suas };
    despesas[k] = await construirDespesa(e, paramsDespesa[k]);
  }

  // duplicidade entre despesas do mesmo lote (mesmo documento)
  for (let a = 0; a < despesas.length; a++) {
    for (let b = a + 1; b < despesas.length; b++) {
      const x = despesas[a].p_marcas;
      const y = despesas[b].p_marcas;
      const igual =
        x.arquivos_sha256.some((h) => y.arquivos_sha256.includes(h)) ||
        (!!x.linha_digitavel && x.linha_digitavel === y.linha_digitavel) ||
        (!!x.copia_e_cola_sha256 && x.copia_e_cola_sha256 === y.copia_e_cola_sha256) ||
        (!!despesas[a].p_despesa.chave_nfe &&
          despesas[a].p_despesa.chave_nfe === despesas[b].p_despesa.chave_nfe);
      if (
        igual &&
        !despesas[b].resumo.avisos.some((v) => v.codigo === "possivel_duplicada_documento")
      ) {
        despesas[b].resumo.avisos.push(
          aviso(
            "possivel_duplicada_documento",
            `Possível duplicada: o mesmo documento já está na despesa de R$ ${formatarReais(despesas[a].p_despesa.valor)}, lançada em ${dataBR(despesas[a].p_despesa.data)}.`,
            true,
            null
          )
        );
      }
    }
  }

  // classes finais (T19): o que não virou anexo nem documento
  const anexados = new Set(despesas.flatMap((d) => d.itens_anexados));
  const docsItens = new Set(documentos.map((d) => d.indice));
  for (const i of arquivos) {
    const c = i.leitura?.final?.classe;
    if (
      i.estado === "lido" &&
      c &&
      ["comprovante_pagamento", "conversa", "outro"].includes(c) &&
      !anexados.has(i.indice) &&
      !docsItens.has(i.indice)
    ) {
      classesFinais.push({ indice: i.indice, classe: c });
    }
  }
  if (
    item0 &&
    item0.estado === "lido" &&
    textoFinal &&
    ["comprovante_pagamento", "conversa"].includes(textoFinal.classe)
  ) {
    classesFinais.push({ indice: 0, classe: textoFinal.classe });
  }

  // resultado base
  const naoLidoArquivo = Onl.length > 0 && despesas.length === 0;
  let base: PlanoLote["base"];
  if (despesas.length > 0) base = { resultado: "lancada", motivo_ignorada: null };
  else if (documentos.some((d) => !d.sozinho && d.despesa_indice === null))
    base = { resultado: "aguardando", motivo_ignorada: null };
  else if (textoNaoLidoComSinal || naoLidoArquivo)
    base = { resultado: "nao_lido", motivo_ignorada: null };
  else {
    const temComprovante = C.length > 0 || (Tc && A.length === 0);
    const temSemPedido = O.some((i) => !Onl.includes(i));
    let motivo: Motivo = "conversa";
    if (temComprovante) motivo = "comprovante";
    else if (temSemPedido) motivo = "sem_pedido";
    else if (audios.length > 0) motivo = "audio";
    else if (textoConversa) motivo = "conversa";
    else if (recusados > 0) motivo = "formato";
    base = { resultado: "ignorada", motivo_ignorada: motivo };
  }

  return {
    despesas,
    documentos,
    avisos_lote: avisosLote,
    apagar_itens: [...new Set(apagar)].filter((i) => !anexados.has(i) && !docsItens.has(i)),
    classes_finais: classesFinais,
    proximo_indice: despesas.length,
    base,
    nao_lido_ia: Onl.length > 0 || Pd || textoNaoLidoComSinal,
    texto_diz_pago: Tc,
  };
}

// ------------------------------------------------------------------ ajudantes do lote (revisão de 15/12)

/**
 * Texto só com chave PIX ou CPF/CNPJ, sem valor, sem descrição e sem nome: alguém completando um pedido já lançado
 * (08/12: a mesma chave de uma despesa de minutos antes; 09/12: a chave de um pedido do colega). Não vira despesa.
 */
export function soChaveSemPedido(
  texto: string | null,
  det: PedidoLido | null,
  final: LeituraFinal | null
): boolean {
  if (!det) return false;
  if (det.chaves.length === 0 && det.documentos.length === 0) return false;
  if (det.valoresTexto.length > 0 || det.copiaECola?.ok || det.linhaDigitavel?.ok) return false;
  if (final?.valor_pedido?.valor != null) return false;
  if (dinheiroEscrito(texto ?? "").length > 0) return false;
  // sem as chaves e os CPF/CNPJ, sobra número ("Pix cpf ... 150"): pode ser o valor sem R$; segue como pedido
  if (/\d{2,}/.test(tirarDadosDePagamento(texto ?? ""))) return false;
  const naoContam = new Set([...palavras(final?.documento.emitente.nome), ...palavras(det.nome)]);
  if (descricaoQueDescreve(final?.descricao_curta, { nomesArquivos: [], naoContam })) return false;
  return !String(texto ?? "")
    .split(/\r?\n/)
    .some((l) => linhaDescreve(semDadosDaLinha(l.replace(/[*_~]/g, " "))));
}

/** O documento tem código de pagamento (linha digitável ou PIX copia e cola)? Devolve o código. */
function codigoDePagamento(i: ItemMontagem): string | null {
  const p = i.leitura?.final?.pagamento;
  return p?.linha?.digitos ?? p?.copia?.bruto ?? null;
}

function mesmoEmitente(a: ItemMontagem, b: ItemMontagem): boolean {
  const ea = a.leitura?.final?.documento.emitente;
  const eb = b.leitura?.final?.documento.emitente;
  const da = soDigitos(ea?.documento ?? "");
  const db = soDigitos(eb?.documento ?? "");
  if (da && db) return da === db;
  return nomesParecidos(ea?.nome, eb?.nome);
}

const ehCobranca = (x: ItemMontagem) =>
  !!codigoDePagamento(x) || x.leitura?.final?.documento.tipo === "boleto";
const ehBoleto = (x: ItemMontagem) => x.leitura?.final?.documento.tipo === "boleto";

/**
 * Dois arquivos do mesmo valor e do mesmo emitente são o MESMO pagamento? Sim quando têm o mesmo código de pagamento
 * (a mesma conta duas vezes), quando são o documento e a cobrança dele (apólice + boleto, fatura com a linha + boleto
 * cuja linha não foi lida) ou quando são dois documentos sem código que não se diferenciam pelo número nem pelo
 * vencimento (a foto e o PDF da mesma fatura). Não: códigos diferentes, dois boletos sem os dois códigos (parcelas) e
 * duas faturas de números ou vencimentos diferentes.
 */
function mesmoPagamento(a: ItemMontagem, b: ItemMontagem): boolean {
  const ca = codigoDePagamento(a);
  const cb = codigoDePagamento(b);
  if (ca && cb) return ca === cb;
  if (ehBoleto(a) && ehBoleto(b)) return false;
  const da = a.leitura?.final?.documento;
  const db = b.leitura?.final?.documento;
  const difere = (x: string | null | undefined, y: string | null | undefined) =>
    !!x && !!y && x !== y;
  // vencimentos lidos diferentes: contas de meses diferentes (a fatura de dezembro e o boleto de novembro)
  const vencA = da?.vencimentos?.[0]?.data ?? a.leitura?.final?.pagamento?.linha?.vencimento;
  const vencB = db?.vencimentos?.[0]?.data ?? b.leitura?.final?.pagamento?.linha?.vencimento;
  if (difere(vencA, vencB)) return false;
  // números diferentes separam duas faturas; o boleto tem número próprio (o da apólice é outro)
  if (!ehBoleto(a) && !ehBoleto(b) && numerosDiferentes(da?.numero, db?.numero)) return false;
  return true;
}

/**
 * Os arquivos do mesmo pagamento (`mesmoPagamento`) são UMA despesa (09/12: a apólice e o boleto dela viraram duas).
 * Fica principal a cobrança; o outro vai anexo.
 */
export function juntarMesmoDocumento(A: ItemMontagem[]): {
  principais: ItemMontagem[];
  juntos: Map<number, ItemMontagem[]>;
} {
  const principais: ItemMontagem[] = [];
  const juntos = new Map<number, ItemMontagem[]>();
  const centavos = (i: ItemMontagem) => {
    const v = i.leitura?.final?.documento.valor_total;
    return typeof v === "number" && v > 0 ? Math.round(v * 100) : null;
  };
  for (const i of A) {
    const v = centavos(i);
    const par =
      v === null
        ? undefined
        : principais.find(
            (pr) => centavos(pr) === v && mesmoEmitente(pr, i) && mesmoPagamento(pr, i)
          );
    if (!par) {
      principais.push(i);
      continue;
    }
    // fica principal o que tem código de pagamento; sem código, o boleto
    const melhor = (x: ItemMontagem) =>
      (codigoDePagamento(x) ? 2 : 0) + (x.leitura?.final?.documento.tipo === "boleto" ? 1 : 0);
    if (melhor(i) > melhor(par)) {
      principais[principais.indexOf(par)] = i;
      juntos.set(i.indice, [...(juntos.get(par.indice) ?? []), par]);
      juntos.set(par.indice, []);
    } else juntos.set(par.indice, [...(juntos.get(par.indice) ?? []), i]);
  }
  return { principais, juntos };
}

// ------------------------------------------------------------------ grupo de fundo fixo (0188)

interface ClassesLote {
  item0: ItemMontagem | null;
  arquivos: ItemMontagem[];
  A: ItemMontagem[];
  N: ItemMontagem[];
  C: ItemMontagem[];
  O: ItemMontagem[];
  Onl: ItemMontagem[];
  audios: ItemMontagem[];
  recusados: number;
  avisosLote: Aviso[];
  det0: PedidoLido | null;
  Tc: boolean;
  P: boolean;
  Pd: boolean;
  textoFinal: LeituraFinal | null;
  textoConversa: boolean;
  textoNaoLidoComSinal: boolean;
}

const MAX_GASTOS = 5;

/** A data lida do comprovante vale de 60 dias antes da mensagem até o dia dela; fora disso, o dia da mensagem. */
export function dataDoGasto(lida: string | null | undefined, dataMsg: string): string {
  if (!lida || !/^\d{4}-\d{2}-\d{2}$/.test(lida)) return dataMsg;
  const t = Date.parse(`${lida}T12:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== lida) return dataMsg;
  const msg = Date.parse(`${dataMsg}T12:00:00Z`);
  return t > msg || t < msg - 60 * DIA_MS ? dataMsg : lida;
}

/** Um gasto do fundo fixo: a nota (ou cupom, recibo), o comprovante e a cobrança (boleto) da mesma compra. */
interface GastoFundo {
  notas: ItemMontagem[];
  comp: ItemMontagem | null;
  cobrancas: ItemMontagem[];
  /** o que saiu do fundo, em centavos: o do comprovante; sem ele, o da nota */
  centavos: number;
  /** comprovante e nota do mesmo emitente com valores diferentes (taxa de serviço, desconto, juros) */
  valorNota: number | null;
  /** juntou duas notas (ou dois comprovantes) que só PARECEM o mesmo (sem número ou chave que os diferencie) */
  parecido: boolean;
  /** outros arquivos do mesmo comprovante (a captura e o PDF): vão anexos, não viram outro gasto */
  copias: ItemMontagem[];
}

const cnpjDoItem = (i: ItemMontagem) =>
  soDigitos(i.leitura?.final?.documento.emitente?.documento ?? "") || null;

/**
 * O comprovante foi ao favorecido do boleto: o mesmo CNPJ lido nos dois, ou, sem os dois documentos, o mesmo nome (nunca
 * um CPF no comprovante).
 */
function pagoAoFavorecido(k: ItemMontagem, a: ItemMontagem): boolean {
  const [docK, docA] = [cnpjDoItem(k), cnpjDoItem(a)];
  if (docK && docA) return docK.length === 14 && docK === docA;
  const nomeK = k.leitura?.final?.documento.emitente?.nome ?? null;
  const nomeA = a.leitura?.final?.documento.emitente?.nome ?? null;
  return !(docK && docK.length === 11) && !!nomeK && !!nomeA && nomesParecidos(nomeK, nomeA);
}

/** Os grupos de dígitos de um número de documento, sem zeros à esquerda ("FAT-1001", "1001/1" e "0001001" → 1001). */
function gruposDoNumero(x: string | null | undefined): Set<string> {
  const grupos = (String(x ?? "").match(/\d+/g) ?? []).map((d) => d.replace(/^0+/, ""));
  const longos = grupos.filter((d) => d.length >= 2);
  // o ano ("4567/2026" = "4567/26") não diferencia quando há outro grupo
  const semAno = longos.filter((d) => !/^20\d\d$/.test(d));
  const usar = semAno.length > 0 ? semAno : longos;
  return new Set(usar.length > 0 ? usar : grupos.filter(Boolean));
}
/**
 * Dois números lidos são de documentos diferentes quando cada um tem um grupo de dígitos que o outro não tem
 * ("45/2026" e "46/2026"); "FAT-1001", "1001/1" e "1001" são o mesmo.
 */
export function numerosDiferentes(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const la = leiturasDoNumero(a);
  const lb = leiturasDoNumero(b);
  if (la.length === 0 || lb.length === 0) return false;
  const contido = (x: Set<string>, y: Set<string>) => [...x].every((d) => y.has(d));
  return !la.some((x) => lb.some((y) => contido(x, y) || contido(y, x)));
}
/** as leituras possíveis de um número: o ano (20xx ou de 2 dígitos) pode ser só o ano ou parte do número */
function leiturasDoNumero(x: string | null | undefined): Set<string>[] {
  const grupos = (String(x ?? "").match(/\d+/g) ?? [])
    .map((d) => d.replace(/^0+/, ""))
    .filter(Boolean);
  if (grupos.length === 0) return [];
  const longos = (gs: string[]) => {
    const l = gs.filter((d) => d.length >= 2);
    return l.length > 0 ? l : gs;
  };
  const sem = (gs: string[], re: RegExp) => {
    const r = gs.filter((d) => !re.test(d));
    return r.length > 0 ? r : gs;
  };
  const s4 = sem(grupos, /^20\d\d$/);
  const s2 = sem(grupos, /^[23]\d$/);
  return [longos(grupos), s4, longos(s4), longos(s2), longos(sem(s4, /^[23]\d$/))].map(
    (g) => new Set(g)
  );
}

/** O mesmo documento fiscal duas vezes (a foto e o PDF da mesma nota): mesma chave, ou mesmo emitente e número. */
function mesmoDocumentoFiscal(a: ItemMontagem, b: ItemMontagem): boolean {
  const da = a.leitura?.final?.documento;
  const db = b.leitura?.final?.documento;
  if (a.arquivo?.sha256 && a.arquivo.sha256 === b.arquivo?.sha256) return true;
  if (da?.chave && da.chave === db?.chave) return true;
  const ca = cnpjDoItem(a);
  return !!ca && ca === cnpjDoItem(b) && !!da?.numero && da.numero === db?.numero;
}

/**
 * Duas notas do mesmo valor que nada diferencia: nem número, nem chave, nem data, nem emitente (CNPJ ou nome) lidos
 * diferentes. Quase sempre a foto tremida mandada de novo; no fundo fixo vale um gasto só, com aviso.
 */
function pareceMesmoDocumento(a: ItemMontagem, b: ItemMontagem): boolean {
  const da = a.leitura?.final?.documento;
  const db = b.leitura?.final?.documento;
  const difere = (x: string | null | undefined, y: string | null | undefined) =>
    !!x && !!y && x !== y;
  if (numerosDiferentes(da?.numero, db?.numero) || difere(da?.chave, db?.chave)) return false;
  if (difere(da?.data_emissao, db?.data_emissao)) return false;
  if (difere(cnpjDoItem(a), cnpjDoItem(b))) return false;
  const na = da?.emitente?.nome;
  const nb = db?.emitente?.nome;
  return !na || !nb || nomesParecidos(na, nb);
}

/**
 * No grupo de fundo fixo o gasto já foi pago com o dinheiro do fundo: cada cupom, nota ou recibo é um gasto, lançado
 * PAGO na conta do fundo, com a data do comprovante (ou da nota). O comprovante do mesmo valor (ou do mesmo CNPJ, com
 * valor diferente) vai junto da nota; comprovante sem nota é um gasto. O valor é o que saiu do fundo; o texto dá a
 * descrição e o projeto. Não lança pago: documento a pagar sem comprovante (boleto sozinho, ou nota com o boleto dela),
 * pedido em texto, gasto sem valor e gasto que repete um lançamento anterior — avisa no grupo.
 */
async function montarFundoFixo(
  e: EntradaMontagem,
  ff: { conta_nome: string },
  c: ClassesLote
): Promise<PlanoLote> {
  const avisosLote = c.avisosLote;
  const dataMsg = dataBrasilia(e.primeiraMensagemEm);
  const centavos = (i: ItemMontagem) => {
    const v = i.leitura?.final?.documento.valor_total;
    return typeof v === "number" && v > 0 && v < 10_000_000 ? Math.round(v * 100) : null;
  };
  const emOrdem = (xs: ItemMontagem[]) => [...xs].sort((a, b) => a.indice - b.indice);

  // 1) notas: uma por gasto (a mesma nota duas vezes fica junta)
  const gastos: GastoFundo[] = [];
  const semValor: ItemMontagem[] = [];
  for (const n of emOrdem(c.N)) {
    const v = centavos(n);
    if (v === null) {
      semValor.push(n);
      continue;
    }
    const mesma = gastos.find((g) => g.notas.some((x) => mesmoDocumentoFiscal(x, n)));
    const parecida = mesma
      ? undefined
      : gastos.find((g) => g.centavos === v && g.notas.every((x) => pareceMesmoDocumento(x, n)));
    if (mesma) mesma.notas.push(n);
    else if (parecida) {
      parecida.notas.push(n);
      parecida.parecido = true;
    } else
      gastos.push({
        notas: [n],
        comp: null,
        cobrancas: [],
        centavos: v,
        valorNota: null,
        parecido: false,
        copias: [],
      });
  }
  // 2) comprovantes: com a nota do mesmo valor (de preferência do mesmo emitente); sem ela, com a única nota do
  //    mesmo CNPJ (valor diferente: vale o do comprovante); senão é um gasto sozinho
  // o mesmo arquivo duas vezes no lote é um comprovante só: fica a leitura mais completa (a cópia sai do Storage)
  const pontos = (k: ItemMontagem) => {
    const d = k.leitura?.final?.documento;
    return (
      (centavos(k) !== null ? 4 : 0) +
      (d?.emitente?.documento ? 2 : 0) +
      (d?.emitente?.nome ? 1 : 0)
    );
  };
  const melhorDoArquivo = new Map<string, ItemMontagem>();
  for (const k of emOrdem(c.C)) {
    const sha = k.arquivo?.sha256;
    if (!sha) continue;
    const atual = melhorDoArquivo.get(sha);
    if (!atual || pontos(k) > pontos(atual)) melhorDoArquivo.set(sha, k);
  }
  for (const k of emOrdem(c.C)) {
    const sha = k.arquivo?.sha256;
    if (sha && melhorDoArquivo.get(sha) !== k) continue;
    const v = centavos(k);
    if (v === null) {
      semValor.push(k);
      continue;
    }
    // outro arquivo do MESMO comprovante (a captura e o PDF): o mesmo valor e nada que os diferencie (número, data,
    // favorecido, código de pagamento) — um gasto só, com o aviso de que parecem o mesmo
    const dataK = k.leitura?.final?.documento.data_emissao ?? null;
    // (a nota livre do mesmo valor da loja que ESTE comprovante pagou — CNPJ ou nome lido nele — é o par dele, não cópia)
    const docDoK = cnpjDoItem(k);
    const notaDele = gastos.some(
      (g) =>
        !g.comp &&
        g.centavos === v &&
        g.notas.some((n) => (docDoK ? cnpjDoItem(n) === docDoK : mesmoEmitente(n, k)))
    );
    const copiaDe = gastos.find((g) => {
      if (notaDele || !g.comp || centavos(g.comp) !== v || !pareceMesmoDocumento(g.comp, k))
        return false;
      // (o PIX e o comprovante de pagamento de boleto não são o mesmo documento)
      if (
        (g.comp.leitura?.final?.documento.tipo ?? null) !==
        (k.leitura?.final?.documento.tipo ?? null)
      )
        return false;
      // a mesma data lida nos dois (a cópia mostra a mesma data); sem data em nenhum, o mesmo favorecido lido nos dois
      const dataG = g.comp.leitura?.final?.documento.data_emissao ?? null;
      const [docG, docK] = [cnpjDoItem(g.comp), cnpjDoItem(k)];
      if (dataK || dataG ? dataG !== dataK : !docG || docG !== docK) return false;
      const [ca, ck] = [codigoDePagamento(g.comp), codigoDePagamento(k)];
      return !(ca && ck && ca !== ck);
    });
    if (copiaDe) {
      copiaDe.copias.push(k);
      copiaDe.parecido = true;
      continue;
    }
    const livres = gastos.filter((g) => !g.comp && g.notas.length > 0);
    const doValor = livres.filter((g) => g.centavos === v);
    const cnpj = cnpjDoItem(k);
    let alvo =
      doValor.find((g) => g.notas.some((n) => !!cnpj && cnpjDoItem(n) === cnpj)) ??
      doValor.find((g) => g.notas.some((n) => mesmoEmitente(n, k))) ??
      doValor[0];
    if (!alvo && cnpj) {
      const doEmitente = livres.filter((g) => g.notas.some((n) => cnpjDoItem(n) === cnpj));
      if (doEmitente.length === 1) {
        alvo = doEmitente[0];
        alvo.valorNota = alvo.centavos;
      }
    }
    if (alvo) {
      alvo.comp = k;
      alvo.centavos = v;
    } else
      gastos.push({
        notas: [],
        comp: k,
        cobrancas: [],
        centavos: v,
        valorNota: null,
        parecido: false,
        copias: [],
      });
  }
  // 3) cobranças (boleto, fatura): a do comprovante (mesma linha digitável, ou mesmo valor) foi paga; a da nota sem
  //    comprovante é compra faturada, ainda a pagar; sozinha, é conta a pagar
  const ehFaturavel = (n: ItemMontagem) =>
    ["nfe", "nfse"].includes(n.leitura?.final?.documento.tipo ?? "");
  /** o valor da cobrança: o lido, ou o da linha digitável quando o valor não foi lido */
  const valorCobranca = (a: ItemMontagem) => {
    const valorLinha = a.leitura?.final?.pagamento?.linha?.valor;
    return (
      centavos(a) ??
      (typeof valorLinha === "number" && valorLinha > 0 ? Math.round(valorLinha * 100) : null)
    );
  };
  /** a nota tem o valor do boleto numa duplicata (o boleto é de uma parcela) */
  const temDuplicata = (g: GastoFundo, v: number) =>
    g.notas.some((n) =>
      (n.leitura?.final?.documento.vencimentos ?? []).some(
        (x) => Math.round(Number(x.valor) * 100) === v
      )
    );
  /**
   * A nota sem comprovante de quem é a cobrança (compra faturada, ainda a pagar): a do valor do boleto ou com ele numa
   * duplicata — a NF-e/NFS-e do mesmo emitente primeiro, depois qualquer NF-e/NFS-e, e só então cupom (à vista). Sem
   * o valor do boleto, só a única do mesmo emitente ou a única NF-e/NFS-e: a nota com boleto nunca sai paga sem
   * comprovante.
   */
  // (cupom, NFC-e e recibo são pagos na hora)
  const aVista = (g: GastoFundo) =>
    g.notas.every((n) =>
      ["cupom", "nfce", "recibo"].includes(n.leitura?.final?.documento.tipo ?? "")
    );
  const escolherFaturada = (a: ItemMontagem, v: number | null) => {
    const livres = gastos.filter((g) => !g.comp && g.notas.length > 0);
    const doEmit = (g: GastoFundo) => g.notas.some((n) => mesmoEmitente(n, a));
    const fat = (g: GastoFundo) => g.notas.every(ehFaturavel);
    if (v === null) {
      const porEmitente = livres.filter(doEmit);
      if (porEmitente.length === 1) return porEmitente[0];
      const faturaveis = livres.filter(fat);
      return faturaveis.length === 1 ? faturaveis[0] : undefined;
    }
    const doValor = [
      ...livres.filter((g) => g.centavos === v),
      ...livres.filter((g) => g.centavos !== v && temDuplicata(g, v)),
    ];
    return (
      doValor.find((g) => doEmit(g) && fat(g)) ??
      doValor.find((g) => doEmit(g) && !aVista(g)) ??
      doValor.find(fat) ??
      doValor.find(doEmit) ??
      doValor[0]
    );
  };
  /**
   * O comprovante pagou o boleto (com juros ou desconto, às vezes a outro CNPJ, o cedente): a nota desse boleto é a
   * mesma compra e entra no gasto do comprovante em vez de virar outro gasto pago. Por ordem: a do mesmo valor; a que
   * tem o valor do boleto numa duplicata (parcela); as NF-e/NFS-e da loja do boleto (mesmo CNPJ; sem CNPJ lido, mesmo
   * nome) que somam o boleto; a única delas que vale ao menos 80% dele (2ª via com multa, tarifa) ou mais (parcela).
   * Cupom e NFC-e são à vista. A NF-e/NFS-e da loja do boleto que não entrou não se adivinha: pode ser parte da fatura
   * (lançá-la seria pagar duas vezes) ou compra paga no balcão (juntá-la sumiria com ela) — fica aguardando uma pessoa.
   */
  /** a nota é da loja do boleto: o mesmo CNPJ, lido nos dois; senão o mesmo nome */
  const daLojaDoBoleto = (a: ItemMontagem) => {
    const cnpjBoleto = cnpjDoItem(a);
    const nomeBoleto = a.leitura?.final?.documento.emitente?.nome ?? null;
    return (n: ItemMontagem) => {
      const dn = cnpjDoItem(n);
      if (cnpjBoleto && dn) return cnpjBoleto.length === 14 && dn === cnpjBoleto;
      return !!nomeBoleto && nomesParecidos(n.leitura?.final?.documento.emitente?.nome, nomeBoleto);
    };
  };
  const pagarBoleto = (paga: GastoFundo, a: ItemMontagem, v: number | null) => {
    paga.cobrancas.push(a);
    if (v === null) return;
    if (paga.notas.length > 0) {
      // o comprovante já foi com uma nota que não é a do boleto (outro valor — o recibo da loja pelo CNPJ): a NF-e/NFS-e
      // da loja do boleto, do valor dele ou com ele numa duplicata, sem comprovante, é a dele e vai junto (lançada
      // sozinha, pagaria duas vezes)
      if (temDuplicata(paga, v) || paga.notas.some((n) => centavos(n) === v)) return;
      const doBoleto = daLojaDoBoleto(a);
      const dela = gastos.filter(
        (g) =>
          g !== paga &&
          !g.comp &&
          g.cobrancas.length === 0 &&
          g.notas.length > 0 &&
          g.notas.every(ehFaturavel) &&
          g.notas.some(doBoleto) &&
          (g.centavos === v || temDuplicata(g, v))
      );
      if (dela.length !== 1) return;
      paga.notas.push(...dela[0].notas);
      paga.parecido = paga.parecido || dela[0].parecido;
      const soma = paga.notas.reduce((t, n) => t + (centavos(n) ?? 0), 0);
      paga.valorNota = soma !== paga.centavos ? soma : null;
      gastos.splice(gastos.indexOf(dela[0]), 1);
      return;
    }
    const candidatas = gastos.filter(
      (g) => g !== paga && !g.comp && g.cobrancas.length === 0 && g.notas.length > 0
    );
    const doBoleto = daLojaDoBoleto(a);
    const mesmoCnpj = candidatas.filter(
      (g) => g.notas.every(ehFaturavel) && g.notas.some(doBoleto)
    );
    const doCnpj = mesmoCnpj.filter((g) => g.centavos * 1.25 >= v);
    const somam =
      mesmoCnpj.length > 1 && mesmoCnpj.reduce((t, g) => t + g.centavos, 0) === v ? mesmoCnpj : [];
    const daNota =
      candidatas.find((g) => g.centavos === v) ??
      candidatas.find((g) => temDuplicata(g, v)) ??
      (doCnpj.length === 1 ? doCnpj[0] : undefined);
    const exata =
      candidatas.find((g) => g.centavos === v) ?? candidatas.find((g) => temDuplicata(g, v));
    const juntar = exata ? [exata] : somam.length > 0 ? somam : daNota ? [daNota] : [];
    for (const g of mesmoCnpj) if (!juntar.includes(g)) duvidosas.set(g, v);
    if (juntar.length === 0) return;
    paga.notas = juntar.flatMap((g) => g.notas);
    paga.parecido = juntar.some((g) => g.parecido);
    const valorNotas = juntar.reduce((t, g) => t + g.centavos, 0);
    if (valorNotas !== paga.centavos) paga.valorNota = valorNotas;
    for (const g of juntar) gastos.splice(gastos.indexOf(g), 1);
  };
  /** NF-e/NFS-e da loja de um boleto pago que não se sabe se é a mesma compra (→ valor do boleto) */
  const duvidosas = new Map<GastoFundo, number>();
  const aPagar: ItemMontagem[] = [];
  const pendentes: Array<{ a: ItemMontagem; v: number | null }> = [];
  /** boletos a pagar que foram para a nota de OUTRA loja (o valor ou a duplicata bateu) */
  const deOutraLoja: ItemMontagem[] = [];
  const pagoPorCodigo = (b: ItemMontagem) => {
    const cb = codigoDePagamento(b);
    return !!cb && gastos.some((g) => g.comp && codigoDePagamento(g.comp) === cb);
  };
  /** outro boleto do mesmo valor, sem comprovante pelo código, que o comprovante k não distingue deste */
  const temGemeo = (a: ItemMontagem, k: ItemMontagem) =>
    c.A.some(
      (b) =>
        b !== a &&
        valorCobranca(b) !== null &&
        valorCobranca(b) === valorCobranca(a) &&
        !pagoPorCodigo(b) &&
        mesmoEmitente(k, b) === mesmoEmitente(k, a)
    );
  // (os boletos que um comprovante pagou pelo código primeiro: não perdem esse comprovante para outro pelo valor)
  const ordemA = emOrdem(c.A).sort((x, y) => Number(pagoPorCodigo(y)) - Number(pagoPorCodigo(x)));
  for (const a of ordemA) {
    const v = valorCobranca(a);
    const cod = codigoDePagamento(a);
    // pelo valor: o comprovante pago à loja do boleto primeiro; sem valor lido, só o único gasto do lote, se ainda não
    // tem cobrança
    // (nunca o comprovante com o código de OUTRO pagamento, nem o que foi à loja da nota com que já está)
    const outroPagamento = (g: GastoFundo) =>
      [g.comp!, ...g.copias].some((x) => {
        const cx = codigoDePagamento(x);
        const dx = cnpjDoItem(x);
        // (outro código lido, ou o PIX a um CPF que não é o favorecido do boleto: a diária, o pedreiro)
        return (!!cod && !!cx && cx !== cod) || (dx?.length === 11 && dx !== cnpjDoItem(a));
      });
    const pagoAOutraLoja = (g: GastoFundo) => {
      const dk = cnpjDoItem(g.comp!);
      return (
        !!dk &&
        dk.length === 14 &&
        g.notas.some((n) => cnpjDoItem(n) === dk) &&
        !g.notas.some(daLojaDoBoleto(a)) &&
        !(cnpjDoItem(a) === dk)
      );
    };
    const doValor =
      v !== null
        ? gastos.filter(
            (g) =>
              g.comp &&
              g.cobrancas.length === 0 &&
              g.centavos === v &&
              !outroPagamento(g) &&
              !pagoAOutraLoja(g) &&
              !temGemeo(a, g.comp!)
          )
        : [];
    const porCodigo = gastos.find((g) => g.comp && !!cod && codigoDePagamento(g.comp) === cod);
    let paga =
      porCodigo ??
      (v !== null
        ? (doValor.find((g) => mesmoEmitente(g.comp!, a)) ??
          doValor.find((g) => g.notas.some(daLojaDoBoleto(a))) ??
          doValor[0])
        : gastos.length === 1 &&
            gastos[0].comp &&
            gastos[0].cobrancas.length === 0 &&
            !outroPagamento(gastos[0]) &&
            !pagoAOutraLoja(gastos[0])
          ? gastos[0]
          : undefined);
    // pelo valor, a um comprovante que já foi com a nota de OUTRA loja, havendo NF-e/NFS-e sem comprovante para este
    // boleto: o boleto é dela (a compra faturada, ainda a pagar), não desse pagamento
    if (paga && !porCodigo && paga.notas.length > 0 && !paga.notas.some(daLojaDoBoleto(a))) {
      const outra = escolherFaturada(a, v);
      if (outra && outra.notas.every(ehFaturavel)) paga = undefined;
    }
    if (paga) {
      pagarBoleto(paga, a, v);
      continue;
    }
    const faturada = escolherFaturada(a, v);
    if (faturada) {
      faturada.cobrancas.push(a);
      if (!faturada.notas.some(daLojaDoBoleto(a))) deOutraLoja.push(a);
    } else pendentes.push({ a, v });
  }
  // o boleto pago com juros ou desconto, sem a linha lida no comprovante: depois de casados todos os outros, sobrando
  // UM boleto e UM comprovante sozinho de valor próximo (até 10%), sem nota sem comprovante no lote, o comprovante é
  // dele — só com o favorecido do comprovante igual ao do boleto (mesmo CNPJ ou mesmo nome) e sem o código de outro
  // pagamento: sem essa prova, o boleto sai como a pagar (aviso) e o comprovante é lançado sozinho
  if (pendentes.length === 1 && pendentes[0].v !== null) {
    const { a, v } = pendentes[0];
    const soltos = gastos.filter((g) => g.comp && g.notas.length === 0 && g.cobrancas.length === 0);
    const notaSemComp = gastos.some((g) => !g.comp && g.notas.length > 0);
    // (o comprovante e as cópias dele: o código lido em qualquer uma conta)
    const arqs = soltos.length === 1 ? [soltos[0].comp!, ...soltos[0].copias] : [];
    const k = arqs[0] ?? null;
    const podeSer = !!k && !notaSemComp && !arqs.some(codigoDePagamento) && pagoAoFavorecido(k, a);
    const razao = k ? soltos[0].centavos / v! : 0;
    if (podeSer && razao >= 0.9 && razao <= 1.1) {
      pagarBoleto(soltos[0], a, v);
      // juros ou desconto: mostra os dois valores (se o boleto não era desse comprovante, a pessoa vê)
      if (soltos[0].valorNota === null && soltos[0].centavos !== v) soltos[0].valorNota = v;
      pendentes.length = 0;
    }
  }
  // o boleto que ficou a pagar: as NF-e/NFS-e da loja dele sem comprovante (a fatura de várias notas, a 2ª via com
  // juros) não saem pagas — ficam aguardando com ele
  // (todos os boletos a pagar da loja: a nota com dois boletos não se prova paga por um comprovante só; a nota que já tem
  // o boleto do valor ou da duplicata dela não recebe outro)
  const puxadas = new Set<GastoFundo>();
  for (const a of [...pendentes.map((x) => x.a), ...deOutraLoja]) {
    const daLoja = daLojaDoBoleto(a);
    for (const g of gastos)
      if (
        !g.comp &&
        (g.cobrancas.length === 0 || puxadas.has(g)) &&
        g.notas.length > 0 &&
        g.notas.every(ehFaturavel) &&
        g.notas.some(daLoja)
      ) {
        g.cobrancas.push(a);
        puxadas.add(g);
      }
  }
  // o boleto a pagar de outro emitente (o banco, a factoring, o cedente) que não levou nenhuma nota da loja: leva a
  // NF-e/NFS-e sem comprovante e sem boleto de valor próximo (até 25%) — pode ser a mesma compra, e lançá-la paga
  // pagaria duas vezes quando o boleto chegar com o comprovante
  const deOutroEmitente = new Set<GastoFundo>();
  for (const { a, v } of pendentes) {
    if (v === null || gastos.some((g) => g.cobrancas.includes(a))) continue;
    for (const g of gastos)
      if (
        !g.comp &&
        g.cobrancas.length === 0 &&
        g.notas.length > 0 &&
        g.notas.every(ehFaturavel) &&
        g.centavos >= v * 0.8 &&
        g.centavos <= v * 1.25
      ) {
        g.cobrancas.push(a);
        puxadas.add(g);
        deOutroEmitente.add(g);
      }
  }
  aPagar.push(...pendentes.map((x) => x.a));
  // 4) comprovante sem par e nota sem comprovante no mesmo lote: um de cada, de valores próximos (taxa, juros,
  //    desconto: até 25%), é a mesma compra; senão não se adivinha — a nota é lançada e o comprovante não (aviso)
  // (o comprovante que pagou um boleto pela linha já tem o seu par: o boleto)
  const compSolos = gastos.filter(
    (g) => g.comp && g.notas.length === 0 && g.cobrancas.length === 0
  );
  // (a nota com o boleto dela também: o comprovante sem a linha lida pagou esse boleto, com juros ou desconto)
  const notasSolas = gastos.filter((g) => !g.comp && g.notas.length > 0);
  const semPar: GastoFundo[] = [];
  if (compSolos.length > 0 && notasSolas.length > 0) {
    const [k, n] = [compSolos[0], notasSolas[0]];
    // a nota com o boleto dela: o comprovante pagou o boleto (parcela, juros), compara com ele
    const valorBoleto = n.cobrancas.length > 0 ? valorCobranca(n.cobrancas[0]) : null;
    // (o boleto dela sem valor lido: não há como comparar)
    const boletoSemValor = n.cobrancas.length > 0 && valorBoleto === null;
    const razao = k.centavos / (valorBoleto ?? n.centavos);
    // CNPJ lido no comprovante e outro em todas as notas (o PIX foi ao posto, o cupom é do restaurante): não é a mesma
    // compra. CPF (o dono, a maquininha de pessoa física) ou nada lido pode ser. Sem boleto, a data do cupom é a do
    // pagamento: datas lidas diferentes também separam
    // (o comprovante e as cópias dele: o que uma traz vale para todas)
    const arquivosK = [k.comp!, ...k.copias];
    const docK = arquivosK.map(cnpjDoItem).find(Boolean) ?? null;
    // o boleto da nota só conta como pago por esse comprovante se é UM, o comprovante não traz o código de outro
    // pagamento, não foi a um CPF, o valor fica a até 10% do boleto (juros, desconto) e — o boleto que veio para a nota
    // só por ser da loja dela, de valor longe do dela (a fatura de várias notas, outra compra), ou de outro emitente (o
    // banco, a factoring) só pelo valor — o comprovante foi ao favorecido do boleto; senão a nota fica aguardando com o boleto, e o comprovante sem par
    const codK = arquivosK.map(codigoDePagamento).find(Boolean) ?? null;
    // (outro boleto a pagar do lote tão perto do comprovante quanto o da nota: não se sabe qual foi pago)
    const outroPerto = aPagar.some((b) => {
      const vb = valorCobranca(b);
      return (
        !n.cobrancas.includes(b) && vb !== null && k.centavos / vb >= 0.9 && k.centavos / vb <= 1.1
      );
    });
    const boletoNaoProvado =
      (n.cobrancas.length > 0 && outroPerto) ||
      n.cobrancas.length > 1 ||
      (n.cobrancas.length === 1 &&
        ((!!codK && codK !== codigoDePagamento(n.cobrancas[0])) ||
          (!!docK && docK.length === 11) ||
          (!!docK && !!cnpjDoItem(n.cobrancas[0]) && cnpjDoItem(n.cobrancas[0]) !== docK) ||
          razao < 0.9 ||
          razao > 1.1 ||
          (puxadas.has(n) &&
            (deOutroEmitente.has(n) ||
              valorBoleto! < n.centavos * 0.9 ||
              valorBoleto! > n.centavos * 1.1) &&
            !arquivosK.some((x) => pagoAoFavorecido(x, n.cobrancas[0])))));
    const cnpjsDiferentes =
      !!docK &&
      docK.length === 14 &&
      n.notas.every((x) => {
        const d = cnpjDoItem(x);
        return !!d && d !== docK;
      }) &&
      !n.cobrancas.some((x) => cnpjDoItem(x) === docK);
    // (NF-e e NFS-e são faturadas e pagas depois: a data delas só separa do PIX a um CPF — pago na hora — ou depois de
    // 60 dias; cupom, NFC-e, recibo e o resto separam com mais de um dia)
    const dataK = k.comp!.leitura?.final?.documento.data_emissao ?? null;
    const dataN = n.notas[0].leitura?.final?.documento.data_emissao ?? null;
    const dias =
      dataK && dataN
        ? Math.abs(Date.parse(dataK.slice(0, 10)) - Date.parse(dataN.slice(0, 10))) / 86_400_000
        : 0;
    const faturavel = n.notas.every(ehFaturavel);
    const datasDiferentes =
      n.cobrancas.length === 0 &&
      (faturavel ? (!!docK && docK.length === 11 && dias > 1) || dias > 60 : dias > 1);
    if (
      compSolos.length === 1 &&
      notasSolas.length === 1 &&
      razao >= 0.8 &&
      razao <= 1.25 &&
      !cnpjsDiferentes &&
      !datasDiferentes &&
      !boletoSemValor &&
      !boletoNaoProvado
    ) {
      n.comp = k.comp;
      n.cobrancas.push(...k.cobrancas);
      n.copias.push(...k.copias);
      n.parecido = n.parecido || k.parecido;
      if (k.centavos !== n.centavos) n.valorNota = n.centavos;
      n.centavos = k.centavos;
      // (o comprovante passa a ser o da nota: com o boleto dela, já tem par)
      gastos.splice(gastos.indexOf(k), 1);
    } else {
      for (const g of compSolos) {
        semPar.push(g);
        // (um aviso por arquivo: as cópias juntadas podem ser dois pagamentos)
        for (let i = 0; i <= g.copias.length; i++)
          avisosLote.push(
            criarAviso("fundo_fixo_comprovante_sem_par", { valor: formatarReais(g.centavos / 100) })
          );
      }
    }
  }
  // a NF-e/NFS-e sem comprovante com duplicata a vencer depois da mensagem: ainda não foi paga — fica aguardando
  const aPrazo = (g: GastoFundo) =>
    g.notas.length > 0 &&
    g.notas.every(ehFaturavel) &&
    g.notas.some((n) =>
      (n.leitura?.final?.documento.vencimentos ?? []).some((x) => !!x.data && x.data > dataMsg)
    );
  const naoPagos = gastos.filter((g) => !g.comp && (g.cobrancas.length > 0 || aPrazo(g)));
  // (o boleto que, no passo 4, foi junto com a nota dele e um comprovante, foi pago)
  const aindaAPagar = aPagar.filter((a) => !gastos.some((g) => g.comp && g.cobrancas.includes(a)));
  if (aindaAPagar.length > 0 || naoPagos.length > 0)
    avisosLote.push(criarAviso("fundo_fixo_sem_comprovante"));
  const emDuvida = gastos.filter((g) => !g.comp && duvidosas.has(g) && !naoPagos.includes(g));
  for (const g of emDuvida)
    avisosLote.push(
      criarAviso("fundo_fixo_nota_duvida", {
        nota: formatarReais(g.centavos / 100),
        boleto: formatarReais(duvidosas.get(g)! / 100),
      })
    );
  let lancaveis = gastos.filter(
    (g) => !naoPagos.includes(g) && !semPar.includes(g) && !emDuvida.includes(g)
  );
  // a legenda e os arquivos sem valor só vão para o gasto quando o lote inteiro é ele
  const um =
    lancaveis.length === 1 &&
    aindaAPagar.length === 0 &&
    naoPagos.length === 0 &&
    emDuvida.length === 0;
  const sufixo = ` · ${limparCurto(ff.conta_nome, 80)}`;
  const despesas: DespesaPlano[] = [];
  const documentos: DocumentoPlano[] = [];
  /** nota, cupom ou recibo que não virou gasto pago: fica aguardando uma pessoa (nunca some do Storage) */
  const guardarNotas = (ns: ItemMontagem[]) => {
    for (const n of ns)
      if (!documentos.some((x) => x.indice === n.indice))
        documentos.push({ ...planoDeNota(n), retido_fundo: true });
  };
  for (const g of [...naoPagos, ...emDuvida]) guardarNotas(g.notas);
  if (lancaveis.length > MAX_GASTOS) {
    avisosLote.push(criarAviso("fundo_fixo_gastos_demais", { n: String(lancaveis.length) }));
    for (const g of lancaveis.slice(MAX_GASTOS)) guardarNotas(g.notas);
    lancaveis = lancaveis.slice(0, MAX_GASTOS);
  }
  let semValorAvisado = false;
  /** 0192: a foto não lida que ia junto do gasto único e o gasto não saiu (sem valor, repetido): o aviso dele já fala */
  const naoLidosDoGasto = new Set<number>();
  const avisarSemValor = (i: ItemMontagem | null) => {
    if (semValorAvisado) return;
    semValorAvisado = true;
    avisosLote.push(
      criarAviso("fundo_fixo_sem_valor", {
        nome: i?.arquivo?.nome ?? "",
        arquivo: i?.arquivo ? "sim" : "",
      })
    );
  };
  /**
   * O gasto repete um lançamento anterior: o mesmo arquivo ou código de pagamento, ou a mesma pessoa, no mesmo grupo,
   * com o mesmo valor e a mesma data de gasto (o comprovante reenviado). Dois almoços do mesmo preço em dias
   * diferentes são dois gastos.
   */
  const repetido = (desp: DespesaPlano, data: string, comArquivo: boolean) => {
    const cent = Math.round(desp.p_despesa.valor * 100);
    const mesmoDoc = desp.resumo.avisos.some((a) => a.codigo === "possivel_duplicada_documento");
    const difere = (x: string | null | undefined, y: string | null | undefined) =>
      !!x && !!y && x !== y;
    const meuNumero = desp.p_despesa.numero_documento || null;
    const minhaChave = desp.p_despesa.chave_nfe || null;
    const temNumero = (x: string | null | undefined) => gruposDoNumero(x).size > 0;
    const mesmoGasto =
      !!e.remetente.hash &&
      e.historico.lancamentos.some(
        (l) =>
          l.lote_id !== e.loteId &&
          l.mesmo_grupo &&
          l.remetente_hash === e.remetente.hash &&
          Math.round(l.valor * 100) === cent &&
          !!l.data &&
          l.data.slice(0, 10) === data &&
          // outro número ou outra chave (lidos nos dois): outro gasto (o pedágio de ida e o de volta). O favorecido só
          // separa dois gastos SEM número nem chave (dois PIX do mesmo valor a pessoas diferentes): o comprovante do
          // PIX à maquininha e, noutro lote, o cupom da loja são o mesmo gasto (revisão de 15/12)
          !numerosDiferentes(l.numero_documento, meuNumero) &&
          !difere(l.chave_nfe || null, minhaChave) &&
          !(
            !temNumero(meuNumero) &&
            !minhaChave &&
            !temNumero(l.numero_documento) &&
            !l.chave_nfe &&
            difere(l.documento_favorecido, desp.p_marcas.documento_favorecido)
          )
      );
    if (!mesmoDoc && !mesmoGasto) return false;
    avisosLote.push(
      criarAviso("fundo_fixo_repetido", {
        valor: formatarReais(desp.p_despesa.valor),
        arquivo: comArquivo ? "sim" : "",
      })
    );
    return true;
  };
  const fechar = (desp: DespesaPlano, data: string, forma: string | null, comProva: boolean) => {
    const descricao = desp.p_despesa.descricao.slice(0, 600 - sufixo.length).trimEnd() + sufixo;
    const faltando = desp.resumo.faltando.filter((f) => f !== "vencimento");
    desp.p_despesa = {
      ...desp.p_despesa,
      descricao,
      data,
      data_vencimento: data,
      forma_pagamento: forma,
    };
    desp.p_marcas = { ...desp.p_marcas, faltando: [...faltando], vencimento_padrao: null };
    desp.pagamento = { data_pagamento: data, forma_pagamento: forma, com_prova: comProva };
    desp.resumo = {
      ...desp.resumo,
      descricao,
      data_vencimento: data,
      vencimento_informado: true,
      forma_pagamento: forma,
      faltando,
      // "confira antes de pagar" não vale para o que já foi pago
      avisos: desp.resumo.avisos.filter((a) => a.codigo !== "valor_alto"),
      paga: { conta_nome: ff.conta_nome, data_pagamento: data },
    };
  };

  for (const g of lancaveis) {
    const notasSemValor = um ? semValor.filter((x) => c.N.includes(x)) : [];
    const principal = g.notas[0] ?? g.comp!;
    const ehNota = g.notas.length > 0;
    const extras = [
      ...(ehNota && g.comp ? [g.comp] : []),
      ...g.cobrancas,
      ...g.copias,
      ...(um ? [...c.O, ...semValor.filter((x) => !c.N.includes(x))] : []),
    ];
    const desp = await construirDespesa(e, {
      indice: despesas.length,
      // a nota daqui não passou por D6(b): o grupo não deve ler "criada a partir da nota fiscal"
      origem: "pedido",
      fonte: principal,
      ehNota,
      textoModo: "so_projeto",
      det: c.det0,
      textoFinal: c.textoFinal,
      iaNaoLeu: um && c.O.some((x) => c.Onl.includes(x)),
      anexosExtra: extras,
      notas: [],
      textoDizPago: false,
      variosDocumentos: 0,
      usarLegenda: um,
      valorDoGasto: g.centavos,
    });
    if (desp.resumo.a_completar) {
      avisarSemValor(principal);
      guardarNotas([...g.notas, ...notasSemValor]);
      if (um) for (const x of c.Onl) naoLidosDoGasto.add(x.indice);
      continue;
    }
    const data = dataDoGasto(
      g.comp?.leitura?.final?.documento.data_emissao ??
        principal.leitura?.final?.documento.data_emissao,
      dataMsg
    );
    if (repetido(desp, data, true)) {
      guardarNotas([...g.notas, ...notasSemValor]);
      if (um) for (const x of c.Onl) naoLidosDoGasto.add(x.indice);
      continue;
    }
    if (g.valorNota !== null) {
      const av = criarAviso("fundo_fixo_valor_diferente", {
        pago: formatarReais(g.centavos / 100),
        nota: formatarReais(g.valorNota / 100),
      });
      desp.resumo.avisos.push(av);
    }
    if (g.parecido)
      desp.resumo.avisos.push(
        criarAviso("fundo_fixo_mesmo_documento", { valor: formatarReais(g.centavos / 100) })
      );
    const forma =
      g.comp?.leitura?.final?.documento.tipo === "comprovante_pix"
        ? "pix"
        : desp.p_despesa.forma_pagamento;
    // o gasto vai com o cupom ou o comprovante lido: comprovado (a foto que a IA não leu não conta)
    fechar(desp, data, forma, true);
    despesas.push(desp);
    for (const n of [...g.notas, ...notasSemValor]) {
      const nota = planoDeNota(n);
      nota.despesa_indice = desp.indice;
      documentos.push(nota);
    }
  }
  // arquivo sem valor que não foi junto do gasto único: avisa; a nota sem valor fica aguardando
  if (semValor.length > 0 && !(um && despesas.length === 1)) {
    avisarSemValor(semValor[0]);
    guardarNotas(semValor.filter((x) => c.N.includes(x)));
  }

  // texto que diz que já pagou ("paguei R$ 45,90 no almoço"), sem documento: o gasto sai do texto
  const soTexto = c.N.length + c.A.length + c.C.length === 0;
  if (soTexto && c.Tc) {
    const desp = await construirDespesa(e, {
      indice: 0,
      origem: "pedido",
      fonte: null,
      ehNota: false,
      textoModo: "completo",
      det: c.det0,
      textoFinal: c.textoFinal,
      // a foto que a IA não leu é, quase sempre, o cupom do próprio gasto: vai anexa, com o aviso
      iaNaoLeu: c.Onl.length > 0,
      anexosExtra: c.O,
      notas: [],
      textoDizPago: false,
      variosDocumentos: 0,
      usarLegenda: true,
    });
    if (desp.resumo.a_completar) avisarSemValor(null);
    else if (!repetido(desp, dataMsg, false)) {
      // só o texto (e talvez uma foto não lida): pago, mas sem comprovante conferido — entra na varredura
      fechar(desp, dataMsg, desp.p_despesa.forma_pagamento, false);
      despesas.push(desp);
    }
    if (!despesas.includes(desp)) for (const x of c.Onl) naoLidosDoGasto.add(x.indice);
  } else if (soTexto && c.P && !c.Pd) avisosLote.push(criarAviso("fundo_fixo_so_pago"));

  // 0191 (§7.15): o documento a pagar e o comprovante que não viraram anexo de um gasto lançado (sem prova de
  // pagamento, em dúvida, sem par, além do limite, de gasto repetido ou sem valor, lote sem gasto) ficam aguardando uma
  // pessoa em Documentos do WhatsApp — nunca saem do Storage. O mesmo arquivo duas vezes fica uma vez só: a cópia (do
  // comprovante, a de leitura menos completa) sai, como antes
  const anexados = new Set(despesas.flatMap((d) => d.itens_anexados));
  const arquivosGuardados = new Set(documentos.map((d) => d.arquivo_sha256));
  for (const i of c.arquivos)
    if (anexados.has(i.indice) && i.arquivo) arquivosGuardados.add(i.arquivo.sha256);
  for (const i of emOrdem([...c.A, ...c.C])) {
    const sha = i.arquivo?.sha256;
    if (!sha || !i.leitura?.final || anexados.has(i.indice) || arquivosGuardados.has(sha)) continue;
    if (c.C.includes(i) && melhorDoArquivo.get(sha) !== i) continue;
    arquivosGuardados.add(sha);
    documentos.push(planoRetido(i, c.A.includes(i) ? "boleto" : "comprovante"));
  }
  // 0192: o arquivo que a IA não leu e não foi anexo de um gasto sai do Storage sem ser lançado: o grupo fica sabendo
  // (no lote nao_lido a ponte já diz "Não consegui ler" e não mostra os avisos do lote). Cada arquivo conta uma vez
  // (SHA-256); não conta a cópia de bytes que o lote leu, anexou ou guardou, nem a foto do gasto único que não saiu
  // (o aviso do gasto já diz o que fazer): o grupo nunca é chamado a lançar à mão o que já está no SIGO
  const conhecidos = new Set<string>(arquivosGuardados);
  for (const i of c.arquivos)
    if (i.estado === "lido" && i.arquivo) conhecidos.add(i.arquivo.sha256);
  const naoLidos = new Set<string>();
  for (const i of c.Onl) {
    if (anexados.has(i.indice) || naoLidosDoGasto.has(i.indice)) continue;
    const sha = i.arquivo?.sha256;
    if (!sha || !conhecidos.has(sha)) naoLidos.add(sha ?? `item ${i.indice}`);
  }
  if (naoLidos.size > 0)
    avisosLote.push(criarAviso("fundo_fixo_nao_lido", { n: String(naoLidos.size) }));

  // o que não virou anexo nem documento sai do Storage; comprovante, conversa e outro ficam só com a classe (T19)
  const docsItens = new Set(documentos.map((d) => d.indice));
  const apagar = [...c.A, ...c.N, ...c.C, ...c.O]
    .filter((i) => !anexados.has(i.indice) && !docsItens.has(i.indice))
    .map((i) => i.indice);
  const classesFinais: PlanoLote["classes_finais"] = [];
  for (const i of c.arquivos) {
    const classe = i.leitura?.final?.classe;
    if (
      i.estado === "lido" &&
      classe &&
      ["comprovante_pagamento", "conversa", "outro"].includes(classe) &&
      !anexados.has(i.indice) &&
      !docsItens.has(i.indice)
    )
      classesFinais.push({ indice: i.indice, classe });
  }
  if (
    despesas.length === 0 &&
    c.item0?.estado === "lido" &&
    c.textoFinal &&
    ["comprovante_pagamento", "conversa"].includes(c.textoFinal.classe)
  )
    classesFinais.push({ indice: 0, classe: c.textoFinal.classe });

  let base: PlanoLote["base"];
  if (despesas.length > 0) base = { resultado: "lancada", motivo_ignorada: null };
  else if (documentos.some((d) => d.despesa_indice === null))
    // nota que ficou aguardando uma pessoa (§7.3, item 6): o texto do lote fica para explicar
    base = { resultado: "aguardando", motivo_ignorada: null };
  else if (c.Onl.length > 0 || c.textoNaoLidoComSinal || (soTexto && c.Pd))
    base = { resultado: "nao_lido", motivo_ignorada: null };
  else {
    let motivo: Motivo = "conversa";
    if (!soTexto || c.P || c.Tc) motivo = "sem_pedido";
    else if (c.audios.length > 0) motivo = "audio";
    else if (c.recusados > 0) motivo = "formato";
    base = { resultado: "ignorada", motivo_ignorada: motivo };
  }

  return {
    despesas,
    documentos,
    avisos_lote: avisosLote,
    apagar_itens: [...new Set(apagar)],
    classes_finais: classesFinais,
    proximo_indice: despesas.length,
    base,
    nao_lido_ia: c.Onl.length > 0 || c.Pd || c.textoNaoLidoComSinal,
    texto_diz_pago: false,
  };
}

/** Resultado do lote depois de decididos os desfechos de D6(b) das notas sozinhas (§7.3, item 6). */
export function resultadoDoLote(
  plano: PlanoLote,
  desfechosNotas: Array<"anexado" | "aguardando" | "despesa">
): {
  resultado: "lancada" | "anexada" | "aguardando" | "nao_lido" | "ignorada";
  motivo_ignorada: Motivo | null;
} {
  if (plano.despesas.length > 0 || desfechosNotas.includes("despesa"))
    return { resultado: "lancada", motivo_ignorada: null };
  if (desfechosNotas.includes("anexado")) return { resultado: "anexada", motivo_ignorada: null };
  if (desfechosNotas.includes("aguardando"))
    return { resultado: "aguardando", motivo_ignorada: null };
  return plano.base;
}
