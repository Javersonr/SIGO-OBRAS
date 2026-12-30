import React from "react";
import { Duvida, Lado } from "./caminhao";
import { BRANCO, Cabeca, CLARO, ESCURO, Escada, Faixa, MEDIO, OLHE } from "./formas";

const TIRAS =
  "M100 48L96 110M140 48L144 110M98 78H142M84 110H156M86 112L80 130L115 150M154 112L160 130L125 150";

/** Cinto paraquedista no corpo. */
const Cinto = () => (
  <>
    <Faixa d="M80 58L66 106M160 58L174 106" l={15} cor={CLARO} />
    <path d="M84 46H156V112L166 184H130L120 146L110 184H74L84 112Z" />
    <Cabeca x={120} y={26} r={16} />
    <Faixa d={TIRAS} />
    <circle cx="120" cy="78" r="9" fill={BRANCO} />
  </>
);

const CABECA = "M-38 -20H18Q42 -20 50 6Q32 -4 22 10H-38Z";
const CABO = "M-14 10H8V98Q8 108 -3 108T-14 98Z";

/** Martelo em pé; x, y é onde o cabo entra na cabeça. */
const Martelo = ({ x, y, cor, cabo = BRANCO, tracejado }) => (
  <g transform={`translate(${x} ${y})`} strokeDasharray={tracejado}>
    <path d={CABO} fill={cabo} />
    <path d={CABECA} fill={cor} />
  </g>
);

/** Etiqueta pendurada: em amarelo, onde está escrito até quando vale. */
const Etiqueta = () => (
  <>
    <path d="M58 34Q28 8 14 40T44 74" fill="none" />
    <path d="M52 34H214Q224 34 224 44V146Q224 156 214 156H52L22 122V68Z" fill={BRANCO} />
    <circle cx="52" cy="95" r="9" fill={MEDIO} />
    <path d="M84 62H196M84 86H172" stroke={ESCURO} strokeWidth="9" />
    <path d="M78 106H204V138H78Z" fill={OLHE} />
    <path d="M94 122H114M130 122H150M166 122H188" strokeWidth="8" />
  </>
);

/** Chave de boca em pé; x, y é o meio da boca. */
const Chave = ({ x, y, gira, cor }) => (
  <path
    transform={`translate(${x} ${y}) rotate(${gira}) translate(0 -52)`}
    d="M-10 -14V8H10V-14A27 27 0 0 1 12 33V104Q12 116 0 116T-12 104V33A27 27 0 0 1 -10 -14Z"
    fill={cor}
  />
);

/** Os desenhos das ferramentas: a escada do caminhão, os botões do início, os laudos e o que aconteceu com a ruim. */
export const ferramentas = {
  escada_caminhao: () => (
    <>
      <g transform="translate(24 35) scale(.8)" strokeWidth="5.6">
        <Lado braco={null} />
      </g>
      <path d="M150 105L158 84H184L192 105Z" fill={ESCURO} />
      <Escada x1={180} y1={88} x2={52} y2={20} larg={24} degraus={6} />
    </>
  ),
  "inicio:ferramentas": () => (
    <>
      <Martelo x={43} y={54} cor={ESCURO} />
      <path d="M126 38H146L168 154H104Z" fill={OLHE} />
      <path d="M116.4 88H155.4L162 122H110Z" fill={BRANCO} />
      <path d="M92 154H180V168H92Z" fill={OLHE} />
      <Escada x1={211} y1={164} x2={211} y2={14} larg={33} degraus={6} />
    </>
  ),
  "inicio:minhas": () => <Cinto />,
  "inicio:laudos": () => (
    <>
      <Martelo x={48} y={54} cor={ESCURO} />
      <g transform="translate(74 34) scale(.72)" strokeWidth="6.2">
        <Etiqueta />
      </g>
    </>
  ),
  "laudo:etiqueta": () => <Etiqueta />,
  "laudo:certificado": () => (
    <>
      <path d="M48 6H192V174H48Z" fill={BRANCO} />
      <path d="M66 26H174M66 48H150M66 70H174" stroke={ESCURO} strokeWidth="8" />
      <path d="M62 88H178V120H62Z" fill={OLHE} />
      <path d="M78 104H98M112 104H132M146 104H164" strokeWidth="8" />
      <circle cx="152" cy="146" r="16" fill={MEDIO} />
      <path d="M66 146H116" stroke={ESCURO} strokeWidth="8" />
    </>
  ),
  "ferramenta:falta": () => (
    <>
      <path d="M8 12H232V168H8Z" fill={CLARO} />
      <path d="M8 34H232" stroke={ESCURO} />
      <Martelo x={66} y={54} cor={ESCURO} />
      <Martelo x={168} y={54} cor={OLHE} cabo={OLHE} tracejado="9 10" />
    </>
  ),
  "ferramenta:quebrou": () => (
    <>
      <g transform="translate(112 44) rotate(-24)">
        <path d="M-14 10H8V44L-1 32L-6 50L-14 38Z" fill={BRANCO} />
        <path d={CABECA} fill={OLHE} />
      </g>
      <g transform="translate(150 96) rotate(18)">
        <path d="M-14 4L-6 16L-1 -2L8 10V62Q8 72 -3 72T-14 62Z" fill={BRANCO} />
      </g>
      <path d="M92 104L74 114M100 122L88 138M176 78L196 72" fill="none" />
    </>
  ),
  "ferramenta:manutencao": () => (
    <>
      <g transform="translate(120 94) rotate(-42) translate(0 -46)">
        <Martelo x={0} y={0} cor={ESCURO} />
      </g>
      <Chave x={120} y={94} gira={42} cor={OLHE} />
    </>
  ),
  "ferramenta:outra": () => (
    <>
      <Martelo x={66} y={42} cor={ESCURO} />
      <Duvida />
    </>
  ),
  "ferramenta:venceu": () => (
    <>
      <path d="M36 28H204V168H36Z" fill={BRANCO} />
      <path d="M36 28H204V62H36Z" fill={ESCURO} />
      <path d="M78 14V42M162 14V42" strokeWidth="10" />
      <path
        d="M60 84H78M96 84H114M132 84H150M60 110H78M96 110H114"
        stroke={MEDIO}
        strokeWidth="13"
      />
      <path d="M124 98H186V152H124Z" fill={OLHE} />
      <path d="M140 110L170 140M170 110L140 140" strokeWidth="9" />
    </>
  ),
};
