// Escolher tocando no desenho, e "O que tem?": as opções em botões, e falar em vez de escrever.
import React, { useEffect, useRef, useState } from "react";
import { gravar, LIMITE_S, podeGravar } from "../dados/audio.js";
import Desenho from "../desenhos/Desenho.jsx";
import {
  Botao,
  BotaoPequeno,
  Destaque,
  Dica,
  Moldura,
  Titulo,
  useFoto,
  usePagina,
  useToque,
} from "../pecas/base.jsx";
import { Exemplo, FotoGrande, useReferencia } from "../pecas/exemplo.jsx";
import Icone from "../pecas/Icone.jsx";

const ALTURA_DO_DESENHO = "max-h-[max(48px,calc(40dvh_-_175px))]"; // três linhas de cartões cabem sem rolar

/** `baixo`: só tantos quantos cabem na tela; o que sobra sozinho na última linha fica `deitado`. */
function Cartao({ opcao, baixo, deitado, aoTocar }) {
  const tocar = useToque(aoTocar);
  return (
    <button
      type="button"
      onClick={tocar}
      className={`flex items-center rounded-2xl border-4 border-slate-300 bg-white p-2 active:bg-slate-200 ${deitado ? "col-span-2 justify-center gap-4" : "flex-col"}`}
    >
      <Desenho
        nome={opcao.desenho}
        className={deitado ? "w-20" : `w-full ${baixo ? ALTURA_DO_DESENHO : ""}`}
      />
      <span className="mt-1 text-balance text-[20px] font-extrabold leading-tight">
        {opcao.rotulo}
      </span>
    </button>
  );
}

/** Um desenho por opção, dois por linha. `compacta`: são poucas, e nenhuma pode ficar escondida embaixo. */
export function Escolha({ tela, tocar }) {
  const sobra = tela.compacta && tela.opcoes.length % 2 === 1 ? tela.opcoes.length - 1 : null;
  return (
    <Moldura
      aoVoltar={tela.voltar ? () => tocar({ tipo: "voltar" }) : null}
      progresso={tela.progresso}
    >
      <Titulo>{tela.titulo}</Titulo>
      <Dica>{tela.dica}</Dica>
      <div className="mt-3 grid grid-cols-2 gap-3 pb-4">
        {tela.opcoes.map((o, i) => (
          <Cartao
            key={o.rotulo}
            opcao={o}
            baixo={tela.compacta}
            deitado={i === sobra}
            aoTocar={() => tocar(o.acao ?? { tipo: "escolher", valor: o.valor })}
          />
        ))}
      </div>
    </Moldura>
  );
}

function Quadrado({ opcao, aoTocar }) {
  const tocar = useToque(aoTocar);
  return (
    <button
      type="button"
      onClick={tocar}
      className={`flex min-h-[84px] items-center justify-center rounded-2xl border-4 border-slate-300 bg-white font-black tabular-nums active:bg-slate-200 ${opcao.rotulo.length > 2 ? "text-[24px]" : "text-[38px]"}`}
    >
      {opcao.rotulo}
    </button>
  );
}

/** Quantas faltam ou quantas tem: um número por quadrado, sem teclado. */
export function Quantas({ tela, tocar }) {
  const referencia = useReferencia(tela.referencia);
  return (
    <Moldura
      aoVoltar={referencia.fechar ?? (() => tocar({ tipo: "voltar" }))}
      progresso={tela.progresso}
      rodape={
        tela.nao_tem && (
          <Botao
            deitado
            cor="claro"
            icone="x"
            rotulo="NÃO TEM"
            aoTocar={() => tocar({ tipo: "nao_tem" })}
          />
        )
      }
    >
      {tela.referencia && (
        <Exemplo
          tela={tela}
          referencia={referencia}
          className="mx-auto min-h-[96px] w-full flex-1"
        />
      )}
      <Destaque>{tela.destaque}</Destaque>
      <Titulo>{tela.titulo}</Titulo>
      <Dica>{tela.dica}</Dica>
      <div className="mt-4 grid grid-cols-3 gap-3 pb-4">
        {tela.opcoes.map((o) => (
          <Quadrado key={o.rotulo} opcao={o} aoTocar={() => tocar(o.acao)} />
        ))}
      </div>
      <FotoGrande referencia={referencia} nome={tela.destaque} />
    </Moldura>
  );
}

function Miniatura({ id }) {
  const foto = useFoto(id);
  return (
    <img
      src={foto ?? undefined}
      alt=""
      className="h-16 w-16 rounded-xl bg-slate-200 object-cover"
    />
  );
}

function Defeito({ texto, aoTocar }) {
  const tocar = useToque(aoTocar);
  return (
    <button
      type="button"
      onClick={tocar}
      className="min-h-[56px] w-full rounded-2xl border-4 border-slate-300 bg-white px-3 py-1 text-left text-[21px] font-bold leading-tight active:bg-slate-200 min-[360px]:min-h-[64px] min-[360px]:px-4 min-[360px]:py-2 min-[360px]:text-[23px]"
    >
      {texto}
    </button>
  );
}

