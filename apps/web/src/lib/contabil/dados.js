// Leitura e gravação da contabilidade. Única parte do módulo que fala com o
// backend; todo cálculo fica nas funções puras ao lado.

import { sigo, supabase } from "@/api/sigoClient";
import { hojeLocalISO } from "@/lib/data-calendario";
import { montarDesejados, resumoDoMes, exigirLigacaoDosAnexos, soTemAnexo } from "./montagem";
import { planejarSincronizacao } from "./sincronizacao";
import {
  chaveDoEvento,
  eventosDeTransacao,
  ORIGEM_TRANSACAO,
  tipoDaTransacao,
  transacaoCancelada,
} from "./eventos";
import {
  ORIGEM_NOTA,
  TIPOS_DE_NOTA,
  casarRecebimentos,
  classificacaoDaNota,
  consumoDasNotas,
  direcaoDaNota,
  notaLancavel,
  notaValida,
  saldoDasNotas,
} from "./competencia";
import { FUNCOES_OBRIGATORIAS } from "./plano-modelo";
import { casarDocumentos } from "./documentos";
import { soDigitos } from "./dinheiro";

const PAGINA = 1000;
const LOTE_IDS = 100;
const LOTE_GRAVAR = 150;
const COLUNAS_NOTA =
  "id,transacao_id,tipo,numero,chave_nfe,emit_cnpj,emit_nome,dest_cnpj,dest_nome,valor_total,data_emissao,natureza_operacao,status,origem_captura,deleted_at";

// O PostgREST devolve no máximo 1000 linhas por pedido: busca até acabar.
async function tudo(montar) {
  const linhas = [];
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await montar().range(de, de + PAGINA - 1);
    if (error) throw error;
    linhas.push(...(data || []));
    if (!data || data.length < PAGINA) return linhas;
  }
}

async function porIds(tabela, coluna, ids, colunas = "*") {
  const linhas = [];
  for (let i = 0; i < ids.length; i += LOTE_IDS) {
    const parte = ids.slice(i, i + LOTE_IDS);
    linhas.push(
      ...(await tudo(() => supabase.from(tabela).select(colunas).in(coluna, parte).order("id")))
    );
  }
  return linhas;
}

function agrupar(linhas, campo) {
  const mapa = new Map();
  for (const l of linhas) {
    const k = l[campo];
    if (k == null) continue;
    if (!mapa.has(k)) mapa.set(k, []);
    mapa.get(k).push(l);
  }
  return mapa;
}

export function limitesDoMes(mes) {
  const [ano, m] = mes.split("-").map(Number);
  const ultimo = new Date(Date.UTC(ano, m, 0)).getUTCDate();
  return { inicio: `${mes}-01`, fim: `${mes}-${String(ultimo).padStart(2, "0")}` };
}

function somarDias(data, dias) {
  const [a, m, d] = data.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
}

// Saldos de abertura que estão valendo (abertura estornada não conta).
async function aberturaVigente(empresaId) {
  const { data, error } = await supabase
    .from("contabil_lancamento")
    .select("id,data")
    .eq("empresa_id", empresaId)
    .eq("tipo", "abertura");
  if (error) throw error;
  if (!data?.length) return null;
  const estornos = await porIds(
    "contabil_lancamento",
    "estorna_id",
    data.map((l) => l.id),
    "id,estorna_id"
  );
  const estornadas = new Set(estornos.map((e) => e.estorna_id));
  return data.find((l) => !estornadas.has(l.id)) || null;
}

// As migrações 0193 e 0194 já foram aplicadas neste banco?
export function moduloNaoInstalado(erro) {
  const texto = `${erro?.code || ""} ${erro?.message || ""}`;
  return /PGRST205|42P01|42703|PGRST204|does not exist|Could not find/i.test(texto);
}

// Tabela da 0205: enquanto ela não estiver no banco, ninguém está autorizado.
async function autorizacoesSemNota(idsTx) {
  try {
    const linhas = await porIds(
      "despesa_sem_nota_autorizacao",
      "transacao_id",
      idsTx,
      "id,transacao_id,revogado_em"
    );
    return linhas.filter((a) => !a.revogado_em);
  } catch (e) {
    if (moduloNaoInstalado(e)) return [];
    throw e;
  }
}

