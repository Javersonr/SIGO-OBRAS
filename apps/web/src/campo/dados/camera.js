// Uma câmera só, aberta entre uma foto e outra: abrir de novo a cada foto demora e, no iPhone, pede permissão outra vez.
let aberta = null;
let abrindo = null;
let relogio = null;
let esperada = false; // alguma tela ainda quer a câmera? Ela pode abrir depois que a pessoa já saiu

const faixa = () => aberta?.getVideoTracks()[0];
const viva = () => faixa()?.readyState === "live";

export function fecharCamera() {
  clearTimeout(relogio);
  esperada = false;
  aberta?.getTracks().forEach((t) => t.stop());
  aberta = null;
}

export async function abrirCamera() {
  clearTimeout(relogio);
  esperada = true;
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
    if (!esperada) fecharCamera();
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

/** Acabou esta foto. Se nenhuma tela pedir a câmera em `espera` ms, ela desliga. */
export function largarCamera(espera = 3000) {
  clearTimeout(relogio);
  relogio = setTimeout(fecharCamera, espera);
}

if (typeof document !== "undefined")
  document.addEventListener("visibilitychange", () => document.hidden && fecharCamera());
