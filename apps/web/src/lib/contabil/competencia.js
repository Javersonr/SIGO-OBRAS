// Regime de competência: a nota fiscal lança o custo ou a receita na data de
// emissão; o pagamento e o recebimento só baixam a dívida (ou o crédito).

import { centavos } from "./dinheiro";
import { casarDocumentos } from "./documentos";

export const ORIGEM_NOTA = "sigo_nota";

const RECEBIDAS = ["NFe_recebida", "NFSe_recebida"];
const EMITIDAS = ["NFe_emitida", "NFSe_emitida"];
export const TIPOS_DE_NOTA = [...RECEBIDAS, ...EMITIDAS];

// 'despesa' = compra nossa; 'receita' = venda nossa; null = não entra
export function direcaoDaNota(nota) {
  if (RECEBIDAS.includes(nota?.tipo)) return "despesa";
  if (EMITIDAS.includes(nota?.tipo)) return "receita";
  return null;
}

export function notaValida(nota) {
  return !!nota && !nota.deleted_at && nota.status !== "Cancelada" && nota.status !== "Inutilizada";
}

// Mercadoria que circula sem ser compra nem venda.
const SO_CIRCULA =
  /remessa|devolu|retorno|comodato|demonstra|conserto|bonifica|transfer[eê]ncia|amostra/i;

export function pareceSoCirculacao(nota) {
  const natureza = String(nota?.natureza_operacao || "");
  return SO_CIRCULA.test(natureza) && !/venda|compra|presta/i.test(natureza);
}

// A nota gera lançamento de custo/receita? A decisão da pessoa manda.
// tratamento: linha de contabil_nota_tratamento ({ lancar, categoria_id, ... })
export function notaLancavel(nota, tratamento) {
  if (!notaValida(nota) || !direcaoDaNota(nota)) return false;
  if (!(Number(nota.valor_total) > 0) || !nota.data_emissao) return false;
  if (tratamento && typeof tratamento.lancar === "boolean") return tratamento.lancar;
  return !pareceSoCirculacao(nota);
}

// Nota de antes dos saldos de abertura: o efeito dela já está no balanço.
export function antesDaAbertura(nota, dataAbertura) {
  return !!dataAbertura && String(nota.data_emissao).slice(0, 10) < dataAbertura;
}

// A nota herda categoria, centro de custo e obra do pagamento ligado a ela.
// Vários pagamentos: vale o de maior valor (empate: menor id, para não oscilar).
export function classificacaoDaNota(movimentos, tratamento) {
  const [maior] = (movimentos || [])
    .filter((m) => m.categoria_id || m.projeto_id || m.centro_custo_id)
    .sort(
      (a, b) =>
        centavos(b.valor) - centavos(a.valor) ||
        String(a.id ?? "").localeCompare(String(b.id ?? ""))
    );
  return {
    categoria_id: tratamento?.categoria_id ?? maior?.categoria_id ?? null,
    centro_custo_id: maior?.centro_custo_id ?? null,
    projeto_id: maior?.projeto_id ?? null,
  };
}

export function eventoDeNota(nota, classificacao = {}) {
  const compra = direcaoDaNota(nota) === "despesa";
  return {
    origem: ORIGEM_NOTA,
    origem_id: nota.id,
    tipo: compra ? "nota_recebida" : "nota_emitida",
    valor: Number(nota.valor_total),
    data: String(nota.data_emissao).slice(0, 10),
    conta_financeira_id: null,
    conta_destino_id: null,
    categoria_id: classificacao.categoria_id ?? null,
    centro_custo_id: classificacao.centro_custo_id ?? null,
    projeto_id: classificacao.projeto_id ?? null,
    contraparte_cnpj: (compra ? nota.emit_cnpj : nota.dest_cnpj) || null,
    contraparte_nome: (compra ? nota.emit_nome : nota.dest_nome) || null,
    descricao: nota.numero ? `NF ${nota.numero}` : "Nota sem número",
  };
}

// Mesma regra do pagamento × nota recebida, agora recebimento × nota emitida:
// quem interessa na nota é o destinatário (o cliente).
export function casarRecebimentos(receitas, emitidas, vinculos = []) {
  const r = casarDocumentos(
    (receitas || []).map((e) => ({ ...e, tipo: "despesa" })),
    (emitidas || []).map((n) => ({ ...n, emit_cnpj: n.dest_cnpj })),
    vinculos
  );
  const porId = new Map((emitidas || []).map((n) => [n.id, n]));
  return {
    sugestoes: r.sugestoes.map((s) => ({
      ...s,
      motivo: s.motivo
        .replace("Pagamento sem CNPJ do fornecedor", "Recebimento sem CNPJ do cliente")
        .replace("valor pago", "valor recebido"),
    })),
    notasSemRecebimento: r.notasSemPagamento.map((n) => porId.get(n.id)),
  };
}

// Quanto de cada nota já foi usado, em qualquer mês: vínculos feitos na conferência
// mais a transação a que o Financeiro ligou a nota (sem contar a mesma duas vezes).
// vinculos: [{ nota_id, valor, origem_id }]; transacaoPorId: Map(id -> { valor })
export function consumoDasNotas(notas, vinculos, transacaoPorId) {
  const consumo = vinculos.filter((v) => v.nota_id);
  const explicito = new Map();
  for (const v of consumo) {
    const k = `${v.nota_id}:${v.origem_id}`;
    explicito.set(k, (explicito.get(k) || 0) + centavos(v.valor));
  }
  for (const n of notas) {
    const tx = n.transacao_id ? transacaoPorId.get(n.transacao_id) : null;
    if (!tx) continue;
    const total = Math.min(centavos(Math.abs(tx.valor)), centavos(n.valor_total));
    const resto = total - (explicito.get(`${n.id}:${tx.id}`) || 0);
    if (resto > 0) consumo.push({ nota_id: n.id, valor: resto / 100, origem_id: tx.id });
  }
  return consumo;
}

export function saldoDasNotas(notas, consumo) {
  const usado = new Map();
  for (const c of consumo) usado.set(c.nota_id, (usado.get(c.nota_id) || 0) + centavos(c.valor));
  return new Map(
    notas.map((n) => [n.id, Math.max(0, centavos(n.valor_total) - (usado.get(n.id) || 0)) / 100])
  );
}
