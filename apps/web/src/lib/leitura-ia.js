/**
 * leitura-ia — chamada da função ler-documento-ia ("a IA lê o arquivo anexado e preenche os
 * campos"). A função nada grava: devolve os campos lidos para a tela preencher e a pessoa
 * conferir. Mensagens e limites espelham supabase/functions/ler-documento-ia/regras.ts.
 * Desenho: docs/superpowers/specs/2026-12-16-leitura-ia-habilitacao-design.md
 */

/** o maior arquivo que a IA recebe (o download da função recusa acima disso) */
export const LIMITE_IA_BYTES = 15 * 1024 * 1024;

export const MSG_IA = {
  grande: "Arquivo grande demais para a IA (máx. 15 MB) — preencha à mão.",
  falha: "A IA não conseguiu ler agora — preencha à mão ou tente de novo.",
  cota: "Limite diário de leituras por IA atingido — preencha à mão ou tente amanhã.",
};

/**
 * Pede a leitura. `invocar(nome, payload)` é o sigo.functions.invoke (que devolve { data } e,
 * em erro HTTP, data = { success:false, error, codigo }).
 * @returns {Promise<{ ok: true, resultado: object, avisos: string[], fraco: boolean }
 *   | { ok: false, codigo: string, mensagem: string }>}
 */
export async function lerComIA(invocar, { molde, ref, tamanho } = {}) {
  if (Number(tamanho) > LIMITE_IA_BYTES) {
    return { ok: false, codigo: "ARQUIVO_GRANDE", mensagem: MSG_IA.grande };
  }
  let data;
  try {
    ({ data } = await invocar("lerDocumentoIa", { molde, file_ref: ref }));
  } catch (e) {
    console.error("[leitura-ia]", e);
    return { ok: false, codigo: "IA_FALHOU", mensagem: MSG_IA.falha };
  }
  const resultado = data?.resultado;
  if (data?.success === false || !resultado || typeof resultado !== "object") {
    const codigo = data?.codigo || "IA_FALHOU";
    const mensagem =
      codigo === "COTA_IA"
        ? MSG_IA.cota
        : codigo === "ARQUIVO_GRANDE"
          ? MSG_IA.grande
          : data?.error && data?.success === false
            ? String(data.error)
            : MSG_IA.falha;
    return { ok: false, codigo, mensagem };
  }
  return {
    ok: true,
    resultado,
    avisos: Array.isArray(data.avisos) ? data.avisos.map(String) : [],
    fraco: data.fraco === true,
  };
}
