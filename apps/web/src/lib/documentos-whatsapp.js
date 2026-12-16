/**
 * Documentos do WhatsApp — funções puras da aba Financeiro → "Documentos do WhatsApp" (spec do agente de
 * Despesas, §7.15 e §9.1; migração 0191).
 *
 * A tela lista os documentos que o agente deixou aguardando (nota fiscal, recibo, boleto e comprovante) e deixa a
 * pessoa anexar o arquivo a uma despesa que já existe ou marcar "Não é despesa". Quem grava são só as RPCs da 0191
 * (agente_despesas_anexar_documento e agente_despesas_descartar_documento): a tela nunca cria nem altera despesa.
 * Aqui ficam os rótulos, a formatação, a mensagem de cada erro das RPCs e a busca de despesas para anexar.
 */
import { matchBusca } from "./busca";
import { dataHoraCurtaBrasilia } from "./data-brasilia";
import { isDespesa, isStatusPago, normalizeStatus } from "./financeiro-utils";

/** Tipos do documento (agente_despesas_documento.tipo) e o rótulo na tela. */
export const TIPOS_DOCUMENTO = {
  nota_fiscal: "Nota fiscal",
  recibo: "Recibo",
  boleto: "Boleto",
  comprovante: "Comprovante",
};

export function rotuloDoTipo(tipo) {
  return TIPOS_DOCUMENTO[tipo] || "Documento";
}

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** Valor em reais; sem valor lido (null) vira "—", e não "R$ 0,00". */
export function formatarValor(valor) {
  if (valor === null || valor === undefined || valor === "") return "—";
  const n = Number(valor);
  return Number.isFinite(n) ? BRL.format(n) : "—";
}

/**
 * Data sem hora do banco ("2026-12-02") → "02/12/2026". Não passa por `new Date()`: meia-noite UTC no fuso do
 * Brasil mostraria o dia anterior. Vazio ou fora do formato → "—".
 */
export function formatarData(valor) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(valor ?? ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
}

/** Chegada do documento (timestamptz): data e hora de Brasília, qualquer que seja o fuso do aparelho. */
export function formatarRecebidoEm(valor) {
  return dataHoraCurtaBrasilia(valor) || "—";
}

/** CNPJ (14 dígitos) ou CPF (11) com a máscara; outro tamanho → "". */
export function formatarDocumentoPessoa(valor) {
  const d = String(valor ?? "").replace(/\D/g, "");
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  return "";
}

/** Situação da despesa como a aba Despesas mostra (pago/realizado = "Pago"). */
export function rotuloDoStatus(status) {
  if (isStatusPago(status)) return "Pago";
  if (normalizeStatus(status) === "cancelado") return "Cancelado";
  return "Em aberto";
}

/** A agente_despesas_documentos_tela() devolve no máximo tantos documentos (os mais recentes). */
export const LIMITE_DA_LISTA = 200;

const instante = (valor) => {
  const t = Date.parse(valor ?? "");
  return Number.isNaN(t) ? null : t;
};

/**
 * Resposta da agente_despesas_documentos_tela() → lista da tela, mais recentes primeiro (chegada). O banco já
 * devolve nessa ordem; aqui a ordem é garantida de novo (sem data vai para o fim; empate mantém a ordem do banco).
 */
export function documentosDaResposta(data) {
  const lista = Array.isArray(data) ? data : [];
  return lista
    .filter((d) => d && typeof d === "object" && d.id)
    .map((d, i) => ({ d, i, t: instante(d.recebido_em) }))
    .sort((a, b) => {
      if (a.t === b.t) return a.i - b.i;
      if (a.t === null) return 1;
      if (b.t === null) return -1;
      return b.t - a.t;
    })
    .map(({ d }) => d);
}

