// Preparar o celular: o link que a empresa manda e o ícone na tela do aparelho.
import React, { useEffect, useRef, useState } from "react";
import { abrirCamera, largarCamera } from "../dados/camera.js";
import { lerEndereco } from "../nucleo/entrada.js";
import Desenho from "../desenhos/Desenho.jsx";
import { Botao, Dica, Moldura, Titulo, Topo, usePagina } from "../pecas/base.jsx";
import Icone from "../pecas/Icone.jsx";

/** A câmera procurando o código (QR). `aoLer` recebe o que o endereço quer dizer. */
export function LerCodigo({ aoLer, aoVoltar }) {
  const video = useRef(null);
  const [erro, setErro] = useState(null);

  useEffect(() => {
    let aqui = true;
    let relogio = null;
    const tela = document.createElement("canvas");
    const pincel = tela.getContext("2d", { willReadFrequently: true });
    async function procurar(jsQR) {
      const v = video.current;
      if (!aqui || !v) return;
      if (v.videoWidth) {
        const escala = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
        tela.width = Math.round(v.videoWidth * escala);
        tela.height = Math.round(v.videoHeight * escala);
        pincel.drawImage(v, 0, 0, tela.width, tela.height);
        const { data } = pincel.getImageData(0, 0, tela.width, tela.height);
        const lido = jsQR(data, tela.width, tela.height)?.data;
        const endereco = lido && lerEndereco(lido);
        if (endereco?.link || endereco?.caminhao) {
          navigator.vibrate?.(60);
          aoLer(endereco);
          return;
        }
        if (lido) setErro("Este código não é do checklist.");
      }
      relogio = setTimeout(() => procurar(jsQR), 180);
    }
    (async () => {
      try {
        const [{ default: jsQR }, imagem] = await Promise.all([import("jsqr"), abrirCamera()]);
        if (!aqui) return;
        video.current.srcObject = imagem;
        await video.current.play();
        procurar(jsQR);
      } catch (e) {
        if (aqui)
          setErro(
            e?.name === "NotAllowedError"
              ? "O celular não deixou usar a câmera. Peça ajuda no escritório."
              : "A câmera não abriu. Peça o link por mensagem."
          );
      }
    })();
    return () => {
      aqui = false;
      clearTimeout(relogio);
      largarCamera();
    };
  }, []); // uma câmera por abertura

  return (
    <main className="h-tela mx-auto flex max-w-[560px] flex-col bg-black text-white">
      <Topo aoVoltar={aoVoltar} claro />
      <h1 className="text-balance px-4 py-3 text-center text-[26px] font-extrabold leading-tight">
        Aponte para o código no computador
      </h1>
      <div className="relative min-h-0 flex-1 overflow-hidden bg-slate-900">
        <video ref={video} playsInline muted className="h-full w-full object-cover" />
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="aspect-square w-[72%] rounded-3xl border-8 border-white/90" />
        </div>
      </div>
      <p className="rodape min-h-[72px] px-4 pt-4 text-center text-[20px] font-bold text-amber-300">
        {erro}
      </p>
    </main>
  );
}

/** Sem link que sirva: a pessoa toca no que a empresa mandou, ou lê o código com a câmera. */
export function SemLink() {
  const { loja, estado } = usePagina();
  const [titulo, dica] = estado.links_velhos.length
    ? ["Este link não vale mais", "Peça o link no escritório."]
    : ["Toque no link que a empresa mandou", "Checklist do caminhão"];
  return (
    <Moldura
      rodape={
        <Botao
          deitado
          icone="codigo"
          rotulo="LER O CÓDIGO"
          aoTocar={() => loja.irPara({ nome: "ler_codigo" })}
        />
      }
    >
      <Desenho nome="inicio:caminhao" className="mx-auto min-h-[140px] w-full flex-1" />
      <Titulo>{titulo}</Titulo>
      <Dica>{dica}</Dica>
    </Moldura>
  );
}

