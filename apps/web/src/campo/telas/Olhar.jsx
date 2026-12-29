// A tela que a pessoa mais vê: aponta para a peça e toca em RUIM ou BOM. O toque responde e já tira a foto.
import React from "react";
import {
  aparenciaDoBotao,
  Botao,
  Dica,
  Dupla,
  Faixa,
  Moldura,
  Titulo,
  Topo,
} from "../pecas/base.jsx";
import { BotaoDeFoto, useCamera, Visor } from "../pecas/camera.jsx";
import { Exemplo, FotoGrande, useReferencia } from "../pecas/exemplo.jsx";
import Icone from "../pecas/Icone.jsx";
import { PorQueNaoDa, TituloClaro, useSemFoto, voltarDaFoto } from "./Foto.jsx";

export default function Olhar({ tela, tocar }) {
  const { semFoto, fechar, link } = useSemFoto(tela, tocar);
  const camera = useCamera(tela, !semFoto);
  const referencia = useReferencia(tela.referencia);

  const responder = (b, doAparelho) =>
    camera.tirar(b.icone, (foto) => tocar({ ...b.acao, foto }), doAparelho);
  const voltar = referencia.fechar ?? voltarDaFoto(tela, camera, tocar);
  const grande = <FotoGrande referencia={referencia} nome={tela.titulo} />;

  if (semFoto) return <PorQueNaoDa tela={tela} tocar={tocar} aoVoltar={fechar} />;
  if (camera.modo === "aparelho")
    return (
      <Moldura
        aoVoltar={voltar}
        progresso={tela.progresso}
        rodape={
          <>
            <Dupla>
              {tela.botoes.map((b) => (
                <BotaoDeFoto
                  key={b.rotulo}
                  aoTirar={(arquivo) => responder(b, arquivo)}
                  className={`${aparenciaDoBotao(b.cor)} ${camera.marca ? "opacity-40" : ""}`}
                >
                  <Icone nome={b.icone} className="h-12 w-12" />
                  <span className="flex items-center gap-2">
                    {b.rotulo}
                    <Icone nome="camera" className="h-7 w-7" />
                  </span>
                </BotaoDeFoto>
              ))}
            </Dupla>
            {link(camera.marca)}
          </>
        }
      >
        <Faixa>{tela.faixa}</Faixa>
        <Exemplo
          tela={tela}
          referencia={referencia}
          className="mx-auto min-h-[96px] w-full flex-1"
        />
        <Titulo>{tela.titulo}</Titulo>
        <Dica>{tela.dica}</Dica>
        {grande}
      </Moldura>
    );
  return (
    <main className="h-tela mx-auto flex max-w-[560px] flex-col bg-black text-white">
      <Topo aoVoltar={voltar} progresso={tela.progresso} claro />
      <TituloClaro tela={tela}>
        <Faixa>{tela.faixa}</Faixa>
      </TituloClaro>
      <Visor camera={camera} tela={tela} referencia={referencia} />
      <footer className="rodape shrink-0 px-3 pt-3">
        <div className={camera.modo === "viva" && !camera.marca ? "" : "opacity-40"}>
          <Dupla>
            {tela.botoes.map((b) => (
              <Botao
                key={b.rotulo}
                rotulo={b.rotulo}
                icone={b.icone}
                cor={b.cor}
                aoTocar={() => responder(b)}
              />
            ))}
          </Dupla>
        </div>
        {link(camera.marca)}
      </footer>
      {grande}
    </main>
  );
}
