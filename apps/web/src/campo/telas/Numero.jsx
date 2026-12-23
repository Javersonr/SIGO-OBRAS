// O KM do painel e os litros do comprovante: a IA lê a foto quando há sinal; sem sinal, teclado grande.
import React, { useEffect, useState } from "react";
import { kmTexto, numeroDigitado } from "../nucleo/numeros.js";
import { Botao, BotaoPequeno, Dica, Moldura, useFoto, usePagina } from "../pecas/base.jsx";
import { Teclado } from "../pecas/teclado.jsx";

export function Lendo({ tela, tocar }) {
  const { loja } = usePagina();
  const foto = useFoto(tela.arquivo?.id);
  useEffect(() => {
    let aqui = true;
    loja
      .lerFoto(tela.arquivo, tela.ler)
      .then((numero) => aqui && tocar({ tipo: "numero_lido", numero }));
    return () => {
      aqui = false;
    };
  }, []); // uma leitura por foto
  return (
    <Moldura aoVoltar={() => tocar({ tipo: "voltar" })} progresso={tela.progresso}>
      {foto && <img src={foto} alt="" className="min-h-0 flex-1 rounded-2xl object-contain" />}
      <div className="flex items-center justify-center gap-4 py-6">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-slate-300 border-t-tinta" />
        <h1 className="text-[28px] font-extrabold">{tela.titulo}</h1>
      </div>
    </Moldura>
  );
}

export function Numeros({ tela, tocar }) {
  const foto = useFoto(tela.arquivo?.id);
  const [texto, setTexto] = useState("");
  const numero = numeroDigitado(texto, tela.casas);

  function bater(tecla) {
    if (tecla === "certo") return numero && tocar({ tipo: "numero_digitado", numero });
    return setTexto((t) =>
      tecla === "apagar" ? t.slice(0, -1) : (t + tecla).slice(0, tela.casas)
    );
  }

  return (
    <Moldura
      aoVoltar={() => tocar({ tipo: "voltar" })}
      progresso={tela.progresso}
      rodape={
        <>
          <Teclado pronto={Boolean(numero)} bater={bater} />
          <BotaoPequeno
            rotulo="Não consigo ver o número"
            aoTocar={() => tocar({ tipo: "numero_nao_da", motivo: "Não conseguiu ver o número" })}
          />
        </>
      }
    >
      {foto && <img src={foto} alt="" className="min-h-0 flex-1 rounded-2xl object-contain" />}
      <h1 className="mt-1 text-center text-[24px] font-extrabold leading-tight">{tela.titulo}</h1>
      <p className="mt-1 flex h-[64px] shrink-0 items-center justify-center rounded-2xl border-4 border-tinta bg-white text-[46px] font-black tabular-nums">
        {numero ? kmTexto(numero) : ""}
      </p>
      <Dica>{tela.dica}</Dica>
      {tela.ultima && (
        <p className="mt-1 text-center text-[18px] font-medium text-slate-600">
          Último: <b className="tabular-nums">{tela.ultima}</b>
        </p>
      )}
    </Moldura>
  );
}

/** O fim do checklist: as fotos em miniatura. Tocou, tira de novo. */
export function Quadro({ tela, tocar, terminar }) {
  return (
    <Moldura
      aoVoltar={() => tocar({ tipo: "voltar" })}
      rodape={<Botao rotulo="TERMINAR" icone="certo" cor="bom" deitado aoTocar={terminar} />}
    >
      <h1 className="text-balance text-center text-[28px] font-extrabold leading-tight">
        {tela.titulo}
      </h1>
      <p className="text-center text-[18px] font-medium text-slate-600">{tela.dica}</p>
      <div className="mt-3 grid grid-cols-3 gap-2 pb-2">
        {tela.fotos.map((f) => (
          <Quadrinho key={f.chave} foto={f} tocar={tocar} />
        ))}
      </div>
    </Moldura>
  );
}

function Quadrinho({ foto, tocar }) {
  const imagem = useFoto(foto.sha256 ? foto.id : null);
  return (
    <button
      type="button"
      onClick={() => tocar({ tipo: "repetir_foto", chave: foto.chave })}
      className="flex flex-col overflow-hidden rounded-xl border-2 border-slate-300 bg-white text-left active:bg-slate-200"
    >
      <span className="flex aspect-square w-full items-center justify-center bg-slate-200 text-slate-600">
        {imagem ? (
          <img src={imagem} alt="" className="h-full w-full object-cover" />
        ) : (
          !foto.sha256 && (
            <span className="px-1 text-center text-[15px] font-semibold">{foto.motivo}</span>
          )
        )}
      </span>
      <span className="px-1.5 py-1 text-[14px] font-bold leading-tight">{foto.nome}</span>
    </button>
  );
}
