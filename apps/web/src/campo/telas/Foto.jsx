// Uma foto só, sem pergunta: a do defeito, a do painel, a do comprovante e a que a pessoa quis tirar de novo.
import React, { useState } from "react";
import { BotaoPequeno, Moldura, Titulo, Topo } from "../pecas/base.jsx";
import { BotaoDeFoto, useCamera, Visor } from "../pecas/camera.jsx";
import { Exemplo, FotoGrande, useReferencia } from "../pecas/exemplo.jsx";
import Icone from "../pecas/Icone.jsx";
import { Escolha } from "./Escolha.jsx";

/** Por que não dá para tirar a foto: responde e segue sem ela. */
export const PorQueNaoDa = ({ tela, tocar, aoVoltar }) => (
  <Escolha
    tela={{
      id: `${tela.id}/sem_foto`,
      titulo: "Por que não dá?",
      opcoes: tela.semFoto.map((m) => ({ ...m, rotulo: m.valor })),
      voltar: true,
    }}
    tocar={(acao) =>
      acao.tipo === "voltar" ? aoVoltar() : tocar({ tipo: "sem_foto", motivo: acao.valor })
    }
  />
);

/** O caminho menos usado, embaixo da câmera. Some quando a pergunta muda. */
export function useSemFoto(id) {
  const [aberto, setAberto] = useState(null);
  const semFoto = aberto === id;
  return {
    semFoto,
    fechar: () => setAberto(null),
    link: <BotaoPequeno key={id} rotulo="Não consigo tirar foto" aoTocar={() => setAberto(id)} />,
  };
}

export default function Foto({ tela, tocar }) {
  const { semFoto, fechar, link } = useSemFoto(tela.id);
  const camera = useCamera(tela, !semFoto);
  const referencia = useReferencia(tela.referencia);

  const tirar = (doAparelho) =>
    camera.tirar(
      "certo",
      (foto) =>
        tocar(
          foto.sha256 ? { tipo: "foto", arquivo: foto } : { tipo: "sem_foto", motivo: foto.motivo }
        ),
      doAparelho
    );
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
            <BotaoDeFoto
              aoTirar={tirar}
              className="flex min-h-[96px] w-full items-center justify-center gap-4 rounded-2xl bg-tinta text-[26px] font-extrabold text-white active:bg-slate-700"
            >
              <Icone nome="camera" className="h-12 w-12" />
              {camera.marca ? "GUARDANDO..." : "TIRAR FOTO"}
            </BotaoDeFoto>
            {link}
          </>
        }
      >
        <Exemplo
          tela={tela}
          referencia={referencia}
          className="mx-auto min-h-[120px] w-full flex-1"
        />
        <Titulo>{tela.titulo}</Titulo>
        {grande}
      </Moldura>
    );
  return (
    <main className="h-tela mx-auto flex max-w-[560px] flex-col bg-black text-white">
      <Topo aoVoltar={voltar} progresso={tela.progresso} claro />
      <h1 className="text-balance px-4 py-2 text-center text-[27px] font-extrabold leading-tight">
        {tela.titulo}
      </h1>
      <Visor camera={camera} tela={tela} referencia={referencia} />
      <footer className="rodape shrink-0 px-3 pt-3 text-center">
        <button
          type="button"
          aria-label="Tirar foto"
          disabled={camera.modo !== "viva" || Boolean(camera.marca)}
          onClick={() => tirar()}
          className="mx-auto flex h-24 w-24 items-center justify-center rounded-full border-8 border-slate-400 bg-white text-tinta active:bg-slate-300 disabled:opacity-40"
        >
          <Icone nome="camera" className="h-12 w-12" />
        </button>
        {link}
      </footer>
      {grande}
    </main>
  );
}
