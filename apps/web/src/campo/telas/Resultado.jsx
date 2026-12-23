// Tela inteira de uma cor: PODE SAIR, NÃO SAIA, NÃO USE. E a conversa por telefone com o gestor.
import React, { useEffect, useState } from "react";
import { vistoDe } from "../dados/loja.js";
import { faltaEnviar } from "../nucleo/fila.js";
import { telaDaResposta } from "../nucleo/telas.js";
import { defeitoCurto, primeiroNome } from "../nucleo/textos.js";
import Desenho from "../desenhos/Desenho.jsx";
import { Botao, BotaoPequeno, Dupla, Topo, usePagina } from "../pecas/base.jsx";
import Icone from "../pecas/Icone.jsx";
import { Pergunta } from "./Pergunta.jsx";

const TOM = {
  vermelho: "bg-ruim text-white",
  verde: "bg-bom text-white",
  amarelo: "bg-amber-400 text-tinta",
  escuro: "bg-tinta text-white",
};
const PAPEIS = ["gestor", "substituto"];
const GUARDADO = "Guardado no celular. Vai sozinho quando tiver internet.";

/** Quem pode liberar, com telefone: o gestor primeiro. */
const chefes = (base) =>
  PAPEIS.filter((p) => base?.[p]?.id).map((papel) => ({ papel, ...base[papel] }));

/** O que a pessoa pode ter certeza sobre o aviso: só o que o servidor confirmou, e só se foi para quem decide. */
function situacaoDoAviso(estado, problemas = []) {
  const guardado = problemas.some((id) => estado.fila.some((f) => f.id === id));
  if (guardado) return GUARDADO;
  const avisado = problemas.some((id) =>
    estado.base?.avisados?.[id]?.para?.some((papel) => PAPEIS.includes(papel))
  );
  return avisado ? "O gestor já foi avisado." : null;
}

/** Dois nomes ficam lado a lado: a frase do defeito tem de caber na tela sem rolar. */
function Ligar({ base }) {
  const lista = chefes(base).filter((c) => c.telefone);
  const lado = lista.length > 1;
  const botoes = lista.map((c, i) => {
    const nome = primeiroNome(c.nome).toUpperCase();
    return (
      <Botao
        key={c.papel}
        formato={lado ? "nome" : "deitado"}
        icone="telefone"
        cor={i ? "vazado" : "branco"}
        rotulo={`LIGAR: ${nome}`}
        href={`tel:${c.telefone}`}
      />
    );
  });
  return lado ? <Dupla>{botoes}</Dupla> : botoes;
}

/** `guardado`: ainda falta enviar. Só aparece onde não há botão de ligar: lá vale a situação do aviso. */
export function Resultado({ tela, aoVoltar, botoes, guardado = false }) {
  const { estado } = usePagina();
  const espera = guardado && !tela.ligar;
  useEffect(() => {
    if (tela.tom === "vermelho") navigator.vibrate?.([200, 100, 200]);
  }, [tela.id, tela.tom]);
  const aviso = tela.ligar ? situacaoDoAviso(estado, tela.problemas) : espera && GUARDADO;
  return (
    <main className={`h-tela flex flex-col ${TOM[tela.tom]}`}>
      <div className="mx-auto flex min-h-0 w-full max-w-[560px] flex-1 flex-col">
        <Topo aoVoltar={aoVoltar} claro />
        <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-5 text-center">
          <div className="my-auto w-full py-2">
            {tela.desenho ? (
              <Desenho nome={tela.desenho} className="mx-auto w-[60%] rounded-2xl bg-white" />
            ) : (
              <Icone
                nome={tela.icone}
                className={`mx-auto ${tela.ligar ? "h-20 w-20" : "h-32 w-32"}`}
              />
            )}
            <h1
              className={`mt-2 text-balance font-black leading-none ${tela.titulo.length > 18 ? "text-[34px]" : "text-[42px]"}`}
            >
              {tela.titulo}
            </h1>
            {tela.linhas.map((l) => (
              <p key={l} className="mt-3 text-balance text-[25px] font-bold leading-tight">
                {l}
              </p>
            ))}
            {tela.avisos?.map((a) => (
              <p
                key={a}
                className="mt-4 rounded-2xl bg-ruim px-3 py-3 text-[26px] font-black leading-tight text-white ring-4 ring-white"
              >
                {a}
              </p>
            ))}
            {aviso && <p className="mt-4 text-[19px] font-semibold leading-snug">{aviso}</p>}
          </div>
        </div>
        <footer className="rodape shrink-0 space-y-3 px-3 pt-2">
          {tela.ligar && <Ligar base={estado.base} />}
          {botoes}
        </footer>
      </div>
    </main>
  );
}

