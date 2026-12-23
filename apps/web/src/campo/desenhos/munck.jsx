import React from "react";
import { Lado } from "./caminhao";
import { BRANCO, Cabeca, ESCURO, Faixa, Gota, MEDIO, OLHE, Roda, Seta } from "./formas";

/** Cesto com uma pessoa dentro; x, y é o meio da borda de cima. */
const Cesto = ({ x, y }) => (
  <g transform={`translate(${x} ${y})`}>
    <path d="M-17 6V-4Q-17-14-7-14H7Q17-14 17-4V6Z" fill={BRANCO} />
    <Cabeca x={0} y={-26} r={11} />
    <path d="M-25 0H25L20 50H-20Z" fill={OLHE} />
    <path d="M-22 16H22" />
  </g>
);

export const munck = {
  munck_oleo_mangueiras: () => (
    <>
      <path d="M36 22H62V38H36Z" fill={ESCURO} />
      <path d="M10 38H92V160H10Z" />
      <path d="M34 56H62V142H34Z" fill={BRANCO} />
      <path d="M34 92H62V142H34Z" fill={OLHE} />
      <path d="M72 70H80M72 98H80M72 126H80" />
      <path d="M206 -6H222V34H206Z" fill={BRANCO} />
      <path d="M194 26H234V124H194Z" fill={MEDIO} />
      <Faixa d="M106 60C150 60 140 46 184 46M106 122C160 126 140 100 184 100" l={13} />
      <path
        d="M92 49H110V71H92ZM92 111H110V133H92ZM180 35H196V57H180ZM180 89H196V111H180Z"
        fill={ESCURO}
      />
      <Gota x={150} y={158} r={13} />
    </>
  ),
  munck_braco_cesto: () => (
    <>
      <path d="M-6 126H172V152H-6Z" />
      <path d="M46 126V152M108 126V152" />
      <path d="M-6 152H172V164H-6Z" fill={ESCURO} />
      <Roda x={34} y={178} r={24} />
      <Roda x={132} y={178} r={24} />
      <path d="M62 84H92V128H62Z" fill={OLHE} />
      <Faixa d="M84 120L106 66" l={6} cor={BRANCO} />
      <Faixa d="M77 84L138 24L204 48" l={18} />
      <Cesto x={208} y={76} />
      <circle cx="77" cy="84" r="7" fill={BRANCO} />
      <circle cx="138" cy="24" r="7" fill={BRANCO} />
    </>
  ),
  munck_sapatas: () => (
    <>
      <path d="M4 170H236" stroke={ESCURO} />
      <path
        d="M84 128H98V168H84ZM100 128H114V168H100ZM126 128H140V168H126ZM142 128H156V168H142Z"
        fill={ESCURO}
      />
      <path d="M78 10H162V34H78Z" fill={MEDIO} />
      <path d="M68 34H172V96H68Z" />
      <path d="M120 34V96M108 60V72M132 60V72" />
      <path d="M68 96H172V130H68Z" fill={MEDIO} />
      <path d="M20 100H220V122H20Z" fill={OLHE} />
      <path d="M20 82H44V150H20ZM196 82H220V150H196Z" fill={OLHE} />
      <path d="M6 150H58V167H6ZM182 150H234V167H182Z" fill={OLHE} />
      <Seta x={32} y={70} graus={90} />
      <Seta x={208} y={70} graus={90} />
    </>
  ),
  munck_comandos: () => (
    <>
      <path d="M8 112H144V168H8Z" fill={MEDIO} />
      <path d="M28 112L22 58M60 112L58 58M92 112L94 58M124 112L130 58" strokeWidth="8" />
      {[22, 58, 94, 130].map((x) => (
        <circle key={x} cx={x} cy="46" r="13" fill={OLHE} />
      ))}
      <path d="M28 128V152M60 128V152M92 128V152M124 128V152" />
      <path d="M160 122H234V168H160Z" />
      <path d="M182 100H212V122H182Z" fill={ESCURO} />
      <path d="M162 102Q162 66 197 66T232 102Z" fill={OLHE} strokeWidth="6" />
      <Seta x={197} y={52} graus={90} />
    </>
  ),
  munck_gancho_cintas: () => (
    <>
      <path d="M50 154H190V194H50Z" fill={MEDIO} />
      <Faixa d="M120 -8V28" l={8} cor={ESCURO} />
      <path d="M98 24H142V46H98Z" fill={ESCURO} />
      <Faixa d="M74 194V154L121 119L166 154V194" l={12} />
      <Faixa d="M120 51V63Q120 71 108 77Q92 85 92 103A29 29 0 0 0 150 103V97" l={17} />
      <Faixa d="M126 73L147 95" l={5} cor={BRANCO} />
    </>
  ),
  munck_aterramento: () => (
    <>
      <path d="M-6 8H142V62H-6Z" />
      <path d="M66 8V62M28 24H44M96 24H112" />
      <path d="M-6 62H152V82H-6Z" fill={ESCURO} />
      <path d="M4 144H236" stroke={ESCURO} />
      <path
        d="M96 158H112M130 166H146M160 156H172M226 160H232M20 160H36M58 168H70"
        stroke={ESCURO}
      />
      <Roda x={46} y={102} r={40} />
      <path d="M192 90H208V160L200 174L192 160Z" fill={BRANCO} />
      <Faixa d="M142 72C196 60 150 128 196 110" l={9} />
      <path d="M118 54H148V90H118ZM184 98H216V122H184Z" fill={OLHE} />
      <path d="M133 72h.1M200 110h.1" strokeWidth="11" />
    </>
  ),
  "inicio:munck": () => (
    <>
      <g transform="translate(0 35) scale(.8)" strokeWidth="5.6">
        <Lado braco={null} />
      </g>
      <path d="M92 72H112V130H92Z" fill={OLHE} />
      <Faixa d="M102 72L158 20L206 38" l={14} />
      <Cesto x={208} y={62} />
      <circle cx="102" cy="72" r="5" fill={BRANCO} />
      <circle cx="158" cy="20" r="5" fill={BRANCO} />
    </>
  ),
};
