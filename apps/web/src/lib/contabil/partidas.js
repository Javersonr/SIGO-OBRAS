// Partidas dobradas: todo lançamento tem débitos e créditos de mesmo total.

import { centavos, reais } from "./dinheiro";
import { situacaoPendente } from "./documentos";

// Contas que o sistema precisa encontrar no plano de contas pela "função".
export const FUNCOES = {
  pendente_documentacao: "Pagamentos pendentes de documentação",
  despesa_a_classificar: "Despesas a classificar",
  receita_a_classificar: "Receitas a classificar",
  disponivel_a_classificar: "Disponibilidades a classificar",
};

// mapas = {
//   contaDaCategoria: Map(categoria_id -> conta_id),
//   contaDoBanco:     Map(conta_financeira_id -> conta_id),
//   funcoes:          { pendente_documentacao, despesa_a_classificar, ... } (conta_id)
// }

function contaDoBanco(id, mapas, avisos) {
  const conta = id ? mapas.contaDoBanco?.get?.(id) : null;
  if (conta) return conta;
  avisos.push("Conta bancária sem conta contábil: lançado em Disponibilidades a classificar");
  return mapas.funcoes?.disponivel_a_classificar ?? null;
}

function contaDaCategoria(evento, mapas, avisos) {
  const conta = evento.categoria_id ? mapas.contaDaCategoria?.get?.(evento.categoria_id) : null;
  if (conta) return conta;
  const despesa = evento.tipo === "despesa";
  avisos.push(
    evento.categoria_id
      ? "Categoria sem conta contábil: lançado em conta a classificar"
      : "Lançamento sem categoria: lançado em conta a classificar"
  );
  return despesa
    ? (mapas.funcoes?.despesa_a_classificar ?? null)
    : (mapas.funcoes?.receita_a_classificar ?? null);
}

function linha(conta_id, natureza, evento) {
  return {
    conta_id,
    natureza,
    valor: reais(centavos(evento.valor)),
    centro_custo_id: evento.centro_custo_id ?? null,
    projeto_id: evento.projeto_id ?? null,
  };
}

export function gerarPartidas(evento, situacao, mapas) {
  const avisos = [];
  let debito;
  let credito;

  if (evento.tipo === "transferencia") {
    debito = contaDoBanco(evento.conta_destino_id, mapas, avisos);
    credito = contaDoBanco(evento.conta_financeira_id, mapas, avisos);
  } else if (evento.tipo === "despesa") {
    credito = contaDoBanco(evento.conta_financeira_id, mapas, avisos);
    if (situacaoPendente(situacao)) {
      debito = mapas.funcoes?.pendente_documentacao ?? null;
      avisos.push("Pagamento sem documento: lançado em conta transitória até ser conferido");
    } else {
      debito = contaDaCategoria(evento, mapas, avisos);
    }
  } else if (evento.tipo === "receita") {
    debito = contaDoBanco(evento.conta_financeira_id, mapas, avisos);
    credito = contaDaCategoria(evento, mapas, avisos);
  } else {
    throw new Error(`Tipo de evento desconhecido: ${evento.tipo}`);
  }

  if (!debito || !credito) {
    throw new Error(
      "Plano de contas incompleto: faltam as contas de apoio (a classificar / pendente de documentação)"
    );
  }
  return { partidas: [linha(debito, "D", evento), linha(credito, "C", evento)], avisos };
}

// Documento chegou depois (ou foi justificado): tira da transitória e leva
// para a despesa definitiva. Usado quando o mês do pagamento já está fechado.
export function gerarRegularizacao(evento, mapas) {
  if (evento.tipo !== "despesa") throw new Error("Regularização só existe para despesa");
  const avisos = [];
  const debito = contaDaCategoria(evento, mapas, avisos);
  const credito = mapas.funcoes?.pendente_documentacao ?? null;
  if (!debito || !credito) throw new Error("Plano de contas incompleto para regularizar");
  return { partidas: [linha(debito, "D", evento), linha(credito, "C", evento)], avisos };
}

export function estornar(partidas) {
  return (partidas || []).map((p) => ({ ...p, natureza: p.natureza === "D" ? "C" : "D" }));
}

export function totais(partidas) {
  let debito = 0;
  let credito = 0;
  for (const p of partidas || []) {
    if (p.natureza === "D") debito += centavos(p.valor);
    else if (p.natureza === "C") credito += centavos(p.valor);
  }
  return { debito, credito };
}

// Devolve a lista de erros; lista vazia = lançamento válido.
export function validarLancamento(partidas, contasPorId) {
  const erros = [];
  const lista = partidas || [];
  if (lista.length < 2) erros.push("Lançamento precisa de pelo menos um débito e um crédito");
  for (const p of lista) {
    if (p.natureza !== "D" && p.natureza !== "C") erros.push("Partida sem natureza (D ou C)");
    if (!(centavos(p.valor) > 0)) erros.push("Partida com valor zero ou negativo");
    const conta = contasPorId?.get?.(p.conta_id);
    if (!conta) erros.push("Partida em conta que não existe no plano de contas");
    else if (conta.tipo !== "analitica")
      erros.push(`Conta ${conta.codigo} é sintética: só conta analítica recebe lançamento`);
    else if (conta.ativo === false) erros.push(`Conta ${conta.codigo} está inativa`);
  }
  const t = totais(lista);
  if (t.debito !== t.credito) {
    erros.push(`Débitos (${reais(t.debito)}) diferentes dos créditos (${reais(t.credito)})`);
  }
  if (lista.length >= 2 && (t.debito === 0 || t.credito === 0)) {
    erros.push("Lançamento precisa ter débito e crédito");
  }
  return [...new Set(erros)];
}
