// Uma foto só, sem pergunta: a do defeito, a do painel, a do comprovante e a que a pessoa quis tirar de novo.
import React, { useState } from "react";
import { BotaoPequeno, Dica, Moldura, Titulo, Topo } from "../pecas/base.jsx";
import { BotaoDeFoto, useCamera, Visor } from "../pecas/camera.jsx";
import { Exemplo, FotoGrande, useReferencia } from "../pecas/exemplo.jsx";
import Icone from "../pecas/Icone.jsx";
import { Escolha } from "./Escolha.jsx";

/** Por que não dá para tirar a foto: responde e segue sem ela. A opção com `acao` responde outra coisa. */
export const PorQueNaoDa = ({ tela, tocar, aoVoltar }) => (
  <Escolha
    tela={{
      id: `${tela.id}/sem_foto`,
      titulo: "Por que não dá?",
      opcoes: tela.semFoto.map((m) => ({ ...m, rotulo: m.valor })),
      voltar: true,
    }}
    tocar={(acao) => {
      if (acao.tipo === "voltar") return aoVoltar();
      return tocar(acao.tipo === "escolher" ? { tipo: "sem_foto", motivo: acao.valor } : acao);
    }}
  />
);

/**
 * O caminho menos usado, embaixo da câmera. Some quando a pergunta muda. Com um motivo só, escrito no próprio botão, o
 * toque já responde. `link(guardando)`: enquanto a foto é guardada ele espera, senão a resposta chegaria antes da foto
 * e a foto se perderia.
 */
export function useSemFoto({ id, semFoto: motivos }, tocar) {
  const [aberto, setAberto] = useState(null);
  const direto = typeof motivos === "string";
  return {
    semFoto: aberto === id,
    fechar: () => setAberto(null),
    link: (guardando) => (
      <BotaoPequeno
        key={id}
        desligado={Boolean(guardando)}
        rotulo={direto ? motivos.toUpperCase() : "Não consigo tirar foto"}
        aoTocar={() => (direto ? tocar({ tipo: "sem_foto", motivo: motivos }) : setAberto(id))}
      />
    ),
  };
}

/** Enquanto a foto é guardada a seta espera: a resposta cairia na pergunta anterior. */
export const voltarDaFoto = (tela, camera, tocar) =>
  tela.voltar ? () => (camera.marca ? null : tocar({ tipo: "voltar" })) : null;

/** Em cima da câmera, no preto. */
export const TituloClaro = ({ tela, children }) => (
  <div className="shrink-0 px-3 py-2 text-center">
    {children}
    <h1 className="text-balance text-[27px] font-extrabold leading-tight">{tela.titulo}</h1>
    {tela.dica && (
      <p className="text-balance text-[19px] font-medium leading-snug text-slate-200">
        {tela.dica}
      </p>
    )}
  </div>
);

export default function Foto({ tela, tocar }) {
  const { semFoto, fechar, link } = useSemFoto(tela, tocar);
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
            <BotaoDeFoto
              aoTirar={tirar}
              className="flex min-h-[96px] w-full items-center justify-center gap-4 rounded-2xl bg-tinta text-[26px] font-extrabold text-white active:bg-slate-700"
            >
              <Icone nome="camera" className="h-12 w-12" />
              {camera.marca ? "GUARDANDO..." : "TIRAR FOTO"}
            </BotaoDeFoto>
            {link(camera.marca)}
          </>
        }
      >
        <Exemplo
          tela={tela}
          referencia={referencia}
          className="mx-auto min-h-[120px] w-full flex-1"
        />
        <Titulo>{tela.titulo}</Titulo>
        <Dica>{tela.dica}</Dica>
        {grande}
      </Moldura>
    );
  return (
    <main className="h-tela mx-auto flex max-w-[560px] flex-col bg-black text-white">
      <Topo aoVoltar={voltar} progresso={tela.progresso} claro />
      <TituloClaro tela={tela} />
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
        {link(camera.marca)}
      </footer>
      {grande}
    </main>
  );
}
