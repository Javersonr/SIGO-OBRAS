// Pôr uma foto, da câmera ou da galeria. O iPhone e o computador já perguntam qual das duas. O Android novo, quando a página
// pede uma imagem, mostra só a galeria: nele a câmera abre aqui dentro.
import React, { forwardRef, useEffect, useRef, useState } from "react";
import { Camera, Images, Loader2 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ligarNaPagina } from "@/lib/caminhoes/camera-da-pagina";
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
    "O celular não deixou usar a câmera aqui. Para liberar, toque no desenho ao lado do endereço da página, depois em Permissões e em Câmera, e abra a foto de novo. Ou use um dos botões de baixo.",
  fechada: "A câmera não abriu aqui. Use um dos botões de baixo.",
};

/** Os botões trocam no mesmo lugar: num toque duplo, o segundo não responde pela tela que acabou de aparecer. */
function useToqueDuplo(tela) {
  const desde = useRef(0);
  useEffect(() => {
    desde.current = performance.now();
  }, [tela]);
  return (e) => {
    if (performance.now() - desde.current > 350) return;
    e.preventDefault();
    e.stopPropagation();
  };
}

/** `modo`: os da ligarNaPagina. */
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
  chamarCelular,
  escolher,
  voltar,
}) {
  const segurar = useToqueDuplo(modo === "parada");
  const grande = { className: "h-14 text-base", disabled: ocupado };
  return (
    <Folha
      titulo={modo === "parada" ? "Ficou boa?" : "Tirar foto"}
      detalhe={nome}
      // com o celular deitado sobra pouca altura: as margens encolhem, e a imagem aparece inteira
      className="[@media(max-height:480px)]:[&>div]:!py-1"
      voltar={voltar}
      rodape={
        <>
          <Faixa tom="erro">{erro}</Faixa>
          {modo === "parada" ? (
            <div className="grid grid-cols-2 gap-2" onClickCapture={segurar}>
              <BotaoGrande {...grande} variant="outline" onClick={outra}>
                Tirar outra
              </BotaoGrande>
              <BotaoGrande {...grande} onClick={usar}>
                Usar esta foto
              </BotaoGrande>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2" onClickCapture={segurar}>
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
                  onClick={chamarCelular}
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
        className="relative h-full min-h-32 overflow-hidden rounded-xl bg-slate-900"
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

function CameraDaPagina({ nome, tipos, entregar, voltar }) {
  const video = useRef(null);
  const camera = useRef(null);
  const [modo, setModo] = useState("abrindo");
  const { fazer, ocupado, erro } = useAcao();

  useEffect(() => {
    camera.current = ligarNaPagina(video, setModo);
    return () => camera.current.fechar();
  }, []);

  return (
    <TelaDaCamera
      {...{ nome, tipos, modo, video, ocupado, erro, voltar }}
      tirar={() => camera.current.tirar()}
      outra={() => camera.current.outra()}
      usar={() => fazer(async () => entregar(await camera.current.usar()))}
      chamarCelular={() => camera.current.chamarCelular()}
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