export function Defeitos({ tela, tocar }) {
  return (
    <Moldura
      aoVoltar={() => tocar({ tipo: "voltar" })}
      progresso={tela.progresso}
      rodape={
        <Botao
          rotulo="FALAR"
          icone="microfone"
          deitado
          aoTocar={() => tocar({ tipo: "outra_coisa" })}
        />
      }
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[24px] font-extrabold leading-tight min-[360px]:text-[30px]">
            {tela.titulo}
          </h1>
          <p className="text-[19px] font-medium leading-tight text-slate-600 min-[360px]:leading-normal">
            {tela.sub}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          {tela.fotos.slice(0, 1).map((f) => (
            <Miniatura key={f.id} id={f.id} />
          ))}
          {tela.fotos.length > 0 && tela.fotos.length < 3 && (
            <button
              type="button"
              aria-label="Tirar mais uma foto"
              onClick={() => tocar({ tipo: "mais_foto" })}
              className="flex h-16 w-16 items-center justify-center rounded-xl border-4 border-slate-300 bg-white"
            >
              <Icone nome="camera" className="h-8 w-8" />
            </button>
          )}
        </div>
      </div>
      <div className="mt-2 space-y-2 pb-2 min-[360px]:mt-3 min-[360px]:space-y-3">
        {tela.opcoes.map((o) => (
          <Defeito key={o} texto={o} aoTocar={() => tocar({ tipo: "escolher", valor: o })} />
        ))}
      </div>
    </Moldura>
  );
}

/** Quem não escreve nunca fica preso aqui: o botão de baixo manda só a foto. */
function Escrever({ titulo, mudo, soFoto, aoVoltar, aoTerminar }) {
  const [texto, setTexto] = useState("");
  const escreveu = texto.trim() !== "";
  return (
    <Moldura
      aoVoltar={aoVoltar}
      rodape={
        <Botao
          deitado
          icone="certo"
          cor={escreveu ? "escuro" : "claro"}
          rotulo={escreveu ? "PRONTO" : soFoto}
          aoTocar={() => aoTerminar(texto)}
        />
      }
    >
      <Titulo>{titulo}</Titulo>
      {mudo && <Dica>O microfone não abriu</Dica>}
      <textarea
        autoFocus={!mudo}
        maxLength={300}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        className="mt-4 h-40 w-full select-text rounded-2xl border-4 border-slate-400 bg-white p-3 text-[22px]"
      />
    </Moldura>
  );
}

export function Falar({ tela, tocar }) {
  const { loja } = usePagina();
  const [mudo, setMudo] = useState(() => !podeGravar());
  const [modo, setModo] = useState(mudo ? "escrever" : "pronto");
  const [segundos, setSegundos] = useState(0);
  const [curto, setCurto] = useState(false);
  const parar = useRef(null);
  const abrindo = useRef(null); // o pedido de microfone que ainda vale; saiu da tela ou desistiu, não vale mais

  useEffect(
    () => () => {
      abrindo.current = null;
      parar.current?.(); // saiu da tela: solta o microfone
    },
    []
  );

  async function acabar() {
    const fim = parar.current;
    parar.current = null;
    if (!fim) return;
    setModo("guardando");
    const som = await fim().catch(() => null);
    if (!som || som.segundos < 1) {
      setCurto(true);
      setSegundos(0);
      setModo("pronto");
      return;
    }
    const arquivo = await loja.guardarArquivo(som);
    tocar(
      arquivo ? { tipo: "audio", arquivo } : { tipo: "escrever", texto: "Sem espaço para o áudio" }
    );
  }

  useEffect(() => {
    if (modo !== "gravando") return undefined;
    const relogio = setInterval(() => setSegundos((s) => s + 1), 1000);
    return () => clearInterval(relogio);
  }, [modo]);
  useEffect(() => {
    if (segundos >= LIMITE_S) acabar();
  }, [segundos]);

  async function comecar() {
    if (abrindo.current) return; // o segundo toque abriria outro microfone
    const este = {};
    abrindo.current = este;
    try {
      const fim = await gravar();
      if (abrindo.current !== este) return void fim();
      parar.current = fim;
      setCurto(false);
      setSegundos(0);
      setModo("gravando");
    } catch {
      if (abrindo.current !== este) return;
      setMudo(true); // sem microfone ou sem permissão
      setModo("escrever");
    } finally {
      if (abrindo.current === este) abrindo.current = null;
    }
  }

  if (modo === "escrever")
    return (
      <Escrever
        titulo={tela.escrever}
        mudo={mudo}
        soFoto={tela.so_foto}
        aoVoltar={() => (mudo ? tocar({ tipo: "voltar" }) : setModo("pronto"))}
        aoTerminar={(texto) => tocar({ tipo: "escrever", texto })}
      />
    );
  const gravando = modo === "gravando";
  return (
    <Moldura
      aoVoltar={() => tocar({ tipo: "voltar" })}
      rodape={
        !gravando && (
          <BotaoPequeno
            rotulo="Prefiro escrever"
            aoTocar={() => {
              abrindo.current = null;
              setModo("escrever");
            }}
          />
        )
      }
    >
      <Titulo>{gravando ? "Pode falar" : tela.titulo}</Titulo>
      <Dica>
        {curto
          ? "Não deu para ouvir. Fale de novo."
          : gravando
            ? "Toque para parar"
            : "Toque e fale"}
      </Dica>
      <div className="flex flex-1 flex-col items-center justify-center">
        <button
          type="button"
          disabled={modo === "guardando"}
          aria-label={gravando ? "Parar" : "Falar"}
          onClick={gravando ? acabar : comecar}
          className={`flex h-48 w-48 items-center justify-center rounded-full text-white ${gravando ? "animate-pulse bg-ruim" : "bg-tinta"}`}
        >
          <Icone nome={gravando ? "quadrado" : "microfone"} className="h-24 w-24" />
        </button>
        <p className="mt-4 h-10 text-[32px] font-black tabular-nums">
          {gravando ? `0:${String(segundos).padStart(2, "0")}` : ""}
        </p>
      </div>
    </Moldura>
  );
}
