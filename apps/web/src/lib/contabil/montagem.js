// Junta o Financeiro com os mapeamentos e os documentos e devolve, para cada
// movimento, o evento, a situação do documento e as partidas que ele deve ter.

import { eventoDeTransacao, eventoDeTransferencia, chaveDoEvento } from "./eventos";
import { situacaoDocumento } from "./documentos";
import { gerarPartidas } from "./partidas";
import { centavos, reais } from "./dinheiro";

// Sem regra cadastrada: pagamento exige nota; recebimento não trava o mês
// (a conferência da nota emitida entra com a apuração dos impostos).
export function regraPadrao(tipo) {
  return tipo === "despesa" ? "exige_nota" : "nao_exige";
}

// Documentos que o Financeiro já guarda e valem para a conferência,
// sem ninguém precisar vincular de novo.
export function vinculosImplicitos(evento, { anexos = [], notas = [] } = {}) {
  const lista = [];
  for (const nota of notas) {
    // nota maior que o pagamento = pagamento parcial (parcela), cobre o pagamento todo
    const total = centavos(nota.valor_total);
    const pago = centavos(evento.valor);
    lista.push({
      tipo: "nota",
      nota_id: nota.id,
      valor: reais(total >= pago ? pago : total),
      emit_cnpj: evento.tipo === "despesa" ? nota.emit_cnpj : null,
      implicito: true,
    });
  }
  const temNota = lista.length > 0;
  for (const anexo of anexos) {
    if (anexo.tipo === "nota_fiscal") {
      if (!temNota)
        lista.push({ tipo: "nota", valor: evento.valor, emit_cnpj: null, implicito: true });
    } else if (anexo.tipo === "recibo" || anexo.tipo === "documento") {
      lista.push({ tipo: "outro", valor: evento.valor, implicito: true });
    }
    // "comprovante" é comprovante de pagamento (PIX, TED): prova que pagou, não o que comprou
  }
  return lista;
}

export function montarDesejados({
  transacoes = [],
  transferencias = [],
  cnpjPorFornecedor,
  cnpjPorCliente,
  mapas,
  regraDaCategoria,
  vinculosPorChave,
  anexosPorTransacao,
  notasPorTransacao,
  justificados,
}) {
  const saida = [];

  const incluir = (evento, extras) => {
    if (!evento) return;
    const chave = chaveDoEvento(evento);
    const regra = regraDaCategoria?.get?.(evento.categoria_id) ?? regraPadrao(evento.tipo);
    const vinculos = [
      ...(vinculosPorChave?.get?.(chave) || []),
      ...vinculosImplicitos(evento, extras),
    ];
    const situacao = situacaoDocumento(
      evento,
      vinculos,
      regra,
      justificados?.has?.(chave) ?? false
    );
    const { partidas, avisos } = gerarPartidas(evento, situacao, mapas);
    saida.push({ evento, situacao, regra, vinculos, partidas, avisos });
  };

  for (const tx of transacoes) {
    incluir(eventoDeTransacao(tx, { cnpjPorFornecedor, cnpjPorCliente }), {
      anexos: anexosPorTransacao?.get?.(tx.id) || [],
      notas: notasPorTransacao?.get?.(tx.id) || [],
    });
  }
  for (const tr of transferencias) incluir(eventoDeTransferencia(tr), {});
  return saida;
}

// O que falta para o mês poder fechar, em números.
export function resumoDoMes(desejados) {
  const r = {
    movimentos: desejados.length,
    sem_documento: 0,
    divergentes: 0,
    justificados: 0,
    sem_categoria_mapeada: 0,
    sem_banco_mapeado: 0,
    valor_pendente: 0,
  };
  let pendente = 0;
  for (const d of desejados) {
    if (d.situacao === "sem_documento") r.sem_documento++;
    if (d.situacao === "divergente") r.divergentes++;
    if (d.situacao === "justificado") r.justificados++;
    if (d.situacao === "sem_documento" || d.situacao === "divergente")
      pendente += centavos(d.evento.valor);
    if (d.avisos.some((a) => a.includes("ategoria") || a.includes("sem categoria")))
      r.sem_categoria_mapeada++;
    if (d.avisos.some((a) => a.includes("Conta bancária"))) r.sem_banco_mapeado++;
  }
  r.valor_pendente = reais(pendente);
  return r;
}
