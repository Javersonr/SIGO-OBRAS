// Leitura e gravação da contabilidade. Única parte do módulo que fala com o
// backend; todo cálculo fica nas funções puras ao lado.

import { sigo, supabase } from "@/api/sigoClient";
import { montarDesejados, resumoDoMes } from "./montagem";
import { planejarSincronizacao } from "./sincronizacao";
import { chaveDoEvento, ORIGEM_TRANSACAO } from "./eventos";
import { casarDocumentos } from "./documentos";
import { soDigitos } from "./dinheiro";

const PAGINA = 1000;
const LOTE_IDS = 100;
const LOTE_GRAVAR = 150;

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

// A migração 0193 já foi aplicada neste banco?
export function moduloNaoInstalado(erro) {
  const texto = `${erro?.code || ""} ${erro?.message || ""}`;
  return /PGRST205|42P01|42703|PGRST204|does not exist|Could not find/i.test(texto);
}

export async function carregarBase(empresaId) {
  const daEmpresa = (tabela, ordem) => () => {
    const q = supabase.from(tabela).select("*").eq("empresa_id", empresaId);
    return ordem ? q.order(ordem) : q.order("id");
  };
  const [contas, mapaCategorias, mapaBancos, periodos, categorias, bancos, config] =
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
    planoCompleto: [
      "pendente_documentacao",
      "despesa_a_classificar",
      "receita_a_classificar",
      "disponivel_a_classificar",
    ].every((f) => funcoes[f]),
  };
}

