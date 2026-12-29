// As peças que toda tela usa: a moldura e o botão grande.
import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import Icone from "./Icone.jsx";

export const Pagina = createContext(null);
/** { loja, estado, agora, porVoltar } */
export const usePagina = () => useContext(Pagina);

const CORES = {
  ruim: "bg-ruim text-white active:bg-red-900",
  bom: "bg-bom text-white active:bg-emerald-900",
  escuro: "bg-tinta text-white active:bg-slate-700",
  claro: "border-4 border-tinta bg-white text-tinta active:bg-slate-200",
  branco: "bg-white text-tinta active:bg-slate-200",
  vazado: "border-4 border-current bg-transparent active:bg-white/20",
};

/** Logo depois de a tela trocar, o dedo ainda está batendo: o segundo toque não vale para a pergunta nova. */
const TRAVA_MS = 350;

export function useToque(aoTocar) {
  const desde = useRef(0);
  useEffect(() => {
    desde.current = performance.now();
  }, []);
  return () => {
    if (performance.now() - desde.current > TRAVA_MS) aoTocar();
  };
}

const FORMATO = {
  quadrado: "min-h-[112px] flex-col gap-1 text-[24px]",
  deitado: "min-h-[72px] gap-4 text-[22px]",
  nome: "min-h-[88px] flex-col text-[20px]",
};
const ICONE = { quadrado: "h-12 w-12", deitado: "h-9 w-9 shrink-0", nome: "h-9 w-9 shrink-0" };

export const aparenciaDoBotao = (cor, formato = "quadrado") =>
  `flex w-full items-center justify-center rounded-2xl px-3 py-2 text-center font-extrabold leading-tight ${FORMATO[formato]} ${CORES[cor]}`;

export function Botao({
  rotulo,
  icone,
  cor = "escuro",
  aoTocar,
  href,
  deitado = false,
  formato = deitado ? "deitado" : "quadrado",
  marcado = false,
}) {
  const tocar = useToque(aoTocar ?? (() => {}));
  // "CONSERTOU" não cabe em meia tela de celular pequeno
  const aperta = formato === "quadrado" && /\S{9}/.test(rotulo) ? "max-[359px]:text-[20px]" : "";
  const classes = `${aparenciaDoBotao(cor, formato)} ${aperta} ${marcado ? "ring-4 ring-amber-400 ring-offset-4" : ""}`;
  const dentro = (
    <>
      {icone && <Icone nome={icone} className={ICONE[formato]} />}
      <span>{rotulo}</span>
    </>
  );
  if (href)
    return (
      <a href={href} className={classes}>
        {dentro}
      </a>
    );
  return (
    <button type="button" className={classes} onClick={tocar}>
      {dentro}
    </button>
  );
}

/** O caminho menos usado: pequeno, mas ainda fácil de acertar com o dedo. */
export function BotaoPequeno({ rotulo, icone, desligado = false, aoTocar }) {
  const tocar = useToque(aoTocar);
  return (
    <button
      type="button"
      disabled={desligado}
      onClick={tocar}
      className="mx-auto flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-4 text-[18px] font-semibold underline underline-offset-4 disabled:opacity-40"
    >
      {icone && <Icone nome={icone} className="h-6 w-6" />}
      {rotulo}
    </button>
  );
}

/** Uma linha de lista: um nome ou um caminhão para tocar. */
export function Linha({ titulo, sub, icone, verde = false, aoTocar }) {
  return (
    <button
      type="button"
      onClick={useToque(aoTocar)}
      className={`flex min-h-[76px] w-full items-center gap-4 rounded-2xl border-4 px-4 py-2 text-left ${verde ? "border-bom bg-bom text-white active:bg-emerald-900" : "border-slate-300 bg-white active:bg-slate-200"}`}
    >
      <Icone nome={icone} className="h-10 w-10 shrink-0" />
      <span className="min-w-0">
        <span className="block text-[23px] font-extrabold leading-tight">{titulo}</span>
        {sub && (
          <span className={`block text-[18px] font-semibold ${verde ? "" : "text-slate-600"}`}>
            {sub}
          </span>
        )}
      </span>
    </button>
  );
}

