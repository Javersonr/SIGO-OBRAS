// As duas listas do guia do mês, uma linha por toque: quem é o técnico e os lugares do caminhão.
import React, { useEffect, useRef } from "react";
import { Linha, Moldura, Titulo } from "../pecas/base.jsx";
import { Cartao } from "../pecas/cartao.jsx";

export default function Lugares({ tela, tocar }) {
  const agora = useRef(null);
  useEffect(() => {
    agora.current?.scrollIntoView({ block: "center" }); // o que vem agora pode estar mais para baixo
  }, []);
  return (
    <Moldura aoVoltar={() => tocar({ tipo: "voltar" })}>
      <Titulo>{tela.titulo}</Titulo>
      <div className="mt-3 space-y-3 pb-4">
        {tela.opcoes.map(({ valor, icone, ...o }) => {
          const escolher = () => tocar({ tipo: "escolher", valor });
          return (
            <div key={String(valor)} ref={o.forte ? agora : null}>
              {o.desenho ? (
                <Cartao {...o} baixo aoTocar={escolher} />
              ) : (
                <Linha titulo={o.rotulo} icone={icone} aoTocar={escolher} />
              )}
            </div>
          );
        })}
      </div>
    </Moldura>
  );
}