// Tudo que o mês precisa: Financeiro, documentos e o que já está gravado.
export async function carregarMes(empresaId, mes, base) {
  const { inicio, fim } = limitesDoMes(mes);

  const [transacoes, transferencias] = await Promise.all([
    tudo(() =>
      supabase
        .from("transacao_financeira")
        .select(
          "id,tipo,status,valor,data,data_pagamento,conta_id,categoria_id,centro_custo_id,projeto_id,fornecedor_id,fornecedor_nome,cliente_id,cliente_nome,descricao,numero_documento,deleted_at"
        )
        .eq("empresa_id", empresaId)
        .eq("status", "Realizado")
        .is("deleted_at", null)
        .or(
          `and(data_pagamento.gte.${inicio},data_pagamento.lte.${fim}),and(data_pagamento.is.null,data.gte.${inicio},data.lte.${fim})`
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

  const idsTx = transacoes.map((t) => t.id);
  const idsFornecedor = [...new Set(transacoes.map((t) => t.fornecedor_id).filter(Boolean))];
  const idsCliente = [...new Set(transacoes.map((t) => t.cliente_id).filter(Boolean))];

  const [fornecedores, clientes, anexos, notasDasTx, eventosDoMes, eventosDasTx, notasJanela] =
    await Promise.all([
      porIds("fornecedor", "id", idsFornecedor, "id,cnpj"),
      porIds("cliente", "id", idsCliente, "id,cnpj").catch(() => []),
      porIds("transacao_anexo", "transacao_id", idsTx, "id,transacao_id,tipo,nome,deleted_at"),
      porIds(
        "nota_fiscal_eletronica",
        "transacao_id",
        idsTx,
        "id,transacao_id,tipo,numero,emit_cnpj,emit_nome,valor_total,data_emissao,status,deleted_at"
      ),
      tudo(() =>
        supabase
          .from("contabil_evento")
          .select("*")
          .eq("empresa_id", empresaId)
          .gte("data", inicio)
          .lte("data", fim)
          .order("id")
      ),
      porIds("contabil_evento", "origem_id", [...idsTx, ...transferencias.map((t) => t.id)]),
      tudo(() =>
        supabase
          .from("nota_fiscal_eletronica")
          .select(
            "id,transacao_id,tipo,numero,chave_nfe,emit_cnpj,emit_nome,valor_total,data_emissao,status,origem_captura"
          )
          .eq("empresa_id", empresaId)
          .in("tipo", ["NFe_recebida", "NFSe_recebida"])
          .is("deleted_at", null)
          .gte("data_emissao", somarDias(inicio, -120))
          .lte("data_emissao", somarDias(fim, 10))
          .order("id")
      ),
    ]);

  const eventos = [...new Map([...eventosDoMes, ...eventosDasTx].map((e) => [e.id, e])).values()];
  const idsEvento = eventos.map((e) => e.id);
  const [partidas, vinculos, justificativas] = await Promise.all([
    porIds("contabil_partida_v", "evento_id", idsEvento),
    porIds("contabil_vinculo_documento", "evento_id", idsEvento),
    porIds("contabil_pendencia_justificativa", "evento_id", idsEvento),
  ]);

  const eventoPorId = new Map(eventos.map((e) => [e.id, e]));
  const notaPorId = new Map(notasJanela.map((n) => [n.id, n]));
  const vinculosPorChave = new Map();
  for (const v of vinculos) {
    const e = eventoPorId.get(v.evento_id);
    if (!e) continue;
    const k = chaveDoEvento(e);
    if (!vinculosPorChave.has(k)) vinculosPorChave.set(k, []);
    vinculosPorChave.get(k).push({ ...v, emit_cnpj: notaPorId.get(v.nota_id)?.emit_cnpj ?? null });
  }
  const justificados = new Set(
    justificativas
      .map((j) => eventoPorId.get(j.evento_id))
      .filter(Boolean)
      .map(chaveDoEvento)
  );
  const notasValidas = (n) =>
    !n.deleted_at && n.status !== "Cancelada" && n.status !== "Inutilizada";

  const desejados = montarDesejados({
    transacoes,
    transferencias,
    cnpjPorFornecedor: new Map(fornecedores.map((f) => [f.id, f.cnpj])),
    cnpjPorCliente: new Map(clientes.map((c) => [c.id, c.cnpj])),
    mapas: base.mapas,
    regraDaCategoria: base.regraDaCategoria,
    vinculosPorChave,
    anexosPorTransacao: agrupar(
      anexos.filter((a) => !a.deleted_at),
      "transacao_id"
    ),
    notasPorTransacao: agrupar(notasDasTx.filter(notasValidas), "transacao_id"),
    justificados,
  });

  const partidasPorEvento = agrupar(partidas, "evento_id");
  const gravados = eventos.map((e) => ({ evento: e, partidas: partidasPorEvento.get(e.id) || [] }));

  // Sugestões de nota para o que ainda está sem documento
  const eventoPorChave = new Map(eventos.map((e) => [chaveDoEvento(e), e]));
  const pendentes = desejados
    .filter((d) => d.situacao === "sem_documento" && d.evento.tipo === "despesa")
    .map((d) => ({ ...d.evento, id: chaveDoEvento(d.evento) }));
  const notasLivres = notasJanela.filter((n) => notasValidas(n) && !n.transacao_id);
  const { sugestoes, notasSemPagamento } = casarDocumentos(pendentes, notasLivres, vinculos);

  return {
    mes,
    inicio,
    fim,
    desejados,
    gravados,
    eventoPorChave,
    notas: notasJanela,
    notaPorId,
    sugestoes: new Map(sugestoes.map((s) => [s.evento_id, s])),
    notasSemPagamento: notasSemPagamento.filter(
      (n) => n.data_emissao >= inicio && n.data_emissao <= fim
    ),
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
  const dados = dadosDoMes || (await carregarMes(empresaId, mes, base));
  const hoje = new Date().toISOString().slice(0, 10);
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
  const { data: existentes, error: erroBusca } = await supabase
    .from("contabil_lancamento")
    .select("id, data")
    .eq("empresa_id", empresaId)
    .eq("tipo", "abertura")
    .limit(1);
  if (erroBusca) throw erroBusca;
  if (existentes?.length) {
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
export const buscarNotasNaReceita = () => chamar("dfeConsultar", { acao: "consultar" });

// A IA só sugere; quem vincula é a pessoa.
export const sugerirNotaPorIA = (eventoId) =>
  chamar("contabilSugerirVinculo", { evento_id: eventoId });
