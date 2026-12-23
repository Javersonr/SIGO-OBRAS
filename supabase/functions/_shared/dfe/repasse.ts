/**
 * Consulta à Receita pelo repasse do VPS (tools/dfe-repasse).
 *
 * A Receita pede o certificado por renegociação do TLS 1.2, que o servidor das edge functions não
 * faz. O repasse faz, sem gravar nada; por isso o endereço tem de ser https.
 */
export interface Repasse {
  url: string;
  token: string;
}

/** Lê os segredos DFE_REPASSE_URL e DFE_REPASSE_TOKEN; null = ainda não configurado. */
export function repasseConfigurado(ler: (nome: string) => string | undefined): Repasse | null {
  const url = (ler("DFE_REPASSE_URL") ?? "").trim();
  const token = (ler("DFE_REPASSE_TOKEN") ?? "").trim();
  return url.startsWith("https://") && token.length >= 32 ? { url, token } : null;
}

const MOTIVOS: Record<string, string> = {
  NAO_AUTORIZADO: "o repasse recusou a senha de acesso (DFE_REPASSE_TOKEN diferente)",
  OCUPADO: "há outras consultas em andamento, tente em alguns minutos",
  TEMPO_ESGOTADO: "a Receita demorou demais para responder",
};

/** Devolve o XML da resposta; lança erro com motivo legível quando não há resposta útil. */
export async function consultarPeloRepasse(
  repasse: Repasse,
  pedido: { envelope: string; certificado: string; chave: string },
  buscar: typeof fetch = fetch
): Promise<string> {
  let resp: Response;
  try {
    resp = await buscar(repasse.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${repasse.token}`,
      },
      body: JSON.stringify(pedido),
      redirect: "error", // a chave só vai para o endereço configurado
      signal: AbortSignal.timeout(55_000),
    });
  } catch {
    throw new Error("o repasse da Receita está fora do ar");
  }
  const texto = await resp.text();
  if (!resp.ok) {
    let codigo = "";
    try {
      codigo = String(JSON.parse(texto).erro ?? "");
    } catch {
      // resposta do nginx, sem JSON
    }
    throw new Error(MOTIVOS[codigo] ?? `falha no repasse (${codigo || resp.status})`);
  }
  const status = Number(resp.headers.get("X-Receita-Status") ?? 0);
  if (status === 403) throw new Error("a Receita não aceitou o certificado (403)");
  if (status !== 200) throw new Error(`a Receita respondeu ${status}`);
  return texto;
}