export async function carregarBase(empresaId) {
  const daEmpresa = (tabela, ordem) => () => {
    const q = supabase.from(tabela).select("*").eq("empresa_id", empresaId);
    return ordem ? q.order(ordem) : q.order("id");
  };
  const [contas, mapaCategorias, mapaBancos, periodos, categorias, bancos, config, abertura] =
    await Promise.all([
      tudo(daEmpresa("contabil_plano_conta", "codigo")),
      tudo(daEmpresa("contabil_mapa_categoria")),
      tudo(daEmpresa("contabil_mapa_conta_financeira")),
      tudo(daEmpresa("contabil_periodo", "ano_mes")),
      tudo(() =>
        supabase
          .from("categoria_financeira")
          .select("id,nome,tipo,categoria_pai_id,ativo")
          .eq("empresa_id", empresaId)
          .is("deleted_at", null)
          .order("nome")
      ),
      tudo(() =>
        supabase
          .from("conta_financeira")
          .select("id,nome,tipo,ativo")
          .eq("empresa_id", empresaId)
          .is("deleted_at", null)
          .order("nome")
      ),
      supabase
        .from("empresa_config_fiscal")
        .select("id,contabilidade_ativa")
        .eq("empresa_id", empresaId)
        .maybeSingle(),
      aberturaVigente(empresaId),
    ]);
  if (config.error) throw config.error;

  const funcoes = {};
  for (const c of contas) if (c.funcao) funcoes[c.funcao] = c.id;
  const mapas = {
    contaDaCategoria: new Map(
      mapaCategorias.filter((m) => m.conta_id).map((m) => [m.categoria_id, m.conta_id])
    ),
    contaDoBanco: new Map(mapaBancos.map((m) => [m.conta_financeira_id, m.conta_id])),
    funcoes,
  };
  return {
    contas,
    contasPorId: new Map(contas.map((c) => [c.id, c])),
    mapaCategorias,
    mapaBancos,
    mapas,
    regraDaCategoria: new Map(mapaCategorias.map((m) => [m.categoria_id, m.regra_documento])),
    periodos,
    mesesFechados: new Set(
      periodos.filter((p) => p.status === "fechado").map((p) => String(p.ano_mes).slice(0, 7))
    ),
    categorias,
    bancos,
    ativa: config.data?.contabilidade_ativa === true,
    abertura,
    funcoesQueFaltam: FUNCOES_OBRIGATORIAS.filter((f) => !funcoes[f]),
    planoCompleto: FUNCOES_OBRIGATORIAS.every((f) => funcoes[f]),
  };
}

