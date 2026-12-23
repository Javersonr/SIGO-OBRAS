// O que é para olhar: o desenho do item do caminhão, ou a foto cadastrada da ferramenta, que abre grande com um toque.
import React, { useState } from "react";
import Desenho from "../desenhos/Desenho.jsx";
import { useFoto } from "./base.jsx";
import Icone from "./Icone.jsx";

/** { foto, abrir, fechar }: `fechar` só existe com a foto grande aberta, e é também o que o botão voltar faz. */
export function useReferencia(ferramenta) {
  const id = ferramenta?.foto ? ferramenta.id : null;
  const foto = useFoto(id, "lerReferencia");
  const [grande, setGrande] = useState(null);
  return {
    foto,
    abrir: () => setGrande(id),
    fechar: foto && grande === id ? () => setGrande(null) : null,
  };
}

/** `referencia`: a de useReferencia. Ferramenta sem foto no cadastro não mostra nada no lugar. */
export function Exemplo({ tela, referencia, className }) {
  if (!tela.referencia) return <Desenho nome={tela.desenho} className={className} />;
  if (!referencia.foto) return null;
  return (
    <button
      type="button"
      aria-label="Ver a foto grande"
      onClick={referencia.abrir}
      className={`flex items-center justify-center ${className}`}
    >
      <img src={referencia.foto} alt="" className="max-h-full max-w-full rounded-xl" />
    </button>
  );
}

export const FotoGrande = ({ referencia, nome }) =>
  referencia.fechar && (
    <button
      type="button"
      aria-label="Fechar a foto"
      onClick={referencia.fechar}
      className="fixed inset-0 z-50 flex flex-col items-center gap-3 bg-black p-3 text-white"
    >
      <span className="text-balance pt-2 text-[26px] font-extrabold leading-tight">{nome}</span>
      <img src={referencia.foto} alt="" className="min-h-0 w-full flex-1 object-contain" />
      <span className="flex min-h-[72px] w-full items-center justify-center gap-4 rounded-2xl bg-white text-[22px] font-extrabold text-tinta">
        <Icone nome="x" className="h-9 w-9" />
        FECHAR
      </span>
    </button>
  );
