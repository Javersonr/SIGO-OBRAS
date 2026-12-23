// Versão nova da página: o sw.js baixa por trás e a troca só acontece no início, sem ninguém no meio de uma pergunta.
const UMA_HORA = 3_600_000;

export function cuidarDaVersao(loja) {
  const trabalhador = navigator.serviceWorker;
  if (!trabalhador) return;
  let registro = null;
  let procurou = 0;
  const jaTinha = Boolean(trabalhador.controller);

  const parado = () => {
    const { rota, terminando, entrando, digitando } = loja.estado();
    return rota.nome === "inicio" && !terminando && !entrando && !digitando;
  };
  const trocar = () => {
    if (!registro?.waiting || !parado()) return;
    registro.waiting.postMessage("trocar");
  };

  // Trocou, a página recarrega, e as outras janelas também: a antiga ficaria sem os arquivos e sem o banco dela. A
  // primeira instalação também muda o controle, mas aí não há o que trocar.
  trabalhador.addEventListener("controllerchange", () => jaTinha && window.location.reload());
  // o sw.js enviou com a tela fechada: mostra o que mudou
  trabalhador.addEventListener("message", (e) => e.data === "mudou" && loja.recarregar());
  loja.ouvir(trocar);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return pedirEnvio();
    if (registro && Date.now() - procurou > UMA_HORA) {
      procurou = Date.now();
      registro.update().catch(() => {});
    }
    return trocar();
  });

  /** A tela fechou com coisa por enviar: pede ao navegador para enviar quando houver sinal. */
  function pedirEnvio() {
    const { fila, arquivos } = loja.estado();
    if (fila.length || arquivos.length) registro?.sync?.register("enviar").catch(() => {});
  }

  trabalhador
    .register("/campo/sw.js", { scope: "/campo/" })
    .then((r) => {
      registro = r;
      procurou = Date.now();
      trocar();
    })
    .catch((e) => console.error(e));
}
