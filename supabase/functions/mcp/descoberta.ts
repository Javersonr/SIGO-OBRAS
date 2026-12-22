/**
 * server/discover na porta do diretório. Um erro nele que não seja 401 faz o Claude parar de mandar arquivo
 * para TODAS as contas por cerca de um dia, e ele espera a resposta por uns 2 s. Por isso só a chave inválida
 * é recusada: a resposta é a mesma para todo mundo e não tem dado de empresa, então quem perdeu o acesso, ou
 * chamou com o banco fora ou lento, recebe a descoberta e é recusado na chamada seguinte.
 */
import type { RespostaHttp } from "../_shared/mcp/protocolo.ts";
import { tratarPostMcp } from "../_shared/mcp/protocolo.ts";
import { envioDiretoLigado } from "../_shared/conector/envio-direto.ts";
import { servidorDaPorta } from "./catalogo.ts";

export const PRAZO_DA_CHAVE_MS = 1_200;

type Situacao = { ok: true } | { ok: false; motivo: string };

/** null = chave inválida (401). `resolver` é o resolverChave da requisição. */
export async function responderDescoberta(
  headers: Headers,
  corpo: string,
  envioDireto: string | undefined,
  resolver: () => Promise<Situacao>,
  prazoMs = PRAZO_DA_CHAVE_MS
): Promise<RespostaHttp | null> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const semResposta: Situacao = { ok: false, motivo: "indisponivel" };
  const r = await Promise.race([
    resolver().catch((e) => {
      console.error("[mcp] descoberta:", (e as Error)?.message ?? String(e));
      return semResposta;
    }),
    new Promise<Situacao>((ok) => {
      relogio = setTimeout(() => ok(semResposta), prazoMs);
    }),
  ]);
  clearTimeout(relogio);
  if (!r.ok && r.motivo === "chave_invalida") return null;
  const servidor = servidorDaPorta("diretorio", envioDiretoLigado(envioDireto, null), () => () => {
    throw new Error("a descoberta não executa ferramenta");
  });
  return await tratarPostMcp(headers, corpo, servidor);
}
