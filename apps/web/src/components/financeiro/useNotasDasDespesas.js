import { useCallback, useEffect, useMemo, useState } from "react";
import { carregarNotasDasDespesas } from "@/lib/notas-despesas-dados";
import { planejarConciliacao, situacaoDaDespesa } from "@/lib/notas-despesas";

/** Situação da nota de cada despesa. Se a leitura falhar, ninguém fica vermelho por engano. */
export function useNotasDasDespesas(empresaId, transacoes, fornecedores) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState(null);

  const recarregar = useCallback(async () => {
    if (!empresaId) return;
    try {
      setDados({ empresaId, ...(await carregarNotasDasDespesas(empresaId)) });
      setErro(null);
    } catch (e) {
      console.error("[notas das despesas]", e);
      setDados(null);
      setErro(e?.message || String(e));
    }
  }, [empresaId]);

  // despesa nova, editada ou com anexo novo muda a lista: lê de novo
  useEffect(() => {
    recarregar();
  }, [recarregar, transacoes]);

  const atuais = dados?.empresaId === empresaId ? dados : null; // nunca os da empresa anterior
  const situacoes = useMemo(() => {
    if (!atuais) return new Map();
    return new Map(
      (transacoes || []).map((t) => [
        t.id,
        situacaoDaDespesa(t, atuais.indice, atuais.regraDaCategoria),
      ])
    );
  }, [atuais, transacoes]);
  const plano = useMemo(
    () =>
      atuais &&
      planejarConciliacao({
        despesas: transacoes,
        indice: atuais.indice,
        regraDaCategoria: atuais.regraDaCategoria,
        cnpjPorFornecedor: new Map((fornecedores || []).map((f) => [f.id, f.cnpj])),
      }),
    [atuais, transacoes, fornecedores]
  );
  return { dados: atuais, situacoes, plano, erro, recarregar };
}