// Tudo que o mês precisa: Financeiro, documentos e o que já está gravado.
export async function carregarMes(empresaId, mes, base) {
  const { inicio, fim } = limitesDoMes(mes);

  const doMes = (d) => {
    const v = String(d || "").slice(0, 10);
    return v >= inicio && v <= fim;
  };

  const [candidatas, transferencias] = await Promise.all([
    tudo(() =>
      supabase
        .from("transacao_financeira")
        .select(
          "id,tipo,status,valor,data,data_pagamento,conta_id,categoria_id,centro_custo_id,projeto_id,fornecedor_id,fornecedor_nome,cliente_id,cliente_nome,descricao,numero_documento,data_vencimento,parcelado,parcelas,referencia_tipo,chave_nfe,deleted_at"
        )
        .eq("empresa_id", empresaId)
        .is("deleted_at", null)
        // a situação (Pago, pago, Realizado) e as parcelas são conferidas em pagamentosDaTransacao
        .or(
          ["data_pagamento", "data_vencimento", "data"]
            .map((c) => `and(${c}.gte.${inicio},${c}.lte.${fim})`)
            .concat("parcelado.is.true")
            .join(",")
        )
        .order("id")
    ),
    tudo(() =>
      supabase
        .from("transacao_transferencia")
        .select("id,valor,data,descricao,conta_origem_id,conta_destino_id,deleted_at")
        .eq("empresa_id", empresaId)
        .is("deleted_at", null)
        .gte("data", inicio)
        .lte("data", fim)
        .order("id")
    ),
  ]);

  const transacoes = candidatas.filter((t) => eventosDeTransacao(t).some((e) => doMes(e.data)));
  const idsTx = transacoes.map((t) => t.id);
  const idsFornecedor = [...new Set(transacoes.map((t) => t.fornecedor_id).filter(Boolean))];
  const idsCliente = [...new Set(transacoes.map((t) => t.cliente_id).filter(Boolean))];

  const [fornecedores, clientes, anexos, notasDasTx, eventosDoMes, notasJanela] = await Promise.all(
    [
      porIds("fornecedor", "id", idsFornecedor, "id,cnpj"),
      porIds("cliente", "id", idsCliente, "id,documento"),
      porIds("transacao_anexo", "transacao_id", idsTx, "id,transacao_id,tipo,nome,deleted_at"),
      porIds("nota_fiscal_eletronica", "transacao_id", idsTx, COLUNAS_NOTA),
      tudo(() =>
        supabase
          .from("contabil_evento")
          .select("*")
          .eq("empresa_id", empresaId)
          .gte("data", inicio)
          .lte("data", fim)
          .order("id")
      ),
      tudo(() =>
        supabase
          .from("nota_fiscal_eletronica")
          .select(COLUNAS_NOTA)
          .eq("empresa_id", empresaId)
          .in("tipo", TIPOS_DE_NOTA)
          .is("deleted_at", null)
          .gte("data_emissao", somarDias(inicio, -120))
          .lte("data_emissao", somarDias(fim, 10))
          .order("id")
      ),
    ]
  );

  const noMes = (n) => doMes(n.data_emissao);
  // Despesa criada pelo XML: a chave da NF-e liga a nota à transação
  const chaves = (lista) => [...new Set(lista.map((x) => x.chave_nfe).filter(Boolean))];
  const [txPorChave, notasPorChave] = await Promise.all([
    porIds(
      "transacao_financeira",
      "chave_nfe",
      chaves(notasJanela.filter((n) => !n.transacao_id)),
      "id,chave_nfe,empresa_id,deleted_at"
    ),
    porIds("nota_fiscal_eletronica", "chave_nfe", chaves(transacoes), `${COLUNAS_NOTA},empresa_id`),
  ]);
  const idTxDaChave = new Map(
    [...txPorChave.filter((t) => t.empresa_id === empresaId && !t.deleted_at), ...transacoes]
      .filter((t) => t.chave_nfe)
      .map((t) => [t.chave_nfe, t.id])
  );
  const notasDaChave = notasPorChave.filter((n) => n.empresa_id === empresaId && !n.deleted_at);
  for (const n of [...notasJanela, ...notasDaChave]) {
    if (!n.transacao_id) n.transacao_id = idTxDaChave.get(n.chave_nfe) ?? null;
  }
  const idsDoMes = new Set(idsTx);
  const notasLigadas = [
    ...new Map(
      [...notasDasTx, ...notasDaChave, ...notasJanela]
        .filter((n) => idsDoMes.has(n.transacao_id))
        .map((n) => [n.id, n])
    ).values(),
  ];
  const notasDoMes = notasJanela.filter(noMes);
  // eventos que mudaram de mês também precisam ser vistos aqui
  const eventosPorOrigem = await porIds("contabil_evento", "origem_id", [
    ...idsTx,
    ...transferencias.map((t) => t.id),
    ...notasDoMes.map((n) => n.id),
  ]);
  const chavesDoMes = new Set(
    transacoes
      .flatMap((t) => eventosDeTransacao(t))
      .filter((e) => doMes(e.data))
      .map(chaveDoEvento)
  );
  const eventos = [
    ...new Map(
      [
        ...eventosDoMes,
        // parcela paga em outro mês é assunto do outro mês
        ...eventosPorOrigem.filter(
          (e) => e.origem !== ORIGEM_TRANSACAO || chavesDoMes.has(chaveDoEvento(e))
        ),
      ].map((e) => [e.id, e])
    ).values(),
  ];
  const idsEvento = eventos.map((e) => e.id);

  // Vínculos do mês e os de qualquer mês que usem as notas da janela (parcelas)
  const [partidas, vinculos, justificativas, vinculosDasNotas] = await Promise.all([
    porIds("contabil_partida_v", "evento_id", idsEvento),
    porIds("contabil_vinculo_documento", "evento_id", idsEvento),
    porIds("contabil_pendencia_justificativa", "evento_id", idsEvento),
    porIds(
      "contabil_vinculo_documento",
      "nota_id",
      notasJanela.map((n) => n.id),
      "id,evento_id,nota_id,valor"
    ),
  ]);

  const notaPorId = new Map([...notasLigadas, ...notasJanela].map((n) => [n.id, n]));
  const eventoPorId = new Map(eventos.map((e) => [e.id, e]));
  const [notasAntigas, eventosDeFora] = await Promise.all([
    porIds(
      "nota_fiscal_eletronica",
      "id",
      [...new Set(vinculos.map((v) => v.nota_id).filter((id) => id && !notaPorId.has(id)))],
      COLUNAS_NOTA
    ),
    porIds(
      "contabil_evento",
      "id",
      [...new Set(vinculosDasNotas.map((v) => v.evento_id))].filter((id) => !eventoPorId.has(id)),
      "id,origem,origem_id,removido"
    ),
  ]);
  for (const n of notasAntigas) notaPorId.set(n.id, n);
  const eventoDoVinculo = new Map([...eventosDeFora, ...eventos].map((e) => [e.id, e]));
  const vinculosAtivos = vinculosDasNotas
    .map((v) => ({ ...v, evento: eventoDoVinculo.get(v.evento_id) }))
    .filter((v) => v.evento && !v.evento.removido)
    .map((v) => ({ nota_id: v.nota_id, valor: v.valor, origem_id: v.evento.origem_id }));

  // Movimentos ligados às notas: dão a categoria, o centro de custo e a obra delas
  const [movimentos, tratamentos] = await Promise.all([
    porIds(
      "transacao_financeira",
      "id",
      [
        ...new Set([
          ...notasJanela.map((n) => n.transacao_id).filter(Boolean),
          ...vinculosAtivos.map((v) => v.origem_id),
        ]),
      ],
      "id,tipo,status,valor,categoria_id,centro_custo_id,projeto_id,deleted_at"
    ),
    porIds("contabil_nota_tratamento", "nota_id", [...notaPorId.keys()]),
  ]);
  const movimentoPorId = new Map(
    movimentos.filter((m) => !transacaoCancelada(m)).map((m) => [m.id, m])
  );
  const tratamentoPorNota = new Map(tratamentos.map((t) => [t.nota_id, t]));
  const consumo = consumoDasNotas(notasJanela, vinculosAtivos, movimentoPorId);
  const consumoPorNota = agrupar(consumo, "nota_id");
  const notasALancar = notasDoMes.map((nota) => {
    const tipo = direcaoDaNota(nota);
    const ligados = (consumoPorNota.get(nota.id) || [])
      .map((c) => movimentoPorId.get(c.origem_id))
      .filter((m) => m && tipoDaTransacao(m) === tipo);
    return { nota, classificacao: classificacaoDaNota(ligados, tratamentoPorNota.get(nota.id)) };
  });

  const vinculosPorChave = new Map();
  for (const v of vinculos) {
    const e = eventoPorId.get(v.evento_id);
    const nota = notaPorId.get(v.nota_id);
    if (!e || (nota && !notaValida(nota))) continue; // nota cancelada não comprova nada
    const k = chaveDoEvento(e);
    if (!vinculosPorChave.has(k)) vinculosPorChave.set(k, []);
    vinculosPorChave.get(k).push({
      ...v,
      emit_cnpj: (e.tipo === "receita" ? nota?.dest_cnpj : nota?.emit_cnpj) ?? null,
    });
  }
  const justificados = new Set(
    justificativas
      .map((j) => eventoPorId.get(j.evento_id))
      .filter(Boolean)
      .map(chaveDoEvento)
  );

  // Despesa que o Financeiro autorizou sem nota já chega justificada
  const autorizadas = new Set((await autorizacoesSemNota(idsTx)).map((a) => a.transacao_id));
  for (const t of transacoes) {
    if (!autorizadas.has(t.id)) continue;
    for (const e of eventosDeTransacao(t)) justificados.add(chaveDoEvento(e));
  }

  const calculados = montarDesejados({
    transacoes,
    transferencias,
    notas: notasALancar,
    cnpjPorFornecedor: new Map(fornecedores.map((f) => [f.id, f.cnpj])),
    cnpjPorCliente: new Map(clientes.map((c) => [c.id, c.documento])),
    mapas: base.mapas,
    regraDaCategoria: base.regraDaCategoria,
    vinculosPorChave,
    anexosPorTransacao: agrupar(
      anexos.filter((a) => !a.deleted_at),
      "transacao_id"
    ),
    notasPorTransacao: agrupar(notasLigadas.filter(notaValida), "transacao_id"),
    notaPorId,
    tratamentoPorNota,
    destinoPorChave: new Map(
      eventos
        .filter((e) => e.recebimento_destino)
        .map((e) => [chaveDoEvento(e), e.recebimento_destino])
    ),
    justificados,
    dataAbertura: base.abertura?.data ?? null,
    noPeriodo: doMes,
  });

  const partidasPorEvento = agrupar(partidas, "evento_id");
  const gravados = eventos.map((e) => ({ evento: e, partidas: partidasPorEvento.get(e.id) || [] }));

  // Sugestões de nota para o que ainda está sem documento
  const eventoPorChave = new Map(eventos.map((e) => [chaveDoEvento(e), e]));
  const semNota = (tipo) =>
    calculados
      .filter((d) => d.evento.tipo === tipo)
      .filter((d) => d.situacao === "sem_documento" || soTemAnexo(d))
      .map((d) => ({ ...d.evento, id: chaveDoEvento(d.evento) }));
  const lancaveis = (direcao) =>
    notasJanela.filter(
      (n) => direcaoDaNota(n) === direcao && notaLancavel(n, tratamentoPorNota.get(n.id))
    );
  const compras = casarDocumentos(semNota("despesa"), lancaveis("despesa"), consumo);
  const vendas = casarRecebimentos(semNota("receita"), lancaveis("receita"), consumo);
  const sugestoes = new Map(
    [...compras.sugestoes, ...vendas.sugestoes].map((s) => [s.evento_id, s])
  );
  const desejados = exigirLigacaoDosAnexos(calculados, sugestoes, base.mapas, justificados);

  return {
    mes,
    inicio,
    fim,
    desejados,
    gravados,
    eventoPorChave,
    notas: notasJanela.filter(notaValida),
    notasDoMes: notasALancar.filter(({ nota }) => notaValida(nota)),
    notaPorId,
    tratamentoPorNota,
    saldoDaNota: saldoDasNotas(notasJanela, consumo),
    sugestoes,
    notasSemPagamento: compras.notasSemPagamento.filter(noMes),
    notasSemRecebimento: vendas.notasSemRecebimento.filter(noMes),
    justificativas: new Map(justificativas.map((j) => [j.evento_id, j])),
    resumo: resumoDoMes(desejados),
    transacaoPorId: new Map(transacoes.map((t) => [t.id, t])),
  };
}

