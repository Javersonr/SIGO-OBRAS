// A fila de envio: o que ainda não chegou ao servidor. Nada sai daqui sem a confirmação dele.

export const LOTE = 50;
const ESPERAS_S = [5, 15, 30, 60, 120, 300];

/** Segundos até tentar de novo, depois de `falhas` seguidas. */
export const esperaDepoisDe = (falhas) =>
  falhas <= 0 ? 0 : ESPERAS_S[Math.min(falhas, ESPERAS_S.length) - 1];

/**
 * Os próximos registros, na ordem em que foram feitos: o "piorou" nunca chega antes do defeito dele. Só de um celular
 * liberado por vez, porque cada registro leva o código de quem fez.
 */
export function proximoLote(fila, tamanho = LOTE) {
  const espera = fila.filter((f) => !f.recusado).sort((a, b) => a.ordem - b.ordem);
  if (!espera.length) return null;
  const segredo = espera[0].segredo;
  const lote = [];
  for (const f of espera) {
    if (f.segredo !== segredo || lote.length >= tamanho) break;
    lote.push(f);
  }
  return { segredo, lote };
}

const PRIMEIRO = { dano: 0, audio: 0, km: 1, comprovante: 1, laudo: 1 };
const vez = ({ ponto }) => PRIMEIRO[ponto.split(":")[0]] ?? 2;

/** A próxima foto: só depois que o registro dela chegou; a do defeito antes, depois as que alguém espera para ler. */
export function proximoArquivo(arquivos) {
  const prontos = arquivos.filter((a) => a.liberado && !a.recusado);
  prontos.sort((a, b) => vez(a) - vez(b) || a.ordem - b.ordem);
  return prontos[0] ?? null;
}

/**
 * O que fazer com a resposta que não deu certo: tentar de novo, caiu (o celular não vale mais) ou recusado (não adianta
 * repetir). Só vale o código que a nossa função mandou: erro de Wi-Fi, de servidor ou de limite é sempre "tentar".
 */
export function lerFalha({ codigo }) {
  if (codigo === "CELULAR_CAIU") return "caiu";
  return ["TAMANHO", "TIPO", "RESUMO", "PEDIDO", "ARQUIVO", "SUMIU"].includes(codigo)
    ? "recusado"
    : "tentar";
}

/** Quanto falta enviar, para a linha da tela de início. */
export const faltaEnviar = (fila, arquivos) =>
  fila.filter((f) => !f.recusado).length +
  arquivos.filter((a) => a.registrado && !a.recusado).length;
