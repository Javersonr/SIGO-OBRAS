// Conferência de documento: todo pagamento tem nota fiscal, outro documento
// válido, ou fica pendente para alguém conferir.

import { centavos, reais, diasEntre, soDigitos } from "./dinheiro";

export const REGRAS_DOCUMENTO = ["exige_nota", "aceita_outro", "nao_exige"];

// Categoria sem regra definida exige nota: errar para o lado de pedir o
// documento é mais seguro do que deixar passar pagamento sem comprovação.
export const REGRA_PADRAO = "exige_nota";

export const SITUACOES = {
  nao_exige: "Não exige documento",
  com_nota: "Com nota fiscal",
  com_outro_documento: "Com outro documento",
  sem_documento: "Sem documento",
  divergente: "Divergente",
  justificado: "Justificado",
};

// Situações em que a despesa ainda não pode ir para a conta definitiva.
export function situacaoPendente(situacao) {
  return situacao === "sem_documento" || situacao === "divergente";
}

// vinculos: [{ tipo: 'nota' | 'outro', valor, emit_cnpj? }]
// O valor do vínculo é a parte DESTE pagamento coberta pelo documento
// (uma nota de 1.000 paga em duas vezes gera dois vínculos de 500).
export function situacaoDocumento(evento, vinculos, regra, justificado = false) {
  if (evento.tipo === "transferencia" || evento.tipo === "imposto_retido") return "nao_exige";
  const r = REGRAS_DOCUMENTO.includes(regra) ? regra : REGRA_PADRAO;
  if (r === "nao_exige") return "nao_exige";

  const lista = vinculos || [];
  const notas = lista.filter((v) => v.tipo === "nota");
  const outros = lista.filter((v) => v.tipo === "outro");

  if (notas.length > 0) {
    const coberto = notas.reduce((s, v) => s + centavos(v.valor), 0);
    const cnpjEvento = soDigitos(evento.contraparte_cnpj);
    const cnpjErrado =
      cnpjEvento.length === 14 &&
      notas.some((v) => {
        const c = soDigitos(v.emit_cnpj);
        return c.length === 14 && c !== cnpjEvento;
      });
    if (cnpjErrado || coberto !== centavos(evento.valor)) {
      return justificado ? "justificado" : "divergente";
    }
    return "com_nota";
  }

  if (outros.length > 0 && r === "aceita_outro") return "com_outro_documento";
  return justificado ? "justificado" : "sem_documento";
}

// ---------------------------------------------------------------------------
// Casamento automático pagamento × nota (regra fixa; a IA só entra no que sobrar)
// ---------------------------------------------------------------------------

const PADRAO = {
  diasAntes: 120, // nota emitida até 120 dias antes do pagamento
  diasDepois: 10, // ou até 10 dias depois (pagamento antecipado)
  maxParcelas: 12,
  maxNotasPorPagamento: 4,
  maxCandidatasCombinacao: 12,
};

function dentroDaJanela(nota, evento, o) {
  if (!nota.data_emissao || !evento.data) return true;
  const d = diasEntre(nota.data_emissao, evento.data); // > 0 = nota antes do pagamento
  return d <= o.diasAntes && d >= -o.diasDepois;
}

function distancia(nota, evento) {
  if (!nota.data_emissao || !evento.data) return 9999;
  return Math.abs(diasEntre(nota.data_emissao, evento.data));
}

// Procura um subconjunto de notas (2 a max) cuja soma dos saldos dá o valor.
function combinacao(candidatas, alvo, max) {
  const achados = [];
  const n = candidatas.length;
  function busca(inicio, restante, escolhidas) {
    if (achados.length > 1) return; // mais de uma solução = ambíguo
    if (restante === 0 && escolhidas.length >= 2) {
      achados.push([...escolhidas]);
      return;
    }
    if (restante <= 0 || escolhidas.length >= max) return;
    for (let i = inicio; i < n; i++) {
      escolhidas.push(candidatas[i]);
      busca(i + 1, restante - candidatas[i].saldo, escolhidas);
      escolhidas.pop();
    }
  }
  busca(0, alvo, []);
  return achados.length === 1 ? achados[0] : null;
}