// Leva o Financeiro do mês para a contabilidade. Pode rodar quantas vezes quiser.
export async function sincronizarMes(empresaId, mes, base, dadosDoMes) {
  if (!base.planoCompleto) {
    throw new Error("Cadastre o plano de contas (com as contas de apoio) antes de sincronizar.");
  }
  if (base.abertura && limitesDoMes(mes).fim < String(base.abertura.data).slice(0, 10)) {
    throw new Error(
      "Este mês é anterior aos saldos de abertura: o resultado dele já está no balanço."
    );
  }
  const dados = dadosDoMes || (await carregarMes(empresaId, mes, base));
  const hoje = hojeLocalISO();
  const { itens, resumo } = planejarSincronizacao({
    desejados: dados.desejados,
    gravados: dados.gravados,
    mesesFechados: base.mesesFechados,
    dataAjuste: hoje,
  });
  if (resumo.ajustes_em_mes_fechado > 0 && base.mesesFechados.has(hoje.slice(0, 7))) {
    throw new Error(
      "Há ajustes de meses fechados e o mês atual também está fechado. Reabra um deles."
    );
  }
  for (let i = 0; i < itens.length; i += LOTE_GRAVAR) {
    const { error } = await supabase.rpc("contabil_gravar_lancamentos", {
      p_empresa_id: empresaId,
      p_itens: itens.slice(i, i + LOTE_GRAVAR),
    });
    if (error) throw error;
  }
  return resumo;
}

