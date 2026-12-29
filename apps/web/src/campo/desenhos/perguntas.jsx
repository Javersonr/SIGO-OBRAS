import React from "react";
import { Lado, Suporte } from "./caminhao";
import { BRANCO, Cabeca, CHAO, ESCURO, Faixa, Gota, MEDIO, OLHE, TRACO } from "./formas";

/** Noite: quadro escuro com lua e estrelas. */
const Noite = ({ larg, desce = 0 }) => (
  <>
    <path d={`M6 10H${larg}V170H6Z`} fill={TRACO} />
    <g transform={`translate(0 ${desce})`}>
      <path d="M66 34A38 38 0 1 0 100 86A32 32 0 0 1 66 34Z" fill={OLHE} />
      <path d="M94 34h.1M28 30h.1M98 54h.1" stroke={BRANCO} strokeWidth="6" />
    </g>
  </>
);

/** A bomba do posto, com a mangueira e o bico. */
const Bomba = () => (
  <>
    <path d="M26 158V24Q26 10 40 10H108Q122 10 122 24V158Z" fill={OLHE} />
    <path d="M42 28H106V64H42Z" fill={BRANCO} />
    <path d="M14 156H134V170H14Z" fill={ESCURO} />
    <Gota x={74} y={122} r={15} cor={BRANCO} />
    <Faixa d="M126 100H136Q148 100 148 112V132Q148 148 162 148T176 132V84" l={8} cor={MEDIO} />
    <path d="M164 84V46Q164 34 176 34H194L206 46V58L226 78L216 88L194 66H188V84Z" fill={BRANCO} />
  </>
);

const PAPEL = "M60 8H180V170L165 156L150 170L135 156L120 170L105 156L90 170L75 156L60 170Z";

/** As perguntas que não são de um item: o abastecimento, por que não tem foto, a noite e o telefonema. */
export const perguntas = {
  abasteceu: () => <Bomba />,
  encheu: () => (
    <>
      <path d="M8 172V96Q8 10 120 10T232 96V172Z" fill={MEDIO} />
      <path d="M22 138A98 98 0 0 1 218 138Z" fill={BRANCO} />
      <Faixa d="M40 112A84 84 0 0 1 200 112" l={20} />
      <Gota x={106} y={104} r={13} />
      <path d="M120 138L184 117" strokeWidth="9" />
      <circle cx="120" cy="138" r="12" fill={TRACO} />
    </>
  ),
  comprovante: () => (
    <>
      <path d={PAPEL} fill={BRANCO} />
      <path d="M84 28H156" strokeWidth="8" />
      <path d="M80 48H128M80 62H142" stroke={ESCURO} strokeWidth="6" />
      <path d="M44 76H196V118H44Z" fill={OLHE} />
      <Gota x={68} y={102} r={10} cor={BRANCO} />
      <path
        d="M96 86H112V108H96ZM96 97H112M122 86H138V108H122ZM150 86V108H164"
        strokeWidth="5.5"
        fill="none"
      />
      <path d="M80 134H160" stroke={ESCURO} strokeWidth="6" />
    </>
  ),
  sem_comprovante: () => (
    <>
      <g transform="translate(0 44) scale(.7)" strokeWidth="6.4">
        <Bomba />
      </g>
      <path d="M168 22H232V150H168Z" fill="none" strokeDasharray="8 11" />
    </>
  ),
  noite_chuva: () => (
    <>
      <Noite larg={114} desce={20} />
      <path d="M126 10H234V170H126Z" fill={MEDIO} />
      <path
        d="M154 88Q138 88 138 74T154 58Q156 36 178 36T202 52Q222 50 222 70T204 88Z"
        fill={BRANCO}
      />
      {[
        [152, 122],
        [180, 122],
        [208, 122],
        [166, 154],
        [194, 154],
      ].map(([x, y]) => (
        <Gota key={`${x} ${y}`} x={x} y={y} r={8} />
      ))}
    </>
  ),
  escuro: () => (
    <>
      <Noite larg={234} />
      <g stroke={ESCURO} fill={TRACO}>
        <path d="M112 146V106L120 74H152V94H222V146Z" />
        <path d="M127 84H142V100H122Z" />
        <circle cx="136" cy="146" r="14" />
        <circle cx="198" cy="146" r="14" />
      </g>
    </>
  ),
  longe: () => (
    <>
      <g transform="translate(166 34) scale(.8)" strokeWidth="5.6">
        <Lado braco={null} motorista={false} />
      </g>
      {CHAO}
      <path d="M104 112V169M146 112V169" strokeWidth="9" />
      <path d="M88 92H162V126H88Z" fill={OLHE} />
      <path d="M106 120L120 98M130 120L144 98" strokeWidth="9" />
      <path d="M14 169V112Q14 88 34 88T54 112V169ZM34 146V169" />
      <Cabeca x={34} y={64} r={16} />
      <Faixa d="M36 108L64 92" l={8} cor={BRANCO} />
      <path d="M60 62H78V96H60Z" fill={MEDIO} />
    </>
  ),
  sem_camera: () => (
    <>
      <path
        d="M24 50H74L90 26H150L166 50H216Q228 50 228 62V152Q228 164 216 164H24Q12 164 12 152V62Q12 50 24 50Z"
        fill={MEDIO}
      />
      <circle cx="120" cy="106" r="38" fill={BRANCO} />
      <Faixa d="M50 24L190 164M190 24L50 164" l={13} cor={OLHE} />
    </>
  ),
  nao_tem: () => (
    <Suporte cor={OLHE}>
      <circle cx="120" cy="98" r="40" fill="none" strokeDasharray="9 12" />
    </Suporte>
  ),
  ligou: () => (
    <>
      <path d="M42 190V152Q42 112 82 112H122Q162 112 162 152V190Z" />
      <Cabeca x={102} y={74} r={28} />
      <Faixa d="M152 160L172 126L146 96" l={13} cor={BRANCO} />
      <path d="M128 44L150 50L138 104L116 98Z" fill={OLHE} />
      <path d="M176 12H234V62H206L190 78V62H176Z" fill={BRANCO} />
      <path d="M190 30H220M190 46H208" />
    </>
  ),
};