// eventos: despesas ainda sem nota vinculada
// notas: notas recebidas { id, emit_cnpj, emit_nome, valor_total, data_emissao }
// vinculosExistentes: [{ nota_id, valor }] já gravados (qualquer evento)
export function casarDocumentos(eventos, notas, vinculosExistentes = [], opcoes = {}) {
  const o = { ...PADRAO, ...opcoes };

  const usado = new Map();
  for (const v of vinculosExistentes) {
    if (!v.nota_id) continue;
    usado.set(v.nota_id, (usado.get(v.nota_id) || 0) + centavos(v.valor));
  }
  const livres = (notas || [])
    .map((n) => ({
      nota: n,
      cnpj: soDigitos(n.emit_cnpj),
      total: centavos(n.valor_total),
      saldo: centavos(n.valor_total) - (usado.get(n.id) || 0),
    }))
    .filter((n) => n.total > 0);

  const sugestoes = [];
  const consumir = (item, valor) => {
    item.saldo -= valor;
  };

  const pendentes = [...(eventos || [])]
    .filter((e) => e.tipo === "despesa" && centavos(e.valor) > 0)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)));

  for (const evento of pendentes) {
    const alvo = centavos(evento.valor);
    const cnpj = soDigitos(evento.contraparte_cnpj);
    const id = evento.id ?? `${evento.origem}:${evento.origem_id}`;
    const naJanela = livres.filter((n) => n.saldo > 0 && dentroDaJanela(n.nota, evento, o));

    if (cnpj.length === 14) {
      const doFornecedor = naJanela
        .filter((n) => n.cnpj === cnpj)
        .sort((a, b) => distancia(a.nota, evento) - distancia(b.nota, evento));

      // 1. valor exato (nota inteira ou o que resta dela)
      const exatas = doFornecedor.filter((n) => n.saldo === alvo);
      if (exatas.length >= 1) {
        const item = exatas[0];
        consumir(item, alvo);
        sugestoes.push({
          evento_id: id,
          vinculos: [{ nota_id: item.nota.id, valor: reais(alvo) }],
          confianca: exatas.length === 1 ? "alta" : "media",
          motivo:
            exatas.length === 1
              ? "Mesmo CNPJ e mesmo valor"
              : "Mesmo CNPJ e mesmo valor; havia mais de uma nota igual, escolhida a de data mais próxima",
        });
        continue;
      }

      // 2. parcela de uma nota maior
      const parcelada = doFornecedor.find((n) => {
        if (n.saldo < alvo) return false;
        for (let p = 2; p <= o.maxParcelas; p++) {
          if (Math.abs(n.total - alvo * p) <= p) return true; // 1 centavo por parcela
        }
        return false;
      });
      if (parcelada) {
        consumir(parcelada, alvo);
        sugestoes.push({
          evento_id: id,
          vinculos: [{ nota_id: parcelada.nota.id, valor: reais(alvo) }],
          confianca: "media",
          motivo: "Mesmo CNPJ; o valor corresponde a uma parcela da nota",
        });
        continue;
      }

      // 3. um pagamento que quita várias notas
      const combo = combinacao(
        doFornecedor.slice(0, o.maxCandidatasCombinacao),
        alvo,
        o.maxNotasPorPagamento
      );
      if (combo) {
        const vinculos = combo.map((item) => ({ nota_id: item.nota.id, valor: reais(item.saldo) }));
        for (const item of combo) consumir(item, item.saldo);
        sugestoes.push({
          evento_id: id,
          vinculos,
          confianca: "media",
          motivo: `Mesmo CNPJ; a soma de ${combo.length} notas dá o valor pago`,
        });
        continue;
      }
      continue; // tem CNPJ e nada casou: não chutar nota de outro fornecedor
    }

    // 4. sem CNPJ no pagamento: só sugere se o valor for único na janela
    const porValor = naJanela.filter((n) => n.saldo === alvo && n.total === alvo);
    if (porValor.length === 1) {
      consumir(porValor[0], alvo);
      sugestoes.push({
        evento_id: id,
        vinculos: [{ nota_id: porValor[0].nota.id, valor: reais(alvo) }],
        confianca: "baixa",
        motivo: "Pagamento sem CNPJ do fornecedor; única nota com o mesmo valor no período",
      });
    }
  }

  // Nota contra a empresa sem nenhum pagamento (nem vinculado, nem sugerido).
  const notasSemPagamento = livres
    .filter((n) => n.saldo === n.total && !usado.has(n.nota.id))
    .map((n) => n.nota);

  return { sugestoes, notasSemPagamento };
}
