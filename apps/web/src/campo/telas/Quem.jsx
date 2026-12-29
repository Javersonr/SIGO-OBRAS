// A entrada de todo dia: o nome, o CPF e a placa do caminhão. Uma pergunta por tela.
import React, { useEffect, useState } from "react";
import { caminhoesDaPessoa, temEstoque } from "../nucleo/inicio.js";
import { ESTOQUE } from "../nucleo/laudos.js";
import {
  caminhoesDaPlaca,
  cpfCerto,
  cpfTexto,
  equipeInteira,
  sugestoes,
  teclasDaPlaca,
} from "../nucleo/pessoa.js";
import { pessoaDe } from "../dados/loja.js";
import { NAO, SIM } from "../nucleo/telas-base.js";
import { RECUSA } from "../nucleo/textos.js";
import { Botao, Dica, Linha, Moldura, Titulo, usePagina } from "../pecas/base.jsx";
import Icone from "../pecas/Icone.jsx";
import { Teclado, TECLAS } from "../pecas/teclado.jsx";
import { Espera, Pergunta } from "./Pergunta.jsx";

/** Enquanto a pessoa digita, a página não se atualiza sozinha: ela perderia o que já escreveu. */
function useDigitando() {
  const { loja } = usePagina();
  useEffect(() => {
    loja.digitar(true);
    return () => loja.digitar(false);
  }, [loja]);
}

/** O que já foi digitado no teclado da página. */
const Digitado = ({ erro, tamanho, children }) => (
  <p
    className={`mt-2 flex h-[60px] shrink-0 items-center justify-center rounded-2xl border-4 bg-white font-black tabular-nums ${tamanho} ${erro ? "border-ruim text-ruim" : "border-tinta"}`}
  >
    {children}
  </p>
);

/** Quem está com o celular. `aoVoltar` só existe quando já tinha alguém. */
export function Identificar({ aoVoltar }) {
  const { loja, estado } = usePagina();
  const [passo, setPasso] = useState("nome");
  const [nome, setNome] = useState("");
  const [cpf, setCpf] = useState("");
  const [deOutro, setDeOutro] = useState(null); // o CPF que a pessoa disse que não é dela
  const [resposta, setResposta] = useState(null); // a dúvida ou a recusa, com o pedido que a causou
  useDigitando();

  async function identificar(pedido) {
    const r = await loja.identificar(pedido);
    if (r?.ok === false) setResposta({ ...r, pedido });
  }
  const irPara = (novo) => {
    setResposta(null);
    setPasso(novo);
  };

  if (estado.entrando) return <Espera titulo="Preparando o celular..." desenho="inicio:caminhao" />;

  if (resposta?.motivo === "nome") {
    const { pedido } = resposta;
    const [pessoa, ...outras] = resposta.pessoas ?? [];
    const quem = pessoa?.nome ?? resposta.nome;
    const responder = (sim) => {
      if (pessoa && !sim && outras.length) return setResposta({ ...resposta, pessoas: outras });
      if (pessoa) return identificar({ ...pedido, sou: sim ? pessoa : null });
      if (sim) return identificar({ ...pedido, sou_eu: true });
      setDeOutro(cpf);
      return irPara("cpf");
    };
    return (
      <Pergunta
        key={pessoa?.id ?? "servidor"}
        tela={{
          id: `voce/${pessoa?.id ?? "servidor"}`,
          desenho: "inicio:caminhao",
          titulo: `Você é ${quem}?`,
          botoes: [NAO, SIM],
          voltar: true,
        }}
        tocar={(acao) => (acao.tipo === "voltar" ? irPara("cpf") : responder(acao.tipo === "sim"))}
      />
    );
  }
  if (resposta) {
    const ficar = async () => {
      await loja.deixarLink();
      irPara("nome");
      await identificar(resposta.pedido);
    };
    return (
      <Recusado
        motivo={RECUSA[resposta.motivo] ? resposta.motivo : "sem_sinal"}
        aoRepetir={() => identificar(resposta.pedido)}
        aoDigitar={() => irPara("nome")}
        empresa={resposta.outra && (estado.base?.empresa?.nome ?? "OUTRA EMPRESA")}
        aoFicar={ficar}
      />
    );
  }
  if (passo === "cpf")
    return (
      <Cpf
        cpf={cpf}
        deOutro={cpf === deOutro}
        mudar={setCpf}
        aoVoltar={() => irPara("nome")}
        aoTerminar={() => identificar({ nome: nome.trim(), cpf: cpfCerto(cpf) })}
      />
    );
  return (
    <Nome
      nome={nome}
      mudar={setNome}
      aoVoltar={aoVoltar}
      aoTerminar={(pronto) => {
        setNome(pronto);
        irPara("cpf");
      }}
    />
  );
}