/** Na primeira vez deste celular: pôr o ícone na tela. Sem esse pedido do aparelho, passa direto. */
export function BoasVindas({ instalar }) {
  const { loja } = usePagina();
  const inicio = () => loja.irPara({ nome: "inicio" });
  useEffect(() => {
    if (!instalar) inicio(); // também depois de instalar: o pedido do Android só vale uma vez
  }, [instalar]);
  if (!instalar) return null;
  return (
    <Moldura
      rodape={
        <>
          <Botao deitado icone="baixar" rotulo="COLOCAR NO CELULAR" aoTocar={instalar} />
          <Botao deitado cor="claro" rotulo="AGORA NÃO" aoTocar={inicio} />
        </>
      }
    >
      <Desenho nome="instalar:android" className="mx-auto min-h-[140px] w-full flex-1" />
      <Titulo>Coloque o checklist na tela do celular</Titulo>
      <Dica>Assim abre com um toque, até sem internet</Dica>
    </Moldura>
  );
}

const PASSOS_DO_IPHONE = [
  { desenho: "instalar:iphone1", texto: "Toque em Compartilhar" },
  { desenho: "instalar:iphone2", texto: "Toque em Adicionar à Tela de Início" },
  { desenho: "instalar:pronto", texto: "Abra pelo desenho na tela do iPhone" },
];

/** No iPhone, o que se guarda no Safari não aparece no ícone: aqui só ensina. */
export function EnsinarIphone({ temLink }) {
  return (
    <main className="h-tela mx-auto flex max-w-[560px] flex-col overflow-y-auto bg-fundo px-4 py-4 text-tinta">
      <Titulo>
        {temLink ? "Coloque o checklist no iPhone" : "Toque no link que a empresa mandou"}
      </Titulo>
      {temLink ? (
        <ol className="mt-3 flex min-h-0 flex-1 flex-col gap-3">
          {PASSOS_DO_IPHONE.map((p, i) => (
            <li
              key={p.texto}
              className="flex min-h-0 flex-1 items-center gap-3 rounded-2xl border-4 border-slate-300 bg-white p-3"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-tinta text-[26px] font-black text-white">
                {i + 1}
              </span>
              <Desenho nome={p.desenho} className="h-full max-h-[150px] w-[42%]" />
              <span className="flex-1 text-[21px] font-extrabold leading-tight">{p.texto}</span>
            </li>
          ))}
        </ol>
      ) : (
        <>
          <Desenho nome="inicio:caminhao" className="my-6 w-full" />
          <Dica>Ou aponte a câmera do iPhone para o código.</Dica>
        </>
      )}
    </main>
  );
}

export function Desligado() {
  const { loja } = usePagina();
  return (
    <Moldura
      rodape={<Botao deitado icone="certo" rotulo="VER DE NOVO" aoTocar={() => loja.baixar()} />}
    >
      <div className="flex flex-1 flex-col items-center justify-center">
        <Icone nome="relogio" className="h-28 w-28 text-slate-500" />
        <Titulo>O checklist ainda não está ligado</Titulo>
        <Dica>Fale com o escritório</Dica>
      </div>
    </Moldura>
  );
}

/** Não coube mais nada: a pergunta não anda até a pessoa abrir espaço. */
export function Cheio() {
  const { loja } = usePagina();
  return (
    <Moldura
      rodape={
        <Botao deitado icone="certo" rotulo="TENTAR DE NOVO" aoTocar={() => loja.tentarDeNovo()} />
      }
    >
      <div className="flex flex-1 flex-col items-center justify-center">
        <Icone nome="pare" className="h-28 w-28 text-ruim" />
        <Titulo>Celular cheio</Titulo>
        <Dica>Apague vídeos e fotos. O que você já respondeu está guardado.</Dica>
      </div>
    </Moldura>
  );
}