// Depois de ligar notas: relança o mês e também os meses em que essas notas já
// estavam lançadas, porque elas herdam a categoria e a obra do pagamento.
export async function sincronizarComNotas(empresaId, mes, base, notaIds = []) {
  const eventos = await porIds(
    "contabil_evento",
    "origem_id",
    [...new Set(notaIds.filter(Boolean))],
    "id,origem,data,removido"
  );
  const meses = new Set(
    eventos
      .filter((e) => e.origem === ORIGEM_NOTA && !e.removido)
      .map((e) => String(e.data).slice(0, 7))
  );
  meses.delete(mes);
  await sincronizarMes(empresaId, mes, base);
  for (const m of [...meses].sort()) await sincronizarMes(empresaId, m, base);
}

// Garante que o evento existe no banco (a conferência vincula por evento_id).
export async function garantirEvento(empresaId, desejado) {
  const evento = { ...desejado.evento, situacao_documento: desejado.situacao, removido: false };
  const { error } = await supabase.rpc("contabil_gravar_lancamentos", {
    p_empresa_id: empresaId,
    p_itens: [{ evento }],
  });
  if (error) throw error;
  const { data, error: e2 } = await supabase
    .from("contabil_evento")
    .select("id")
    .eq("empresa_id", empresaId)
    .eq("origem", evento.origem)
    .eq("origem_id", evento.origem_id)
    .eq("origem_parcela", evento.origem_parcela ?? 0)
    .single();
  if (e2) throw e2;
  return data.id;
}

