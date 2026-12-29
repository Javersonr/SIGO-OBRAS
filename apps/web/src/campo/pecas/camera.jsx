// A câmera das telas que tiram foto: fica aberta de uma pergunta para a outra, com o exemplo do que é para olhar.
import React, { useEffect, useRef, useState } from "react";
import { abrirCamera, largarCamera, ligarLuz, temLuz } from "../dados/camera.js";
import { reduzirArquivo, reduzirFoto } from "../dados/foto.js";
import { largarLugar, lugarAgora, procurarLugar } from "../dados/lugar.js";
import { carimbo } from "../nucleo/carimbo.js";
import { usePagina } from "./base.jsx";
import { Exemplo } from "./exemplo.jsx";
import Icone from "./Icone.jsx";

const SEM_ESPACO = "Sem espaço no celular";
const esperar = (ms) => new Promise((certo) => setTimeout(certo, ms));

/**
 * modo: abrindo, viva, ou aparelho (a página não pôde abrir a câmera: cada botão chama a do celular).
 * marca: o ícone que aparece por cima da imagem parada enquanto a foto é guardada.
 * lado: o maior lado da foto, em pontos; sem ele, o de sempre.
 * semCarimbo: a foto em que a IA lê um número sai sem a data e o lugar, que têm números também.
 * nitida: a foto de coisa escrita (a etiqueta do laudo) é menos apertada.
 */
export function useCamera({ id, lado, semCarimbo, nitida }, ligada = true) {
  const { loja } = usePagina();
  const video = useRef(null);
  const desde = useRef(0);
  const [modo, setModo] = useState("abrindo");
  const [marca, setMarca] = useState(null);
  const negada = useRef(false);
  const temVideo = ligada && modo !== "aparelho";

  // Pergunta nova: se a câmera estava ocupada, tenta outra vez. Se a pessoa negou, não: a tela só ia piscar.
  useEffect(() => {
    desde.current = performance.now();
    if (!negada.current) setModo((m) => (m === "aparelho" ? "abrindo" : m));
  }, [id]);

  // No modo aparelho nada muda ao voltar para a página: é assim que chega a foto que a câmera do celular tirou.
  useEffect(() => {
    if (!temVideo) return undefined;
    let aqui = true;
    const parou = () => setModo((m) => (m === "viva" ? "abrindo" : m));
    async function ligar() {
      try {
        const imagem = await abrirCamera();
        if (!aqui || !video.current) return;
        video.current.srcObject = imagem;
        await video.current.play();
        if (aqui) setModo("viva");
      } catch (e) {
        if (e?.name === "NotAllowedError") negada.current = true;
        if (aqui && !document.hidden) setModo("aparelho");
      }
    }
    ligar();
    const trocou = () => {
      if (document.hidden)
        parou(); // a câmera fecha ao sair da página
      else ligar();
    };
    document.addEventListener("visibilitychange", trocou);
    return () => {
      aqui = false;
      document.removeEventListener("visibilitychange", trocou);
      parou();
      largarCamera();
    };
  }, [temVideo]);

  // Depois da câmera: uma permissão de cada vez.
  const procura = ligada && !semCarimbo && modo !== "abrindo";
  useEffect(() => {
    if (!procura) return undefined;
    procurarLugar();
    return largarLugar;
  }, [procura]);

  /** Para a imagem, guarda no celular e entrega a foto; sem espaço, entrega { motivo }. */
  async function tirar(icone, entregar, doAparelho = null) {
    if (marca || performance.now() - desde.current < 350) return;
    const v = video.current;
    if (!doAparelho) {
      if (modo !== "viva") return;
      // a câmera parou com a página aberta: a foto sairia preta, então o botão passa a abrir a do celular
      if (v?.srcObject?.getVideoTracks()[0]?.readyState !== "live") {
        setModo("aparelho");
        return;
      }
    }
    setMarca(icone);
    try {
      if (!doAparelho) {
        v.pause();
        navigator.vibrate?.(40);
      }
      const texto = semCarimbo ? null : carimbo(new Date(), lugarAgora());
      const [foto] = await Promise.all([
        doAparelho
          ? reduzirArquivo(doAparelho, lado, texto, nitida)
          : reduzirFoto(v, v.videoWidth, v.videoHeight, lado, texto, nitida),
        esperar(450),
      ]);
      await entregar((await loja.guardarArquivo(foto)) ?? { motivo: SEM_ESPACO });
    } catch {
      // foto vazia: a pessoa toca de novo
    } finally {
      setMarca(null);
      video.current?.play().catch(() => {});
    }
  }

  return { video, modo, marca, tirar };
}

const COR = { polegar_baixo: "bg-ruim", polegar_cima: "bg-bom", certo: "bg-bom" };

export const Marca = ({ icone }) =>
  icone && (
    <div className="absolute inset-0 flex items-center justify-center bg-black/30">
      <span className={`rounded-full p-6 text-white ${COR[icone]}`}>
        <Icone nome={icone} className="h-24 w-24" />
      </span>
    </div>
  );

/** O que a câmera vê, com o exemplo no canto e a luz do celular, quando ele deixa acender. */
export function Visor({ camera, tela, referencia }) {
  const [luz, setLuz] = useState(false);
  const temExemplo = !tela.referencia || referencia.foto;
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden bg-slate-900">
      <video ref={camera.video} playsInline muted className="h-full w-full object-cover" />
      {temExemplo && (
        <div className="absolute left-3 top-3 w-[42%] max-w-[190px] rounded-2xl border-4 border-white bg-white/95 p-1 shadow-lg">
          <Exemplo tela={tela} referencia={referencia} className="max-h-[190px] w-full" />
        </div>
      )}
      {camera.modo === "viva" && temLuz() && (
        <button
          type="button"
          aria-label="Luz"
          aria-pressed={luz}
          onClick={() => ligarLuz(!luz).then(setLuz)}
          className={`absolute right-3 top-3 flex h-16 w-16 items-center justify-center rounded-full ${luz ? "bg-amber-400 text-tinta" : "bg-black/50 text-white"}`}
        >
          <Icone nome="luz" className="h-9 w-9" />
        </button>
      )}
      <Marca icone={camera.marca} />
    </div>
  );
}

/** Sem câmera na página: o próprio botão abre a câmera do celular. */
export function BotaoDeFoto({ className, aoTirar, children }) {
  return (
    <label className={className}>
      {children}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => {
          const [arquivo] = e.target.files;
          e.target.value = "";
          if (arquivo) aoTirar(arquivo);
        }}
      />
    </label>
  );
}