/** Candidatas gravadas do documento (só as com transacao_id, sem repetir), na ordem que o banco mandou. */
export function candidatasDoDocumento(doc) {
  const lista = Array.isArray(doc?.candidatas) ? doc.candidatas : [];
  const vistas = new Set();
  return lista.filter((c) => {
    if (!c || typeof c !== "object" || !c.transacao_id || vistas.has(c.transacao_id)) return false;
    vistas.add(c.transacao_id);
    return true;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Busca de despesa para anexar
// ---------------------------------------------------------------------------------------------------------------

/** Menor texto que dispara a busca (como a busca do agente, §5.10). */
export const BUSCA_MIN = 2;
/** Mesma folga de valor das candidatas e da busca do agente (§5.9 e §5.10): abs(valor - procurado) <= 0,10. */
export const FOLGA_DE_VALOR = 0.1;
/** No máximo tantas despesas na lista da busca. */
export const BUSCA_LIMITE = 30;

/**
 * Texto da busca lido como valor em reais: "120", "120,5", "R$ 1.234,56", "1.234" (mil duzentos e trinta e
 * quatro) ou "12.50". Texto que não é só número → null (a busca fica só por descrição e fornecedor).
 */
export function valorDaBusca(texto) {
  let t = String(texto ?? "")
    .replace(/R\$/gi, "")
    .replace(/\s/g, "");
  if (!/^\d[\d.,]*$/.test(t)) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Despesa viva da empresa, a mesma base das candidatas do agente (§5.9): tipo despesa, não excluída e não
 * cancelada. A RPC de anexar confere de novo no banco (tipo despesa e não excluída).
 */
export function ehDespesaViva(t) {
  return (
    !!t && !!t.id && isDespesa(t) && !t.deleted_at && normalizeStatus(t.status) !== "cancelado"
  );
}

const dataDaDespesa = (d) => String(d?.data || d?.data_vencimento || "");

/**
 * Procura, nas despesas já carregadas pelo Financeiro, as que casam com o texto: valor com a folga de R$ 0,10
 * (quando o texto é um número) ou descrição e fornecedor (todos os termos, sem acento). As de mesmo valor vêm
 * primeiro; depois, as mais recentes. `ignorar` = ids que a tela já mostra (as candidatas). Cada item tem o
 * formato das candidatas do banco, para a mesma linha da tela servir às duas listas.
 */
export function buscarDespesas(
  transacoes,
  texto,
  { fornecedores = [], ignorar = [], limite = BUSCA_LIMITE } = {}
) {
  const busca = String(texto ?? "").trim();
  if (busca.length < BUSCA_MIN) return [];
  const valor = valorDaBusca(busca);
  const nomes = new Map(
    (Array.isArray(fornecedores) ? fornecedores : [])
      .filter((f) => f && f.id)
      .map((f) => [f.id, f.nome_razao || f.nome_fantasia || ""])
  );
  const fora = new Set(ignorar);
  const achadas = [];
  for (const t of Array.isArray(transacoes) ? transacoes : []) {
    if (!ehDespesaViva(t) || fora.has(t.id)) continue;
    const fornecedor = t.fornecedor_nome || nomes.get(t.fornecedor_id) || "";
    const mesmoValor =
      valor !== null &&
      Number.isFinite(Number(t.valor)) &&
      Math.abs(Number(t.valor) - valor) <= FOLGA_DE_VALOR + 1e-9;
    if (!mesmoValor && !matchBusca(busca, t.descricao, fornecedor)) continue;
    achadas.push({
      transacao_id: t.id,
      descricao: t.descricao || "",
      fornecedor_nome: fornecedor,
      projeto_nome: t.projeto_nome || "",
      valor: t.valor,
      status: t.status,
      data: t.data || null,
      data_vencimento: t.data_vencimento || null,
      mesmo_valor: mesmoValor,
    });
  }
  achadas.sort(
    (a, b) =>
      Number(b.mesmo_valor) - Number(a.mesmo_valor) ||
      dataDaDespesa(b).localeCompare(dataDaDespesa(a))
  );
  return achadas.slice(0, Math.max(0, limite));
}

// ---------------------------------------------------------------------------------------------------------------
// "Não é despesa": motivo
// ---------------------------------------------------------------------------------------------------------------

export const MOTIVO_MIN = 3;
export const MOTIVO_MAX = 300;

/** Tamanho do motivo como o banco conta (char_length do texto sem espaços nas pontas: emoji conta 1). */
export function tamanhoDoMotivo(texto) {
  return [...String(texto ?? "").trim()].length;
}

/** null = motivo bom; senão, o que falta (a RPC recusa fora de 3 a 300 caracteres). */
export function problemaDoMotivo(texto) {
  const n = tamanhoDoMotivo(texto);
  if (n === 0) return "Escreva o motivo";
  if (n < MOTIVO_MIN) return `O motivo precisa de pelo menos ${MOTIVO_MIN} caracteres`;
  if (n > MOTIVO_MAX) return `O motivo pode ter no máximo ${MOTIVO_MAX} caracteres`;
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Erros e sucesso das RPCs
// ---------------------------------------------------------------------------------------------------------------

/** Mensagem de cada código das RPCs da 0191 ('agente_despesas:<codigo>'). */
export const MENSAGENS_DE_ERRO = {
  documento_nao_encontrado: "Documento não encontrado. Ele pode já ter saído da lista",
  documento_ja_resolvido: "Este documento já foi resolvido",
  despesa_invalida:
    "Esta despesa não pode receber o documento: ela foi excluída ou não é uma despesa",
  acesso: "Você não tem permissão para Financeiro → Despesas",
  "campo:p_motivo": "Escreva o motivo com 3 a 300 caracteres",
  "referencia:arquivo_ref":
    "O arquivo deste documento não está na pasta esperada. Avise o administrador do sistema",
};

const SEM_FUNCAO = /could not find the function/i;
const SEM_REDE = /failed to fetch|networkerror|network request failed|load failed/i;

/** Código do erro da RPC ('agente_despesas:documento_ja_resolvido' → 'documento_ja_resolvido'); senão null. */
export function codigoDoErro(erro) {
  const msg = typeof erro === "string" ? erro : erro?.message || "";
  const m = /agente_despesas:([a-z_]+(?::[a-z0-9_]+)?)/i.exec(msg);
  return m ? m[1] : null;
}

/** Mensagem em português para o erro de uma RPC da tela. */
export function mensagemDeErro(erro) {
  if (!erro) return "Não foi possível concluir. Tente de novo";
  const msg = typeof erro === "string" ? erro : erro.message || "";
  const codigo = codigoDoErro(erro);
  if (codigo && MENSAGENS_DE_ERRO[codigo]) return MENSAGENS_DE_ERRO[codigo];
  if (erro.code === "PGRST202" || SEM_FUNCAO.test(msg)) {
    return "Esta tela precisa de uma atualização do banco de dados (migração 0191) que ainda não foi aplicada. Avise o administrador do sistema";
  }
  if (SEM_REDE.test(msg)) return "Sem conexão com o servidor. Verifique a internet e tente de novo";
  if (erro.code === "42501") return MENSAGENS_DE_ERRO.acesso;
  if (codigo) return `Não foi possível concluir (${codigo})`;
  return msg ? `Não foi possível concluir: ${msg}` : "Não foi possível concluir. Tente de novo";
}

/** O documento saiu da lista (resolvido em outro lugar ou não existe mais): a tela recarrega a lista. */
export function erroTiraDaLista(erro) {
  const codigo = codigoDoErro(erro);
  return codigo === "documento_nao_encontrado" || codigo === "documento_ja_resolvido";
}

export function mensagemAoAnexar(resposta) {
  return resposta?.ja_estava
    ? "Este documento já estava nesta despesa"
    : "Documento anexado à despesa";
}

export function mensagemAoDescartar(resposta) {
  return resposta?.ja_estava
    ? "Este documento já estava marcado como não despesa"
    : "Documento marcado como não despesa";
}
