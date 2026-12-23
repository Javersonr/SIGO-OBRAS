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
import { PorQueNaoDa, useSemFoto } from "./Foto.jsx";

export default function Olhar({ tela, tocar }) {
  const { semFoto, fechar, link } = useSemFoto(tela.id);
  const camera = useCamera(tela, !semFoto);
  const referencia = useReferencia(tela.referencia);

  const responder = (b, doAparelho) =>
    camera.tirar(b.icone, (foto) => tocar({ ...b.acao, foto }), doAparelho);
  const voltar = referencia.fechar ?? (tela.voltar ? () => tocar({ tipo: "voltar" }) : null);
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
            {link}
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
      <div className="shrink-0 px-3 py-2 text-center">
        <Faixa>{tela.faixa}</Faixa>
        <h1 className="text-balance text-[27px] font-extrabold leading-tight">{tela.titulo}</h1>
        {tela.dica && (
          <p className="text-balance text-[19px] font-medium leading-snug text-slate-200">
            {tela.dica}
          </p>
        )}
      </div>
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
        {link}
      </footer>
      {grande}
    </main>
  );
}