export const Dupla = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

const REDONDO = "flex h-14 w-14 shrink-0 items-center justify-center rounded-full";

/** O botão de voltar da tela e o do aparelho fazem a mesma coisa. */
export function useVoltar(aoVoltar) {
  const { porVoltar } = usePagina();
  useEffect(() => {
    porVoltar(aoVoltar);
    return () => porVoltar(null);
  });
}

/** `de`: o caminhão de que a tela está falando. */
function Progresso({ n, total, de, claro }) {
  return (
    <div className="min-w-0 flex-1 text-center">
      <p className={`text-[18px] font-bold leading-tight ${claro ? "" : "text-slate-700"}`}>
        {n} de {total}
      </p>
      <div
        className={`mt-1 h-3 overflow-hidden rounded-full ${claro ? "bg-white/30" : "bg-slate-200"}`}
      >
        <div className="h-full rounded-full bg-bom" style={{ width: `${(n / total) * 100}%` }} />
      </div>
      {de && <p className="truncate text-[15px] font-semibold leading-tight">{de}</p>}
    </div>
  );
}

export function Topo({ aoVoltar, progresso, claro = false, children }) {
  useVoltar(aoVoltar);
  return (
    <header className="flex shrink-0 items-center gap-3 px-3 pt-3">
      {aoVoltar ? (
        <button
          type="button"
          aria-label="Voltar"
          onClick={aoVoltar}
          className={`${REDONDO} ${claro ? "bg-white/20 text-current" : "bg-slate-200 text-tinta"}`}
        >
          <Icone nome="voltar" className="h-8 w-8" />
        </button>
      ) : (
        <span className="w-14 shrink-0" />
      )}
      {progresso ? (
        <Progresso {...progresso} claro={claro} />
      ) : (
        <div className="min-w-0 flex-1">{children}</div>
      )}
      <span className="w-14 shrink-0" />
    </header>
  );
}

/** A tela de uma pergunta: em cima voltar e o andamento; o meio ocupa o que sobra; embaixo, os botões. */
export function Moldura({ aoVoltar, progresso, topo, children, rodape }) {
  return (
    <main className="h-tela mx-auto flex max-w-[560px] flex-col bg-fundo text-tinta">
      <Topo aoVoltar={aoVoltar} progresso={progresso}>
        {topo}
      </Topo>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-2">{children}</div>
      {rodape && <footer className="rodape shrink-0 space-y-3 px-3 pt-2">{rodape}</footer>}
    </main>
  );
}

export const Titulo = ({ children }) => (
  <h1 className="text-balance text-center text-[30px] font-extrabold leading-tight">{children}</h1>
);

export const Dica = ({ children, alerta = false }) =>
  children ? (
    <p
      className={`mt-1 text-balance text-center text-[20px] font-medium leading-snug ${alerta ? "text-ruim" : "text-slate-600"}`}
    >
      {children}
    </p>
  ) : null;

/** De que coisa a pergunta fala, quando o título é a pergunta. */
export const Destaque = ({ children }) =>
  children ? (
    <p className="mt-2 text-balance rounded-xl bg-slate-200 px-3 py-2 text-center text-[24px] font-bold leading-tight">
      {children}
    </p>
  ) : null;

export const Faixa = ({ children }) =>
  children ? (
    <p className="mb-2 rounded-xl border-2 border-amber-500 bg-amber-100 px-3 py-2 text-center text-[19px] font-bold leading-snug text-amber-950">
      {children}
    </p>
  ) : null;

/** Uma foto guardada no celular, pronta para o <img>. `onde`: lerBytes (tirada aqui) ou lerReferencia (a cadastrada). */
export function useFoto(id, onde = "lerBytes") {
  const { loja } = usePagina();
  const [endereco, setEndereco] = useState(null);
  useEffect(() => {
    let url = null;
    let vivo = true;
    if (id)
      loja[onde](id).then((bytes) => {
        if (!bytes || !vivo) return;
        url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
        setEndereco(url);
      });
    return () => {
      vivo = false;
      if (url) URL.revokeObjectURL(url);
      setEndereco(null);
    };
  }, [id, onde, loja]);
  return endereco;
}