/** O botão fica logo abaixo do campo, e não no pé da tela: no iPhone o teclado cobriria o pé. */
function Nome({ nome, mudar, aoVoltar, aoTerminar }) {
  const { estado } = usePagina();
  const caiu = estado.celular?.caiu === "cancelado";
  const pronto = nome.trim().length > 1; // Zé, Jô
  const seguir = () => pronto && aoTerminar(nome);
  return (
    <Moldura aoVoltar={aoVoltar}>
      {caiu && <Dica alerta>Este celular foi desligado do checklist. Entre de novo.</Dica>}
      <Titulo>Qual é o seu nome?</Titulo>
      <input
        autoFocus
        aria-label="Seu nome"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        maxLength={80}
        value={nome}
        onChange={(e) => mudar(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && seguir()}
        className="mt-2 h-[60px] w-full shrink-0 select-text rounded-2xl border-4 border-slate-400 bg-white px-3 text-[24px] font-bold uppercase"
      />
      <div className={`mt-2 shrink-0 ${pronto ? "" : "invisible"}`}>
        <Botao deitado icone="seta" rotulo="CONTINUAR" aoTocar={seguir} />
      </div>
      <Dica>Do jeito que está no documento</Dica>
      <div className="mt-2 space-y-2 pb-4">
        {sugestoes(nome, equipeInteira(estado.base?.caminhoes ?? [])).map((p) => (
          <Linha key={p.id} icone="pessoa" titulo={p.nome} aoTocar={() => aoTerminar(p.nome)} />
        ))}
      </div>
    </Moldura>
  );
}

function Cpf({ cpf, deOutro, mudar, aoVoltar, aoTerminar }) {
  const inteiro = cpf.length === 11;
  const certo = inteiro && Boolean(cpfCerto(cpf));
  const erro = deOutro
    ? "Esse CPF é de outra pessoa. Confira os números."
    : inteiro && !certo && "Esse CPF está errado. Confira os números.";
  function bater(tecla) {
    if (tecla === "certo") return aoTerminar();
    return mudar((c) => (tecla === "apagar" ? c.slice(0, -1) : (c + tecla).slice(0, 11)));
  }
  return (
    <Moldura aoVoltar={aoVoltar} rodape={<Teclado pronto={certo} bater={bater} />}>
      <Titulo>Qual é o seu CPF?</Titulo>
      <Dica alerta>{erro}</Dica>
      <Digitado erro={erro} tamanho="text-[32px]">
        {cpfTexto(cpf)}
      </Digitado>
    </Moldura>
  );
}

/** `empresa`: a que este celular já usa, quando o link recusado é de outra. */
function Recusado({ motivo, aoRepetir, aoDigitar, empresa, aoFicar }) {
  const [titulo, texto] = RECUSA[motivo];
  const semSinal = motivo === "sem_sinal";
  return (
    <Moldura
      aoVoltar={aoDigitar}
      rodape={
        <div className="space-y-3">
          {empresa && (
            <Botao
              deitado
              cor="claro"
              icone="caminhao"
              rotulo={`FICAR NA ${empresa.toUpperCase()}`}
              aoTocar={aoFicar}
            />
          )}
          <Botao
            deitado
            icone={semSinal ? "certo" : "apagar"}
            rotulo={semSinal ? "TENTAR DE NOVO" : "DIGITAR DE NOVO"}
            aoTocar={semSinal ? aoRepetir : aoDigitar}
          />
        </div>
      }
    >
      <div className="flex flex-1 flex-col items-center justify-center">
        <Icone nome={semSinal ? "nuvem" : "pare"} className="h-28 w-28 text-slate-500" />
        <Titulo>{titulo}</Titulo>
        <Dica>{texto}</Dica>
      </div>
    </Moldura>
  );
}

const SO_NUMEROS = TECLAS.filter((t) => t !== "certo");

export function Placa({ aoVoltar }) {
  const { loja, estado, agora } = usePagina();
  const [digitada, setDigitada] = useState("");
  const [lista, setLista] = useState(false);
  useDigitando();
  const { caminhoes } = estado.base;
  const achados = caminhoesDaPlaca(digitada, caminhoes);
  const errou = digitada.length >= 3 && !achados.length;
  const [titulo, dica] = errou
    ? ["Não achei essa placa", "Confira no caminhão"]
    : achados.length
      ? ["Toque no caminhão", null]
      : ["Qual é a placa do caminhão?", "Toque nas letras da placa"];

  if (lista) return <Caminhoes aoVoltar={() => setLista(false)} />;
  const teclas = teclasDaPlaca(digitada);
  const soNumeros = teclas.length === 10;
  const bater = (tecla) =>
    setDigitada((d) => (tecla === "apagar" ? d.slice(0, -1) : (d + tecla).slice(0, 7)));
  // Em cima do teclado, que não rola: em tela baixa, embaixo do campo, ficava escondido atrás dele.
  const estoque = !digitada && temEstoque(estado.base, pessoaDe(estado, agora)?.id);
  return (
    <Moldura
      aoVoltar={aoVoltar}
      rodape={
        <>
          {estoque && (
            <Linha
              icone="caixa"
              titulo={ESTOQUE.apelido}
              aoTocar={() => loja.escolherCaminhao(ESTOQUE.id)}
            />
          )}
          <Teclado
            teclas={soNumeros ? SO_NUMEROS : [...teclas, "apagar"]}
            colunas={soNumeros ? 3 : 6}
            bater={bater}
          />
        </>
      }
    >
      <Titulo>{titulo}</Titulo>
      {/* Em celular baixo, com o ESTOQUE em cima do teclado, o campo vazio não cabe: ele aparece na primeira letra. */}
      <div className={`shrink-0 ${estoque ? "[@media(max-height:656px)]:hidden" : ""}`}>
        <Dica alerta={errou}>{dica}</Dica>
        <Digitado erro={errou} tamanho="text-[42px] tracking-widest">
          {digitada}
        </Digitado>
      </div>
      <div className="mt-2 space-y-2 pb-2">
        {achados.map((c) => (
          <Linha
            key={c.id}
            verde
            icone="caminhao"
            titulo={c.apelido}
            sub={c.placa}
            aoTocar={() => loja.escolherCaminhao(c.id)}
          />
        ))}
        {errou && (
          <Botao
            deitado
            cor="claro"
            icone="caminhao"
            rotulo="VER OS CAMINHÕES"
            aoTocar={() => setLista(true)}
          />
        )}
      </div>
    </Moldura>
  );
}

/** Quem não acha pela placa toca no nome do caminhão: os da pessoa primeiro. */
function Caminhoes({ aoVoltar }) {
  const { loja, estado, agora } = usePagina();
  const { caminhoes } = estado.base;
  const dela = caminhoesDaPessoa(caminhoes, pessoaDe(estado, agora)?.id);
  return (
    <Moldura aoVoltar={aoVoltar}>
      <Titulo>Qual caminhão?</Titulo>
      <div className="mt-3 space-y-3 pb-4">
        {[...new Set([...dela, ...caminhoes])].map((c) => (
          <Linha
            key={c.id}
            icone="caminhao"
            titulo={c.apelido}
            sub={c.placa}
            aoTocar={() => loja.escolherCaminhao(c.id)}
          />
        ))}
        <Dica>Não está aqui? Fale com o escritório.</Dica>
      </div>
    </Moldura>
  );
}
