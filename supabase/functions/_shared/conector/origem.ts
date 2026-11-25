/**
 * Origens aceitas pelo MCP do conector (a especificação MCP manda validar o
 * Origin, contra DNS rebinding). Sem Origin passa: é chamada de servidor a
 * servidor (Claude e ChatGPT chamam assim). Com Origin, só o SIGO, o Claude, o
 * ChatGPT e programas no próprio computador. A chave continua obrigatória em
 * todas as chamadas: o Origin é uma barreira a mais, não a autorização. Puro.
 */

const ORIGENS = [
  /^https:\/\/(www\.)?sigoobras\.com\.br$/,
  /^https:\/\/claude\.(ai|com)$/,
  /^https:\/\/chatgpt\.com$/,
  /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/,
];

export function origemPermitida(o: string | null): boolean {
  return !o || ORIGENS.some((r) => r.test(o));
}
