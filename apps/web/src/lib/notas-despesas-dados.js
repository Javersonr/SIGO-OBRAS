// Leitura e gravação da conciliação nota × despesa (migração 0205).

import { supabase } from "@/api/sigoClient";
import { indiceDasNotas, planejarConciliacao } from "./notas-despesas";
import { moduloNaoInstalado } from "./contabil/dados";

const PAGINA = 1000;

async function tudo(montar) {
  const linhas = [];
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await montar()
      .order("id")
      .range(de, de + PAGINA - 1);
    if (error) throw error;
    linhas.push(...(data || []));
    if (!data || data.length < PAGINA) return linhas;
  }
}

/** Autorizações valendo; vazio (e instalada = false) enquanto a 0205 não estiver no banco. */
async function lerAutorizacoes(empresaId) {
  try {
    const linhas = await tudo(() =>
      supabase
        .from("despesa_sem_nota_autorizacao")
        .select("id,transacao_id,motivo,autorizado_por_nome,created_at,revogado_em")
        .eq("empresa_id", empresaId)
        .is("revogado_em", null)
    );
    return { linhas, instalada: true };
  } catch (e) {
    if (moduloNaoInstalado(e)) return { linhas: [], instalada: false };
    throw e;
  }
}

export async function carregarNotasDasDespesas(empresaId) {
  const [notas, anexos, autorizacoes, vinculos, eventos, mapa] = await Promise.all([
    tudo(() =>
      supabase
        .from("nota_fiscal_eletronica")
        .select(
          "id,transacao_id,tipo,numero,chave_nfe,emit_cnpj,emit_nome,valor_total,data_emissao,natureza_operacao,status,xml_url,deleted_at"
        )
        .eq("empresa_id", empresaId)
        .in("tipo", ["NFe_recebida", "NFSe_recebida"])
        .is("deleted_at", null)
    ),
    tudo(() =>
      supabase
        .from("transacao_anexo")
        .select("id,transacao_id,tipo,url,deleted_at")
        .eq("empresa_id", empresaId)
        .is("deleted_at", null)
    ),
    lerAutorizacoes(empresaId),
    tudo(() =>
      supabase
        .from("contabil_vinculo_documento")
        .select("id,evento_id,nota_id,valor")
        .eq("empresa_id", empresaId)
        .eq("tipo", "nota")
    ),
    tudo(() =>
      supabase
        .from("contabil_evento")
        .select("id,origem_id,removido")
        .eq("empresa_id", empresaId)
        .eq("origem", "sigo_financeiro")
    ),
    tudo(() =>
      supabase
        .from("contabil_mapa_categoria")
        .select("id,categoria_id,regra_documento")
        .eq("empresa_id", empresaId)
    ),
  ]);
  const origem = new Map(eventos.filter((e) => !e.removido).map((e) => [e.id, e.origem_id]));
  return {
    instalada: autorizacoes.instalada,
    regraDaCategoria: new Map(mapa.map((m) => [m.categoria_id, m.regra_documento])),
    indice: indiceDasNotas({
      notas,
      anexos,
      autorizacoes: autorizacoes.linhas,
      vinculos: vinculos
        .filter((v) => origem.has(v.evento_id))
        .map((v) => ({ ...v, transacao_id: origem.get(v.evento_id) })),
    }),
  };
}

async function rpc(nome, args) {
  const { data, error } = await supabase.rpc(nome, args);
  if (error) throw error;
  return data;
}

export const ligarNota = (empresaId, notaId, transacaoId) =>
  rpc("financeiro_ligar_nota", {
    p_empresa_id: empresaId,
    p_nota_id: notaId,
    p_transacao_id: transacaoId,
  });
export const desligarNota = (empresaId, notaId) =>
  rpc("financeiro_desligar_nota", { p_empresa_id: empresaId, p_nota_id: notaId });
export const criarDespesaDaNota = (empresaId, notaId, { contaId, categoriaId, vencimento }) =>
  rpc("financeiro_criar_despesa_da_nota", {
    p_empresa_id: empresaId,
    p_nota_id: notaId,
    p_conta_id: contaId,
    p_categoria_id: categoriaId || null,
    p_vencimento: vencimento || null,
  });
export const autorizarSemNota = (empresaId, transacaoId, motivo) =>
  rpc("financeiro_autorizar_sem_nota", {
    p_empresa_id: empresaId,
    p_transacao_id: transacaoId,
    p_motivo: motivo,
  });
export const revogarSemNota = (empresaId, transacaoId) =>
  rpc("financeiro_revogar_sem_nota", { p_empresa_id: empresaId, p_transacao_id: transacaoId });

/** Faz um de cada vez: uma falha não impede as outras. */
export async function emSequencia(itens, fazer, aoAvancar) {
  const falhas = [];
  let feitos = 0;
  for (const [i, item] of itens.entries()) {
    try {
      await fazer(item);
      feitos++;
    } catch (e) {
      falhas.push(e?.message || String(e));
    }
    aoAvancar?.(i + 1, itens.length);
  }
  return { feitos, falhas };
}

/** Depois da busca na Receita: liga sozinho só o que não deixa dúvida. */
export async function conciliarAutomatico(empresaId) {
  const dados = await carregarNotasDasDespesas(empresaId);
  if (!dados.instalada) return null;
  const [despesas, fornecedores] = await Promise.all([
    tudo(() =>
      supabase
        .from("transacao_financeira")
        .select(
          "id,tipo,status,valor,data,data_vencimento,data_pagamento,categoria_id,fornecedor_id,chave_nfe,referencia_tipo,deleted_at"
        )
        .eq("empresa_id", empresaId)
        .is("deleted_at", null)
    ),
    tudo(() => supabase.from("fornecedor").select("id,cnpj").eq("empresa_id", empresaId)),
  ]);
  const plano = planejarConciliacao({
    despesas,
    ...dados,
    cnpjPorFornecedor: new Map(fornecedores.map((f) => [f.id, f.cnpj])),
  });
  const r = await emSequencia(plano.ligar, (i) =>
    ligarNota(empresaId, i.notas[0].id, i.transacao_id)
  );
  return { ...r, revisar: plano.revisar.length, criar: plano.criar.length };
}
