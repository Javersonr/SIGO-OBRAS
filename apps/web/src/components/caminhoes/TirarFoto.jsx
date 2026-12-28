// Pôr uma foto, da câmera ou da galeria. O iPhone e o computador já perguntam qual das duas. O Android novo, quando a página
// pede uma imagem, mostra só a galeria: nele a câmera abre aqui dentro.
import React, { forwardRef, useEffect, useRef, useState } from "react";
import { Camera, Images, Loader2 } from "lucide-react";
import { abrirCamera, largarCamera } from "@/campo/dados/camera";
import { reduzirFoto } from "@/campo/dados/foto";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BotaoGrande, Faixa, Folha, useAcao } from "./comum";

/**
 * A câmera tem de abrir na página? Olha também o toque: em "site para computador" o Android se apresenta como Linux.
 * Quando o campo aceita PDF, o Android mostra a câmera junto com os arquivos.
 */
export function cameraNaPagina(tipos, janela = globalThis) {
  const aparelho = janela.navigator?.userAgent ?? "";
  if (/iPhone|iPad|Macintosh/.test(aparelho)) return false;
  const toque = /Android/.test(aparelho) || janela.matchMedia?.("(pointer: coarse)").matches;
  return Boolean(toque) && tipos.split(",").every((tipo) => tipo.startsWith("image/"));
}

/** Um campo de arquivo com cara de botão. Com `capture`, o próprio celular abre a câmera dele. */
const CampoDeArquivo = forwardRef(function CampoDeArquivo(
  { rotulo, tipos, capture, escolher, disabled, children, ...caixa },
  ref
) {
  return (
    <label ref={ref} {...caixa}>
      {children}
      <input
        type="file"
        accept={tipos}
        capture={capture}
        className="sr-only"
        aria-label={rotulo}
        disabled={disabled}
        onChange={(e) => {
          const [arquivo] = e.target.files;
          e.target.value = ""; // a mesma foto pode ser escolhida de novo
          if (arquivo) escolher(arquivo);
        }}
      />
    </label>
  );
});

const BOTAO = cn(
  buttonVariants({ variant: "outline" }),
  "h-14 cursor-pointer text-base focus-within:ring-2 focus-within:ring-ring"
);
const NAO_ABRIU = {
  negada:
    "O celular não deixou usar a câmera aqui. Para liberar, toque no desenho ao lado do endereço da página, depois em Permissões e em Câmera. Ou use um dos botões de baixo.",
  fechada: "A câmera não abriu aqui. Use um dos botões de baixo.",
};

/** modo: abrindo, viva, parada (a foto que a pessoa acabou de tirar), negada ou fechada (não abriu). */
export function TelaDaCamera({
  nome,
  tipos,
  modo,
  video,
  ocupado,
  erro,
  tirar,
  outra,
  usar,
  escolher,
  voltar,
}) {
  const grande = { className: "h-14 text-base", disabled: ocupado };
  return (
    <Folha
      titulo={modo === "parada" ? "Ficou boa?" : "Tirar foto"}
      detalhe={nome}
      voltar={voltar}
      rodape={
        <>
          <Faixa tom="erro">{erro}</Faixa>
          {modo === "parada" ? (
            <div className="grid grid-cols-2 gap-2">
              <BotaoGrande {...grande} variant="outline" onClick={outra}>
                Tirar outra
              </BotaoGrande>
              <BotaoGrande {...grande} onClick={usar}>
                Usar esta foto
              </BotaoGrande>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <CampoDeArquivo tipos={tipos} escolher={escolher} className={BOTAO}>
                <Images />
                Galeria
              </CampoDeArquivo>
              {NAO_ABRIU[modo] ? (
                <CampoDeArquivo
                  tipos={tipos}
                  capture="environment"
                  escolher={escolher}
                  className={BOTAO}
                >
                  <Camera />
                  Câmera
                </CampoDeArquivo>
              ) : (
                <BotaoGrande {...grande} disabled={modo !== "viva"} onClick={tirar}>
                  <Camera />
                  Tirar foto
                </BotaoGrande>
              )}
            </div>
          )}
        </>
      }
    >
      <Faixa>{NAO_ABRIU[modo]}</Faixa>
      <div
        hidden={Boolean(NAO_ABRIU[modo])}
        className="relative h-full min-h-64 overflow-hidden rounded-xl bg-slate-900"
      >
        {/* a foto que sai é a que aparece: nada fica cortado na tela */}
        <video
          ref={video}
          playsInline
          muted
          className="absolute inset-0 h-full w-full object-contain"
        />
        {modo === "abrindo" && (
          <p className="absolute inset-0 flex items-center justify-center gap-2 text-white">
            <Loader2 className="h-5 w-5 animate-spin" />
            Abrindo a câmera...
          </p>
        )}
      </div>
    </Folha>
  );
}

