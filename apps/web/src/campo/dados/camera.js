// Uma câmera só, aberta entre uma foto e outra: abrir de novo a cada foto demora e, no iPhone, pede permissão outra vez.
let aberta = null;
let abrindo = null;
let relogio = null;

const faixa = () => aberta?.getVideoTracks()[0];
const viva = () => faixa()?.readyState === "live";

export function fecharCamera() {
  clearTimeout(relogio);
  aberta?.getTracks().forEach((t) => t.stop());
  aberta = null;
}

export async function abrirCamera() {
  clearTimeout(relogio);
  if (viva()) return aberta;
  abrindo ??= (async () => {
    const boa = {
      facingMode: { ideal: "environment" },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    };
    try {
      aberta = await navigator.mediaDevices.getUserMedia({ video: boa, audio: false });
    } catch (e) {
      if (e.name === "NotAllowedError") throw e;
      aberta = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    }
    return aberta;
  })().finally(() => {
    abrindo = null;
  });
  return abrindo;
}

/** O aparelho deixa acender a luz pela página? (saída antes de clarear) */
export const temLuz = () => Boolean(faixa()?.getCapabilities?.().torch);

export async function ligarLuz(acesa) {
  try {
    await faixa().applyConstraints({ advanced: [{ torch: acesa }] });
    return acesa;
  } catch {
    return false;
  }
}

/** Acabou esta foto. Se a próxima tela não pedir a câmera logo, ela desliga. */
export function largarCamera() {
  clearTimeout(relogio);
  relogio = setTimeout(fecharCamera, 3000);
}

if (typeof document !== "undefined")
  document.addEventListener("visibilitychange", () => document.hidden && fecharCamera());