export async function vincularNotas(empresaId, eventoId, vinculos, origem = "pessoa", extra = {}) {
  const linhas = vinculos.map((v) => ({
    empresa_id: empresaId,
    evento_id: eventoId,
    tipo: "nota",
    nota_id: v.nota_id,
    valor: v.valor,
    origem_vinculo: origem,
    confianca: extra.confianca ?? null,
    motivo: extra.motivo ?? null,
  }));
  const { error } = await supabase
    .from("contabil_vinculo_documento")
    .upsert(linhas, { onConflict: "evento_id,nota_id" });
  if (error) throw error;
}

// Desfaz o que a pessoa ligou por engano (o que veio do Financeiro continua lá).
export async function removerVinculos(empresaId, eventoId) {
  const { error } = await supabase
    .from("contabil_vinculo_documento")
    .delete()
    .eq("empresa_id", empresaId)
    .eq("evento_id", eventoId);
  if (error) throw error;
}

// destino: 'saldo_anterior' (nota de antes da abertura), 'receita' ou null (desfaz)
export async function definirRecebimento(empresaId, eventoId, destino) {
  const { error } = await supabase.rpc("contabil_definir_recebimento", {
    p_empresa_id: empresaId,
    p_evento_id: eventoId,
    p_destino: destino,
  });
  if (error) throw error;
}

export async function salvarTratamentoNota(empresaId, notaId, { lancar, categoria_id }) {
  const { error } = await supabase.from("contabil_nota_tratamento").upsert(
    {
      empresa_id: empresaId,
      nota_id: notaId,
      lancar: lancar ?? null,
      categoria_id: categoria_id || null,
    },
    { onConflict: "empresa_id,nota_id" }
  );
  if (error) throw error;
}

export async function vincularOutroDocumento(empresaId, eventoId, { valor, descricao, anexo_ref }) {
  const { error } = await supabase.from("contabil_vinculo_documento").insert({
    empresa_id: empresaId,
    evento_id: eventoId,
    tipo: "outro",
    valor,
    descricao,
    anexo_ref: anexo_ref ?? null,
    origem_vinculo: "pessoa",
  });
  if (error) throw error;
}

export async function justificar(empresaId, eventoId, texto, autorNome) {
  const { error } = await supabase.rpc("contabil_justificar_pendencia", {
    p_empresa_id: empresaId,
    p_evento_id: eventoId,
    p_texto: texto,
    p_autor_nome: autorNome ?? null,
  });
  if (error) throw error;
}

export async function fecharMes(empresaId, mes) {
  const { data, error } = await supabase.rpc("contabil_fechar_periodo", {
    p_empresa_id: empresaId,
    p_ano_mes: `${mes}-01`,
  });
  if (error) throw error;
  return data;
}

export async function reabrirMes(empresaId, mes, motivo) {
  const { error } = await supabase.rpc("contabil_reabrir_periodo", {
    p_empresa_id: empresaId,
    p_ano_mes: `${mes}-01`,
    p_motivo: motivo,
  });
  if (error) throw error;
}

