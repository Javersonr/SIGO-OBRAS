// Uma pergunta, um desenho e dois botões. É a tela que a pessoa mais vê.
import React, { useEffect } from "react";
import { largarCamera } from "../dados/camera.js";
import Desenho from "../desenhos/Desenho.jsx";
import {
  Botao,
  BotaoPequeno,
  Destaque,
  Dica,
  Dupla,
  Faixa,
  Moldura,
  Titulo,
  useFoto,
} from "../pecas/base.jsx";
import { Exemplo, FotoGrande, useReferencia } from "../pecas/exemplo.jsx";
import Icone from "../pecas/Icone.jsx";

const marcado = (tela, botao) => Boolean(tela.resposta) && botao.acao?.tipo === tela.resposta;

/** `extra`: o caminho menos usado, embaixo dos dois botões. */
export function Pergunta({ tela, tocar, extra = null }) {
  const foto = useFoto(tela.arquivo?.id);
  // olhando a foto que acabou de tirar: a câmera espera a resposta, porque a próxima tela pode ser ela outra vez
  const comFoto = Boolean(tela.arquivo);
  useEffect(() => {
    if (!comFoto) return undefined;
    largarCamera(20_000);
    return () => largarCamera();
  }, [comFoto]);
  const referencia = useReferencia(tela.referencia);
  const temExemplo = tela.desenho || (tela.referencia && !tela.arquivo);
  const botoes = tela.botoes.map((b) => (
    <Botao
      key={b.rotulo}
      rotulo={b.rotulo}
      icone={b.icone}
      cor={b.cor}
      marcado={marcado(tela, b)}
      aoTocar={() => tocar(b.acao)}
    />
  ));
  return (
    <Moldura
      aoVoltar={referencia.fechar ?? (tela.voltar ? () => tocar({ tipo: "voltar" }) : null)}
      progresso={tela.progresso}
      rodape={
        <>
          {botoes.length > 1 ? <Dupla>{botoes}</Dupla> : botoes}
          {tela.outra_foto && (
            <BotaoPequeno
              icone="camera"
              rotulo={tela.arquivo ? "Tirar outra foto" : "Tirar foto"}
              aoTocar={() => tocar({ tipo: "outra_foto" })}
            />
          )}
          {tela.nao_tem && (
            <BotaoPequeno
              icone={tela.resposta === "nao_tem" ? "certo" : null}
              rotulo="NÃO TEM"
              aoTocar={() => tocar({ tipo: "nao_tem" })}
            />
          )}
          {extra}
        </>
      }
    >
      <Faixa>{tela.faixa}</Faixa>
      {foto && (
        <img src={foto} alt="" className="mx-auto min-h-0 flex-1 rounded-2xl object-contain" />
      )}
      {temExemplo && (
        <Exemplo
          tela={tela}
          referencia={referencia}
          className="mx-auto min-h-[96px] w-full flex-1"
        />
      )}
      {tela.numero && (
        <p className="my-2 text-center text-[60px] font-black leading-none tabular-nums">
          {tela.numero}
          <span className="block text-[24px] font-bold text-slate-600">{tela.unidade}</span>
        </p>
      )}
      <Titulo>{tela.titulo}</Titulo>
      <Destaque>{tela.destaque}</Destaque>
      <Dica alerta={tela.alerta}>{tela.dica}</Dica>
      {/* o nome do item na folha da concessionária: é para o técnico */}
      {tela.oficial && (
        <p className="mt-1 text-balance text-center text-[14px] leading-tight text-slate-600">
          {tela.oficial}
        </p>
      )}
      <FotoGrande referencia={referencia} nome={tela.titulo} />
    </Moldura>
  );
}

/** "Anotado. O gestor vai ver." Passa sozinho; quem tem pressa toca. */
export function Recado({ tela, tocar }) {
  useEffect(() => {
    const ler = Math.max(1800, tela.texto.length * 75);
    const relogio = setTimeout(() => tocar({ tipo: "visto" }), ler);
    return () => clearTimeout(relogio);
  }, []); // só ao aparecer
  return (
    <main
      className="h-tela flex flex-col items-center justify-center bg-bom px-6 text-center text-white"
      onClick={() => tocar({ tipo: "visto" })}
    >
      <Icone nome="certo" className="h-32 w-32" />
      <h1 className="text-[40px] font-black">{tela.titulo}</h1>
      <p className="text-[24px] font-semibold">{tela.texto}</p>
    </main>
  );
}

export function Espera({ titulo, desenho }) {
  return (
    <main className="h-tela flex flex-col items-center justify-center gap-6 bg-fundo px-6 text-center text-tinta">
      {desenho && <Desenho nome={desenho} className="w-full max-w-[280px]" />}
      <div className="h-14 w-14 animate-spin rounded-full border-8 border-slate-300 border-t-tinta" />
      <h1 className="text-[30px] font-extrabold leading-tight">{titulo}</h1>
    </main>
  );
}
