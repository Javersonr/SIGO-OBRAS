import React from "react";
import { cabine } from "./cabine";
import { caminhao } from "./caminhao";
import { ferramentas } from "./ferramentas";
import { CLARO, TRACO } from "./formas";
import { guia } from "./guia";
import { instalar } from "./instalar";
import { munck } from "./munck";
import { perguntas } from "./perguntas";

const DESENHOS = {
  ...caminhao,
  ...cabine,
  ...munck,
  ...ferramentas,
  ...perguntas,
  ...instalar,
  ...guia,
};

/** Todos os nomes que têm desenho. */
export const NOMES = Object.keys(DESENHOS);

/** Um desenho do campo. Nome desconhecido (modelo mais novo que a página) vira "outra_coisa". */
export default function Desenho({ nome, className, titulo }) {
  const desenhar = DESENHOS[NOMES.includes(nome) ? nome : "outra_coisa"];
  return (
    <svg
      viewBox="0 0 240 180"
      className={className}
      role={titulo ? "img" : undefined}
      aria-hidden={titulo ? undefined : true}
      fill={CLARO}
      stroke={TRACO}
      strokeWidth="4.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {titulo && <title>{titulo}</title>}
      {desenhar()}
    </svg>
  );
}
