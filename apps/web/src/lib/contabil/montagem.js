// Junta o Financeiro com os mapeamentos e os documentos e devolve, para cada
// movimento, o evento, a situação do documento e as partidas que ele deve ter.

import { eventosDeTransacao, eventoDeTransferencia, chaveDoEvento } from "./eventos";
import { situacaoDocumento, situacaoPendente } from "./documentos";
import { antesDaAbertura, direcaoDaNota, eventoDeNota, notaLancavel } from "./competencia";
import { gerarPartidas } from "./partidas";
import { centavos, reais } from "./dinheiro";

// Sem regra cadastrada, pagamento e recebimento pedem nota: em regime de
// competência, um recebimento sem nota pode ser receita que já foi lançada.
export function regraPadrao() {
  return "exige_nota";
}

// Documentos que o Financeiro já guarda e valem para a conferência,
// sem ninguém precisar vincular de novo.
const NOTA_ANEXADA = ["notafiscal", "nf", "nfe", "nfse"];
const tipoDoAnexo = (a) =>
  String(a.tipo || "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

// chaveNfe: a despesa veio do XML da nota (a chave comprova, mesmo sem a nota cadastrada)
export function vinculosImplicitos(evento, { anexos = [], notas = [], chaveNfe } = {}) {
  const lista = [];
  let falta = centavos(evento.valor);
  for (const nota of notas) {
    // nota maior que o pagamento = pagamento parcial (parcela), cobre o pagamento todo
    const total = centavos(nota.valor_total);
    // parcela de uma compra com várias notas: elas cobrem a parcela juntas, não cada uma
    const pago = evento.origem_parcela > 0 ? falta : centavos(evento.valor);
    if (pago <= 0) break;
    falta -= Math.min(total, pago);
    lista.push({
      tipo: "nota",
      nota_id: nota.id,
      valor: reais(total >= pago ? pago : total),
      emit_cnpj: (evento.tipo === "despesa" ? nota.emit_cnpj : nota.dest_cnpj) ?? null,
      implicito: true,
    });
  }
  let temNota = lista.length > 0;
  for (const anexo of chaveNfe ? [{ tipo: "nfe" }, ...anexos] : anexos) {
    const tipo = tipoDoAnexo(anexo);
    if (NOTA_ANEXADA.includes(tipo)) {
      if (!temNota)
        lista.push({
          tipo: "nota",
          valor: evento.valor,
          emit_cnpj: null,
          implicito: true,
          so_anexo: true, // PDF anexado, sem a nota cadastrada: não há data de emissão
        });
      temNota = true;
    } else if (tipo === "recibo" || tipo === "documento") {
      lista.push({ tipo: "outro", valor: evento.valor, implicito: true });
    }
    // "comprovante" é comprovante de pagamento (PIX, TED): prova que pagou, não o que comprou
  }
  return lista;
}

// Junta o que a pessoa vinculou com o que já estava no Financeiro, sem contar
// duas vezes a mesma nota (nem o PDF dela).
function juntarVinculos(gravados, implicitos) {
  const ids = new Set(gravados.map((v) => v.nota_id).filter(Boolean));
  const temNota = gravados.some((v) => v.tipo === "nota");
  return [
    ...gravados,
    ...implicitos.filter((v) => !(v.nota_id && ids.has(v.nota_id)) && !(v.so_anexo && temNota)),
  ];
}

// notas: as que devem ter lançamento próprio neste cálculo [{ nota, classificacao }]
// notaPorId / tratamentoPorNota: para saber se o vínculo baixa uma dívida lançada
// destinoPorChave: Map(chave do recebimento -> 'saldo_anterior' | 'receita')
export function montarDesejados({
  transacoes = [],
  transferencias = [],
  notas = [],
  cnpjPorFornecedor,
  cnpjPorCliente,
  mapas,
  regraDaCategoria,
  vinculosPorChave,
  anexosPorTransacao,
  notasPorTransacao,
  notaPorId,
  tratamentoPorNota,
  destinoPorChave,
  justificados,
  dataAbertura,
  noPeriodo,
}) {
  const saida = [];

  const incluir = (evento, extras) => {
    if (!evento) return;
    const chave = chaveDoEvento(evento);
    const regra = regraDaCategoria?.get?.(evento.categoria_id) ?? regraPadrao();
    const vinculos = juntarVinculos(
      vinculosPorChave?.get?.(chave) || [],
      vinculosImplicitos(evento, extras)
    );
    const destino = evento.tipo === "receita" ? (destinoPorChave?.get?.(chave) ?? null) : null;
    const situacao = situacaoDocumento(
      evento,
      vinculos,
      regra,
      !!destino || (justificados?.has?.(chave) ?? false)
    );
    let baixa = 0;
    for (const v of vinculos) {
      const nota = v.nota_id ? notaPorId?.get?.(v.nota_id) : null;
      const mesmoSentido = nota && direcaoDaNota(nota) === evento.tipo;
      if (mesmoSentido && notaLancavel(nota, tratamentoPorNota?.get?.(nota.id))) {
        baixa += centavos(v.valor);
      }
    }
    const { partidas, avisos } = gerarPartidas(evento, situacao, mapas, {
      baixa: reais(baixa),
      destino: baixa > 0 ? null : destino,
    });
    saida.push({ evento, situacao, regra, vinculos, partidas, avisos });
  };

  for (const { nota, classificacao } of notas) {
    if (!notaLancavel(nota, tratamentoPorNota?.get?.(nota.id))) continue;
    if (antesDaAbertura(nota, dataAbertura)) continue;
    const evento = eventoDeNota(nota, classificacao);
    const { partidas, avisos } = gerarPartidas(evento, "com_nota", mapas);
    saida.push({ evento, situacao: "com_nota", regra: null, vinculos: [], partidas, avisos });
  }
  for (const tx of transacoes) {
    for (const evento of eventosDeTransacao(tx, { cnpjPorFornecedor, cnpjPorCliente })) {
      if (noPeriodo && !noPeriodo(evento.data)) continue; // parcela de outro mês
      incluir(evento, {
        anexos: anexosPorTransacao?.get?.(tx.id) || [],
        notas: notasPorTransacao?.get?.(tx.id) || [],
        chaveNfe: tx.chave_nfe,
      });
    }
  }
  for (const tr of transferencias) incluir(eventoDeTransferencia(tr), {});
  return saida;
}

export function soTemAnexo(d) {
  const notas = d.vinculos.filter((v) => v.tipo === "nota");
  return notas.length > 0 && notas.every((v) => v.so_anexo);
}

// O pagamento tem o PDF da nota, e uma nota igual já está cadastrada e lançada:
// sem ligar as duas, o custo entraria duas vezes. Fica divergente até alguém ligar
// (ou justificar que são notas diferentes).
export function exigirLigacaoDosAnexos(desejados, sugestoes, mapas, justificados) {
  return desejados.map((d) => {
    const s = sugestoes.get(chaveDoEvento(d.evento));
    if (!soTemAnexo(d) || !s || s.confianca === "baixa") return d;
    if (justificados?.has?.(chaveDoEvento(d.evento))) return d;
    const { partidas, avisos } = gerarPartidas(d.evento, "divergente", mapas);
    return {
      ...d,
      situacao: "divergente",
      partidas,
      avisos: [...avisos, "A nota anexada parece já estar cadastrada: ligue as duas"],
    };
  });
}

// O que falta para o mês poder fechar, em números.
export function resumoDoMes(desejados) {
  const r = {
    movimentos: 0,
    notas: 0,
    recebimentos_pendentes: 0,
    sem_documento: 0,
    divergentes: 0,
    justificados: 0,
    sem_categoria_mapeada: 0,
    sem_banco_mapeado: 0,
    valor_pendente: 0,
  };
  let pendente = 0;
  for (const d of desejados) {
    if (d.evento.tipo === "nota_recebida" || d.evento.tipo === "nota_emitida") r.notas++;
    else r.movimentos++;
    if (d.situacao === "justificado") r.justificados++;
    if (situacaoPendente(d.situacao) && d.evento.tipo === "receita") {
      r.recebimentos_pendentes++;
    } else if (situacaoPendente(d.situacao)) {
      if (d.situacao === "sem_documento") r.sem_documento++;
      else r.divergentes++;
      pendente += centavos(d.evento.valor);
    }
    if (d.avisos.some((a) => a.includes("ategoria") || a.includes("sem categoria")))
      r.sem_categoria_mapeada++;
    if (d.avisos.some((a) => a.includes("Conta bancária"))) r.sem_banco_mapeado++;
  }
  r.valor_pendente = reais(pendente);
  return r;
}
