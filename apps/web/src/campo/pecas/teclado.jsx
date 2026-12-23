// O teclado grande da página: não cobre a tela, não corrige palavra e só tem as teclas que servem.
import React, { useEffect } from "react";
import Icone from "./Icone.jsx";

export const TECLAS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "apagar", "0", "certo"];

const NOME = { apagar: "Apagar", certo: "Pronto" };
const FORMA = {
  apagar: <Icone nome="apagar" className="h-10 w-10" />,
  certo: <Icone nome="certo" className="h-11 w-11" />,
};

/** No computador, o teclado de verdade também serve. */
function useTeclado(teclas, pronto, bater) {
  useEffect(() => {
    const apertou = (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const tecla = { Backspace: "apagar", Enter: "certo" }[e.key] ?? e.key.toUpperCase();
      if (!teclas.includes(tecla)) return;
      e.preventDefault();
      if (tecla !== "certo" || pronto) bater(tecla);
    };
    window.addEventListener("keydown", apertou);
    return () => window.removeEventListener("keydown", apertou);
  });
}

/** `pronto`: a tecla verde já pode ser tocada. `bater(tecla)` recebe o que está escrito nela, "apagar" ou "certo". */
export function Teclado({ teclas = TECLAS, colunas = 3, pronto = false, bater }) {
  useTeclado(teclas, pronto, bater);
  const forma =
    colunas === 6
      ? ["grid-cols-6", "min-h-[52px] text-[26px]"]
      : ["grid-cols-3", "min-h-[60px] text-[32px]"];
  return (
    <div className={`grid gap-2 ${forma[0]}`}>
      {teclas.map((t) => (
        <button
          key={t}
          type="button"
          aria-label={NOME[t] ?? t}
          disabled={t === "certo" && !pronto}
          onClick={() => {
            if (t !== "certo") navigator.vibrate?.(10);
            bater(t);
          }}
          className={`flex items-center justify-center rounded-xl font-black disabled:opacity-30 ${forma[1]} ${t === "certo" ? "bg-bom text-white" : "bg-slate-200 active:bg-slate-400"}`}
        >
          {FORMA[t] ?? t}
        </button>
      ))}
    </div>
  );
}