const ESPERA_MS = 8000;

function CameraDaPagina({ nome, tipos, entregar, voltar }) {
  const video = useRef(null);
  const [modo, setModo] = useState("abrindo");
  const { fazer, ocupado, erro } = useAcao();

  useEffect(() => {
    let aqui = true;
    let relogio;
    // depois que não abriu, nada muda ao voltar para a página: é assim que chega a foto que a câmera do celular tirou
    let desistiu = false;
    const naoAbriu = (qual) => {
      if (!aqui || document.hidden) return;
      desistiu = true;
      setModo(qual);
    };
    const ligar = async () => {
      setModo("abrindo");
      clearTimeout(relogio);
      relogio = setTimeout(() => naoAbriu("fechada"), ESPERA_MS);
      try {
        const imagem = await abrirCamera();
        if (!aqui || document.hidden) return;
        video.current.srcObject = imagem;
        await video.current.play();
        if (!aqui || document.hidden) return;
        clearTimeout(relogio);
        desistiu = false;
        setModo("viva");
      } catch (e) {
        clearTimeout(relogio);
        naoAbriu(e?.name === "NotAllowedError" ? "negada" : "fechada");
      }
    };
    const trocou = () => {
      if (document.hidden)
        clearTimeout(relogio); // a câmera fecha ao sair da página
      else if (!desistiu) ligar();
    };
    ligar();
    document.addEventListener("visibilitychange", trocou);
    return () => {
      aqui = false;
      clearTimeout(relogio);
      document.removeEventListener("visibilitychange", trocou);
      largarCamera();
    };
  }, []);

  const tirar = () => {
    // a câmera parou com a tela aberta: a foto sairia preta
    if (video.current.srcObject?.getVideoTracks()[0]?.readyState !== "live") {
      setModo("fechada");
      return;
    }
    video.current.pause();
    setModo("parada");
  };
  const outra = () => {
    setModo("viva");
    video.current.play().catch(() => setModo("fechada"));
  };
  const usar = () =>
    fazer(async () => {
      const v = video.current;
      const { bytes, mime } = await reduzirFoto(v, v.videoWidth, v.videoHeight).catch(() => {
        throw new Error("A foto não saiu. Tire outra.");
      });
      entregar(new File([bytes], "foto.jpg", { type: mime }));
    });

  return (
    <TelaDaCamera
      {...{ nome, tipos, modo, video, ocupado, erro, tirar, outra, usar, voltar }}
      escolher={entregar}
    />
  );
}

/** O que se toca para pôr uma foto. `nome`: de quem é a foto, no alto da câmera. `escolher(arquivo)`. */
export const PedirFoto = forwardRef(function PedirFoto(
  { nome, rotulo, tipos = "image/*", escolher, disabled, children, ...caixa },
  ref
) {
  const [aberta, setAberta] = useState(false);
  if (!cameraNaPagina(tipos))
    return (
      <CampoDeArquivo ref={ref} {...{ rotulo, tipos, escolher, disabled, children }} {...caixa} />
    );
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-label={rotulo}
        disabled={disabled}
        onClick={() => setAberta(true)}
        {...caixa}
      >
        {children}
      </button>
      {aberta && (
        <CameraDaPagina
          nome={nome}
          tipos={tipos}
          voltar={() => setAberta(false)}
          entregar={(arquivo) => {
            setAberta(false);
            escolher(arquivo);
          }}
        />
      )}
    </>
  );
});

/** O botão que pede uma foto ou um arquivo. `children`: o que ele diz enquanto nada foi escolhido. */
export const EscolherArquivo = ({ tipos, arquivo, escolher, icone: Icone = Camera, children }) => (
  <PedirFoto
    nome={children}
    tipos={tipos}
    escolher={escolher}
    className={cn(
      buttonVariants({ variant: "outline" }),
      "h-12 w-full cursor-pointer text-base focus-within:ring-2 focus-within:ring-ring"
    )}
  >
    <Icone />
    <span className="truncate">{arquivo ? arquivo.name : children}</span>
  </PedirFoto>
);
