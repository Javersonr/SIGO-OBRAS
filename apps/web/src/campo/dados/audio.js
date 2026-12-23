// Grava a voz de quem prefere falar. Um minuto dá menos de 1 MB em qualquer aparelho.
import { resumo } from "./foto.js";

export const LIMITE_S = 60;
const TIPOS = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

export const podeGravar = () =>
  Boolean(globalThis.MediaRecorder && navigator.mediaDevices?.getUserMedia);

/** Começa a gravar. Devolve parar(), que entrega { bytes, mime, sha256, segundos } ou null se não gravou nada. */
export async function gravar() {
  const som = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = TIPOS.find((t) => MediaRecorder.isTypeSupported(t));
  const gravador = new MediaRecorder(som, {
    ...(mimeType ? { mimeType } : {}),
    audioBitsPerSecond: 24_000,
  });
  const pedacos = [];
  gravador.ondataavailable = (e) => e.data.size && pedacos.push(e.data);
  const fim = new Promise((certo) => {
    gravador.onstop = certo;
  });
  const inicio = Date.now();
  gravador.start(1000);
  return async function parar() {
    if (gravador.state !== "inactive") gravador.stop();
    await fim;
    som.getTracks().forEach((t) => t.stop());
    const mime = (gravador.mimeType || mimeType || "audio/webm").split(";")[0];
    const bytes = await new Blob(pedacos, { type: mime }).arrayBuffer();
    const segundos = Math.round((Date.now() - inicio) / 1000);
    return bytes.byteLength ? { bytes, mime, sha256: await resumo(bytes), segundos } : null;
  };
}
