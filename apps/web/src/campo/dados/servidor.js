// A conversa com a função portal-campo. O código do celular vai no corpo, nunca no endereço.

/** @returns {{ ok: true, dados } | { ok: false, status: number, codigo: string|null, dados }} status 0 = sem resposta */
export function criarServidor({
  url,
  chave,
  versao,
  buscar = (...a) => fetch(...a),
  agora = () => new Date(),
}) {
  /** Desiste depois de `limiteMs`: com sinal fraco, esperar para sempre é pior do que tentar de novo. */
  async function comLimite(limiteMs, fazer) {
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), limiteMs);
    try {
      return await fazer(controle.signal);
    } finally {
      clearTimeout(relogio);
    }
  }

  const pedir = (corpo, limiteMs) => comLimite(limiteMs, (signal) => perguntar(corpo, signal));

  async function perguntar(corpo, signal) {
    try {
      const comArquivo = corpo instanceof FormData;
      const resposta = await buscar(url, {
        method: "POST",
        headers: {
          apikey: chave,
          Authorization: `Bearer ${chave}`,
          ...(comArquivo ? {} : { "Content-Type": "application/json" }),
        },
        body: comArquivo ? corpo : JSON.stringify(corpo),
        signal,
      });
      const dados = await resposta.json();
      if (resposta.ok && dados?.success === true) return { ok: true, dados };
      return { ok: false, status: resposta.status, codigo: dados?.codigo ?? null, dados };
    } catch {
      return { ok: false, status: 0, codigo: null, dados: null }; // sem sinal, demorou, ou o Wi-Fi respondeu no lugar
    }
  }

  const base = (acao, celular) => ({
    acao,
    celular,
    agora_aparelho: agora().toISOString(),
    versao,
  });

  const comBytes = (acao, celular, bytes, mime, campos = {}) => {
    const corpo = new FormData();
    for (const [k, v] of Object.entries({ ...base(acao, celular), ...campos })) corpo.append(k, v);
    corpo.append("arquivo", new Blob([bytes], { type: mime }), "arquivo");
    return corpo;
  };

  return {
    /** quem: { link, nome, cpf, sou_eu } */
    entrar: (celular, quem, descricao) =>
      pedir({ ...base("entrar", celular), ...quem, descricao }, 20_000),
    baixar: (celular) => pedir(base("baixar", celular), 20_000),
    enviar: (celular, registros) => pedir({ ...base("enviar", celular), registros }, 30_000),
    situacao: (celular, caminhao_id) => pedir({ ...base("situacao", celular), caminhao_id }, 5_000),
    arquivo: (celular, { id, mime }, bytes) =>
      pedir(comBytes("arquivo", celular, bytes, mime, { id }), 90_000),
    /** tipo: km ou litros */
    lerFoto: (celular, bytes, tipo) =>
      pedir(comBytes("ler_foto", celular, bytes, "image/jpeg", { tipo }), 9_000),
    /** As fotos cadastradas das ferramentas: { fotos: [{ id, url }] }. O endereço vale poucos minutos. */
    fotos: (celular, ids) => pedir({ ...base("fotos", celular), ids }, 20_000),
    /** { status, foto }: status 0 = sem sinal. */
    buscarFoto: (endereco) =>
      comLimite(60_000, async (signal) => {
        try {
          const r = await buscar(endereco, { signal });
          return { status: r.status, foto: r.ok ? await r.blob() : null };
        } catch {
          return { status: 0, foto: null };
        }
      }),
  };
}
