// Escolher tocando no desenho, e "O que tem?": as opções em botões, e falar em vez de escrever.
import React, { useEffect, useRef, useState } from "react";
import { gravar, LIMITE_S, podeGravar } from "../dados/audio.js";
import Desenho from "../desenhos/Desenho.jsx";
import {
  Botao,
  BotaoPequeno,
  Dica,
  Moldura,
  Titulo,
  useFoto,
  usePagina,
  useToque,
} from "../pecas/base.jsx";
import Icone from "../pecas/Icone.jsx";

function Cartao({ opcao, aoTocar }) {
  const tocar = useToque(aoTocar);
  return (
    <button
      type="button"
      onClick={tocar}
      className="flex flex-col items-center rounded-2xl border-4 border-slate-300 bg-white p-2 active:bg-slate-200"
    >
      <Desenho nome={opcao.desenho} className="w-full" />
      <span className="mt-1 text-balance text-[20px] font-extrabold leading-tight">
        {opcao.rotulo}
      </span>
    </button>
  );
}

/** Um desenho por opção, dois por linha. */
export function Escolha({ tela, tocar }) {
  return (
    <Moldura
      aoVoltar={tela.voltar ? () => tocar({ tipo: "voltar" }) : null}
      progresso={tela.progresso}
    >
      <Titulo>{tela.titulo}</Titulo>
      <Dica>{tela.dica}</Dica>
      <div className="mt-3 grid grid-cols-2 gap-3 pb-4">
        {tela.opcoes.map((o) => (
          <Cartao
            key={o.rotulo}
            opcao={o}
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

/** Quantas faltam: um número por quadrado, sem teclado. */
export function Quantas({ tela, tocar }) {
  return (
    <Moldura aoVoltar={() => tocar({ tipo: "voltar" })} progresso={tela.progresso}>
      <Titulo>{tela.titulo}</Titulo>
      <Dica>{tela.dica}</Dica>
      <div className="mt-4 grid grid-cols-3 gap-3 pb-4">
        {tela.opcoes.map((o) => (
          <Quadrado key={o.rotulo} opcao={o} aoTocar={() => tocar(o.acao)} />
        ))}
      </div>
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
      className="min-h-[64px] w-full rounded-2xl border-4 border-slate-300 bg-white px-4 py-2 text-left text-[23px] font-bold leading-tight active:bg-slate-200"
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
          <h1 className="text-[30px] font-extrabold leading-tight">{tela.titulo}</h1>
          <p className="text-[19px] font-medium text-slate-600">{tela.sub}</p>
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
      <div className="mt-3 space-y-3 pb-2">
        {tela.opcoes.map((o) => (
          <Defeito key={o} texto={o} aoTocar={() => tocar({ tipo: "escolher", valor: o })} />
        ))}
      </div>
    </Moldura>
  );
}

/** Quem não escreve nunca fica preso aqui: o botão de baixo manda só a foto. */
function Escrever({ mudo, soFoto, aoVoltar, aoTerminar }) {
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
      <Titulo>Escreva o que tem</Titulo>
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
