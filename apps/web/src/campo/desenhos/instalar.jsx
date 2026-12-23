import React from "react";
import { BRANCO, ESCURO, Mao, MEDIO, OLHE } from "./formas";

/** Texto da tela do celular: só riscos. */
const Riscos = ({ d }) => <path d={d} stroke={ESCURO} strokeWidth="7" />;

/** O ícone da página: um caminhão num quadro. */
const IconeDaPagina = ({ cor }) => (
  <>
    <path
      d="M82 64Q82 56 90 56H150Q158 56 158 64V118Q158 126 150 126H90Q82 126 82 118Z"
      fill={cor}
    />
    <path d="M94 108V88L100 74H116V84H146V108Z" fill={BRANCO} />
    <path d="M106 109h.1M134 109h.1" strokeWidth="14" />
  </>
);

export const instalar = {
  "instalar:android": () => (
    <>
      <path d="M34 190V24Q34 8 50 8H190Q206 8 206 24V190Z" fill={BRANCO} />
      <g transform="translate(24 -24) scale(.8)" strokeWidth="5.6">
        <IconeDaPagina cor={MEDIO} />
      </g>
      <path d="M48 96H192V154H48Z" fill={OLHE} />
      <path d="M84 104V132M71 120L84 133L97 120M66 144H102" fill="none" strokeWidth="6" />
      <path d="M118 125H176" strokeWidth="9" />
      <Mao x={150} y={138} />
    </>
  ),
  "instalar:iphone1": () => (
    <>
      <path d="M40 -10V134Q40 150 56 150H184Q200 150 200 134V-10Z" fill={BRANCO} />
      <Riscos d="M58 14H182M58 36H160" />
      <path d="M40 56H200" />
      <path d="M66 92L56 102L66 112M174 92L184 102L174 112" fill="none" stroke={ESCURO} />
      <circle cx="120" cy="102" r="36" fill={OLHE} />
      <path
        d="M109 94H102V120H138V94H131M120 110V76M108 87L120 75L132 87"
        fill="none"
        strokeWidth="6"
      />
      <Mao x={150} y={122} />
    </>
  ),
  "instalar:iphone2": () => (
    <>
      <path d="M20 10H220V170H20Z" fill={BRANCO} />
      <Riscos d="M40 36H140M40 146H150" />
      <path d="M182 26H202V46H182ZM182 136H202V156H182Z" stroke={ESCURO} fill="none" />
      <path d="M8 60H232V122H8Z" fill={OLHE} />
      <path d="M28 91H140" strokeWidth="9" />
      <path d="M170 70H212V112H170ZM191 80V102M180 91H202" fill={BRANCO} />
      <Mao x={150} y={104} />
    </>
  ),
  "instalar:pronto": () => (
    <>
      <path
        d="M62 20Q62 6 76 6H164Q178 6 178 20V160Q178 174 164 174H76Q62 174 62 160Z"
        fill={BRANCO}
      />
      <path
        d="M78 22H98V42H78ZM110 22H130V42H110ZM142 22H162V42H142ZM78 138H98V158H78ZM110 138H130V158H110ZM142 138H162V158H142Z"
        fill={MEDIO}
        stroke={ESCURO}
      />
      <IconeDaPagina cor={OLHE} />
      <Mao x={156} y={114} />
    </>
  ),
};