/** Dentro do checklist e da vistoria: os botões vêm da própria tela. */
export const ResultadoDoTrabalho = ({ tela, tocar }) => (
  <Resultado
    tela={tela}
    aoVoltar={tela.voltar ? () => tocar({ tipo: "voltar" }) : null}
    botoes={tela.botoes.map((b) => (
      <Botao
        key={b.rotulo}
        deitado
        rotulo={b.rotulo}
        icone={b.icone}
        cor={tela.tom === "amarelo" ? "escuro" : tela.ligar ? "vazado" : "branco"}
        aoTocar={() => tocar(b.acao)}
      />
    ))}
  />
);

/** A resposta do fim. Parado e com sinal, pergunta de novo a cada 30 segundos: liberou no SIGO, fica verde sozinha. */
export function Resposta({ rota }) {
  const { loja, estado, agora } = usePagina();
  const [liberando, setLiberando] = useState(false);
  const visto = vistoDe(estado, rota.caminhao_id, agora);
  const tela = visto && telaDaResposta(visto, rota.parte);
  const parado = tela?.tom === "vermelho";
  const inicio = () => loja.irPara({ nome: "inicio" });
  // já falhou uma vez: tentar de novo por trás não faz a frase sumir e voltar
  const guardado =
    faltaEnviar(estado.fila, estado.arquivos) > 0 && (!estado.enviando || estado.falhas > 0);

  useEffect(() => {
    if (!parado) return undefined;
    const relogio = setInterval(() => loja.conferirCaminhao(rota.caminhao_id), 30_000);
    return () => clearInterval(relogio);
  }, [parado, rota.caminhao_id, loja]);
  useEffect(() => {
    if (!visto) inicio();
  }, [visto]);

  if (!visto) return null;
  if (liberando && parado)
    return (
      <Liberar
        rota={rota}
        problemas={visto.problemas.filter((p) => tela.problemas.includes(p.id))}
        aoSair={() => setLiberando(false)}
      />
    );
  return (
    <Resultado
      key={tela.id}
      tela={tela}
      guardado={guardado}
      aoVoltar={inicio}
      botoes={
        parado ? (
          <>
            {chefes(estado.base).length > 0 && (
              <Botao
                deitado
                icone="certo"
                cor="vazado"
                rotulo="ELE LIBEROU"
                aoTocar={() => setLiberando(true)}
              />
            )}
            {/* sem uma saída com nome, "ele liberou" vira o jeito de sair daqui */}
            <BotaoPequeno rotulo="Voltar ao início" aoTocar={inicio} />
          </>
        ) : (
          <Botao deitado icone="certo" cor="branco" rotulo="PRONTO" aoTocar={inicio} />
        )
      }
    />
  );
}

/** "Ele liberou": quem, e o que ele disse de cada defeito. Mandar sair com o defeito não é opção. */
function Liberar({ rota, problemas, aoSair }) {
  const { loja, estado } = usePagina();
  const quem = chefes(estado.base);
  const [papel, setPapel] = useState(quem.length === 1 ? quem[0].papel : null);
  const [respostas, setRespostas] = useState([]);
  const [lista] = useState(problemas); // a resposta do servidor pode encurtar a lista no meio da conversa
  const p = lista[respostas.length];
  const nome = primeiroNome(quem.find((c) => c.papel === papel)?.nome);

  async function responder(disse) {
    const todas = [...respostas, { problema_id: p.id, disse }];
    if (todas.length < lista.length) return setRespostas(todas);
    const ditas = todas.filter((r) => r.disse);
    if (!ditas.length) return aoSair();
    await loja.liberar({
      papel,
      respostas: ditas,
      parte: rota.parte,
      caminhao_id: rota.caminhao_id,
    });
    return aoSair();
  }

  if (!papel)
    return (
      <Pergunta
        key="quem"
        tela={{
          id: "liberar/quem",
          titulo: "Quem liberou?",
          desenho: "ligou",
          voltar: true,
          botoes: quem.map((c) => ({
            acao: { tipo: c.papel },
            rotulo: primeiroNome(c.nome).toUpperCase(),
            icone: "pessoa",
            cor: "claro",
          })),
        }}
        tocar={(acao) => (acao.tipo === "voltar" ? aoSair() : setPapel(acao.tipo))}
      />
    );
  return (
    <Pergunta
      key={p.id}
      tela={{
        id: `liberar/${p.id}`,
        titulo: `O que ${nome} disse?`,
        desenho: "ligou",
        destaque: defeitoCurto(p),
        voltar: true,
        botoes: [
          {
            acao: { tipo: "nao_defeito" },
            rotulo: "NÃO É DEFEITO",
            icone: "polegar_cima",
            cor: "claro",
          },
          { acao: { tipo: "consertado" }, rotulo: "JÁ CONSERTOU", icone: "certo", cor: "escuro" },
        ],
      }}
      tocar={(acao) => (acao.tipo === "voltar" ? aoSair() : responder(acao.tipo))}
      extra={<BotaoPequeno rotulo="Ele não liberou este" aoTocar={() => responder(null)} />}
    />
  );
}
