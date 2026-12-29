// O cartão de tocar, com o desenho, o nome e como está: as tarefas do início e os lugares do guia do mês.
import React from "react";
import Desenho from "../desenhos/Desenho.jsx";
import { useToque } from "./base.jsx";
import Icone from "./Icone.jsx";

/**
 * `forte`: é o que vem agora. `baixo`: na lista comprida, para caber mais na tela.
 * Não encolhe (shrink-0): quando a lista não cabe ela rola, e o cartão encolhido deixava o texto de quatro linhas vazar.
 */
export function Cartao({ desenho, rotulo, detalhe, falta, feito, forte, baixo = false, aoTocar }) {
  const tocar = useToque(aoTocar);
  return (
    <button
      type="button"
      onClick={tocar}
      className={`flex w-full shrink-0 items-center gap-3 rounded-2xl border-4 p-2 text-left ${baixo ? "min-h-[84px]" : "min-h-[104px]"} ${forte ? "border-tinta bg-tinta text-white active:bg-slate-700" : "border-slate-300 bg-white active:bg-slate-200"}`}
    >
      <span className={`relative w-[84px] shrink-0 ${baixo ? "" : "min-[360px]:w-[112px]"}`}>
        <Desenho nome={desenho} className="w-full rounded-xl bg-white" />
        {feito && (
          <span className="absolute -bottom-1 -right-1 rounded-full border-4 border-white bg-bom p-1 text-white">
            <Icone nome="certo" className={baixo ? "h-6 w-6" : "h-8 w-8"} />
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-balance text-[20px] font-extrabold leading-tight min-[360px]:text-[22px]">
          {rotulo}
        </span>
        {detalhe && (
          <span
            className={`block text-[18px] font-semibold ${forte ? "text-amber-300" : "text-bom"}`}
          >
            {detalhe}
          </span>
        )}
        {falta && (
          <span
            className={`block text-[18px] font-semibold ${forte ? "text-amber-300" : "text-slate-600"}`}
          >
            {falta}
          </span>
        )}
      </span>
    </button>
  );
}