export async function importarPlano(empresaId, contas) {
  const { data, error } = await supabase.rpc("contabil_importar_plano", {
    p_empresa_id: empresaId,
    p_contas: contas,
  });
  if (error) throw error;
  return data;
}

// O plano do contador já tem Fornecedores e Clientes: a pessoa aponta quais são.
export async function definirContaDaFuncao(empresaId, funcao, contaId) {
  const { error } = await supabase
    .from("contabil_plano_conta")
    .update({ funcao })
    .eq("empresa_id", empresaId)
    .eq("id", contaId)
    .is("funcao", null);
  if (error) throw error;
}

export async function salvarMapaCategoria(empresaId, categoriaId, { conta_id, regra_documento }) {
  const { error } = await supabase.from("contabil_mapa_categoria").upsert(
    {
      empresa_id: empresaId,
      categoria_id: categoriaId,
      conta_id: conta_id || null,
      regra_documento,
    },
    { onConflict: "empresa_id,categoria_id" }
  );
  if (error) throw error;
}

export async function salvarMapaBanco(empresaId, contaFinanceiraId, contaId) {
  if (!contaId) {
    const { error } = await supabase
      .from("contabil_mapa_conta_financeira")
      .delete()
      .eq("empresa_id", empresaId)
      .eq("conta_financeira_id", contaFinanceiraId);
    if (error) throw error;
    return;
  }
  const { error } = await supabase
    .from("contabil_mapa_conta_financeira")
    .upsert(
      { empresa_id: empresaId, conta_financeira_id: contaFinanceiraId, conta_id: contaId },
      { onConflict: "empresa_id,conta_financeira_id" }
    );
  if (error) throw error;
}

// Todas as partidas até a data (balancete, DRE e balanço partem daqui).
export async function carregarPartidasAte(empresaId, ate) {
  return tudo(() =>
    supabase
      .from("contabil_partida_v")
      .select(
        "id,conta_id,natureza,valor,data,historico,tipo,evento_id,centro_custo_id,projeto_id,lancamento_id"
      )
      .eq("empresa_id", empresaId)
      .lte("data", ate)
      .order("data")
      .order("id")
  );
}

export async function gravarAbertura(empresaId, data, partidas) {
  // Lançamento não se apaga: gravar a abertura duas vezes dobraria os saldos.
  if (await aberturaVigente(empresaId)) {
    throw new Error("Os saldos de abertura desta empresa já foram gravados.");
  }
  const { error } = await supabase.rpc("contabil_gravar_lancamentos", {
    p_empresa_id: empresaId,
    p_itens: [
      { lancamento: { data, historico: "Saldos de abertura", tipo: "abertura", partidas } },
    ],
  });
  if (error) throw error;
}

export async function desfazerAbertura(empresaId, motivo) {
  const { error } = await supabase.rpc("contabil_desfazer_abertura", {
    p_empresa_id: empresaId,
    p_motivo: motivo,
  });
  if (error) throw error;
}

export async function ligarContabilidade(empresaId, ligar) {
  const { error } = await supabase
    .from("empresa_config_fiscal")
    .upsert({ empresa_id: empresaId, contabilidade_ativa: ligar }, { onConflict: "empresa_id" });
  if (error) throw error;
}

export { ORIGEM_TRANSACAO, soDigitos };

// ---------------------------------------------------------------------------
// Funções de servidor: busca de notas na Receita e sugestão por IA
// ---------------------------------------------------------------------------
async function chamar(nome, payload) {
  const { data } = await sigo.functions.invoke(nome, payload);
  if (!data || data.success === false || data.error) {
    throw new Error(data?.error || "A função do servidor não respondeu.");
  }
  return data.data ?? data;
}

// Consulta (não declara nada): traz o resumo das notas emitidas contra o CNPJ.
export const situacaoDaReceita = () => chamar("dfeConsultar", { acao: "situacao" });
// Dois lotes (até 100 documentos) por chamada, para a tela mostrar o andamento.
export const buscarNotasNaReceita = () => chamar("dfeConsultar", { acao: "consultar", lotes: 2 });

// A IA só sugere; quem vincula é a pessoa.
export const sugerirNotaPorIA = (eventoId) =>
  chamar("contabilSugerirVinculo", { evento_id: eventoId });
