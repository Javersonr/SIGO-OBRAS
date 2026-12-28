// A câmera dentro da página, para o Android: abre, desiste, e não perde a foto quando a pessoa sai da página e volta.
import { abrirCamera, largarCamera } from "@/campo/dados/camera";
import { reduzirFoto } from "@/campo/dados/foto";

const ESPERA_MS = 8000;
const TOQUE_MS = 400;

/**
 * Liga a câmera no `video` (a referência do elemento). `mudar(modo)` recebe: abrindo, viva, parada (a foto que a pessoa
 * acabou de tirar), negada ou fechada (não abriu: a tela oferece a câmera do celular).
 */
export function ligarNaPagina(video, mudar) {
  let modo;
  let relogio;
  let foto;
  let vez = 0; // só a última tentativa de abrir responde

  const ir = (novo) => {
    clearTimeout(relogio);
    modo = novo;
    mudar(novo);
  };

  async function abrir() {
    const esta = ++vez;
    const passou = () => esta !== vez || document.hidden;
    ir("abrindo");
    // quem ainda está lendo o pedido de permissão não perde a vez: quando deixar, a câmera abre
    relogio = setTimeout(() => ir("fechada"), ESPERA_MS);
    try {
      const imagem = await abrirCamera();
      if (passou()) return;
      video.current.srcObject = imagem;
      await video.current.play();
      if (!passou()) ir("viva");
    } catch (e) {
      if (!passou()) ir(e?.name === "NotAllowedError" ? "negada" : "fechada");
    }
  }

  // A câmera desliga ao sair da página. Na volta, a foto já tirada continua na tela; e, quando a da página não abriu, nada
  // muda: é nessa hora que chega a foto da câmera do celular.
  const trocou = () => {
    if (document.hidden) clearTimeout(relogio);
    else if (modo === "abrindo" || modo === "viva") abrir();
  };
  document.addEventListener("visibilitychange", trocou);
  abrir();

  const aoVivo = () => video.current.srcObject?.getVideoTracks()[0]?.readyState === "live";
  return {
    tirar() {
      if (!aoVivo()) return ir("fechada"); // parou com a tela aberta: a foto sairia preta
      const v = video.current;
      v.pause();
      foto = reduzirFoto(v, v.videoWidth, v.videoHeight); // já: se a tela apagar, a imagem se perde
      foto.catch(() => {}); // quem avisa é o usar
      return ir("parada");
    },
    outra() {
      if (!aoVivo()) return abrir();
      ir("viva");
      return video.current.play().catch(() => ir("fechada"));
    },
    async usar() {
      const [{ bytes, mime }] = await Promise.all([
        foto.catch(() => {
          throw new Error("A foto não saiu. Tire outra.");
        }),
        // num toque duplo, o segundo cairia na lista que fica embaixo desta tela
        new Promise((certo) => setTimeout(certo, TOQUE_MS)),
      ]);
      return new File([bytes], "foto.jpg", { type: mime });
    },
    /** A pessoa foi para a câmera do celular: a da página não abre mais por cima dela. */
    chamarCelular() {
      vez++;
    },
    fechar() {
      vez++;
      clearTimeout(relogio);
      document.removeEventListener("visibilitychange", trocou);
      largarCamera();
    },
  };
}
