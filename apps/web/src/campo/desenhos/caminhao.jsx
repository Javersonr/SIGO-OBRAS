import React from "react";
import {
  BRANCO,
  CHAO,
  CLARO,
  ESCURO,
  Faixa,
  Gota,
  MEDIO,
  OLHE,
  Raios,
  Roda,
  Seta,
  TRACO,
  Virado,
} from "./formas";

/**
 * O caminhão inteiro pelo lado do motorista: aponta para a esquerda. Com `braco` nulo, vai sem o
 * munck. De trás para a frente: chassi, torre, cabine da turma, cabine, motorista, para-choque,
 * cesto, braço dobrado, gaveteiros, sapata e rodas.
 */
export const Lado = ({
  cabine = CLARO,
  corpo = CLARO,
  braco = MEDIO,
  sapata = MEDIO,
  motorista = true,
}) => (
  <>
    {CHAO}
    <path d="M64 118H233V131H64Z" fill={ESCURO} />
    {braco && <path d="M115 48H129V120H115Z" fill={braco} />}
    <path d="M72 36H106Q112 36 112 42V128H72Z" fill={cabine} />
    <path d="M81 47H103V75H81Z" fill={BRANCO} />
    <path d="M8 128V92L17 38Q18 30 26 30H66Q72 30 72 36V128Z" fill={cabine} />
    <path d="M29 43H61V75H23Z" fill={BRANCO} />
    {motorista && (
      <>
        <path d="M39 75Q39 67 48 67T57 75ZM31 73L37 60" fill={TRACO} />
        <path d="M48 57V59" strokeWidth="11" />
      </>
    )}
    <path d="M52 90H62" />
    <path d="M5 114H26V130H5Z" fill={ESCURO} />
    {braco && (
      <>
        <path d="M204 56H235L231 88H208Z" fill={braco} />
        <path d="M112 42Q112 38 116 38H214Q221 38 221 45V53Q221 60 214 60H112Z" fill={braco} />
        <path d="M136 49H198" />
        <circle cx="123" cy="49" r="4" fill={BRANCO} />
        <circle cx="209" cy="49" r="4" fill={BRANCO} />
      </>
    )}
    <path d="M134 88H168V120H134ZM168 88H201V120H168ZM201 88H235V120H201Z" fill={corpo} />
    <path d="M146 99H156M180 99H190M213 99H223" />
    {braco && <path d="M115 100H129V142H115ZM109 142H135V150H109Z" fill={sapata} />}
    <Roda x={48} y={144} r={23} />
    <Roda x={160} y={144} r={23} />
    <Roda x={208} y={144} r={23} />
  </>
);

const Frente = () => (
  <>
    <path d="M70 140H92V170H70ZM148 140H170V170H148Z" fill={ESCURO} />
    <path d="M58 64H42M182 64H198" />
    <path d="M28 48H44V86H28ZM196 48H212V86H196Z" fill={MEDIO} />
    <path d="M102 28Q102 12 120 12T138 28Z" fill={OLHE} />
    <path d="M72 28H168Q180 28 181 40L186 100V144H54V100L59 40Q60 28 72 28Z" />
    <path d="M74 42H166L172 86H68Z" fill={BRANCO} />
    <path d="M112 84L84 66M160 84L132 66" />
    <path d="M100 102H140M100 113H140" />
    <path d="M48 132H192V152H48Z" fill={ESCURO} />
    <path d="M103 134H137V150H103Z" fill={BRANCO} />
    <circle cx="74" cy="114" r="17" fill={OLHE} />
    <circle cx="166" cy="114" r="17" fill={OLHE} />
  </>
);

/** De perto, a roda da frente do lado do motorista. */
const RodaDaFrente = ({ motorista = true }) => (
  <>
    {CHAO}
    <path d="M156 22H246V138H156Z" />
    <path d="M174 36H222V72H174Z" fill={BRANCO} />
    <path d="M14 138V80L25 18Q27 8 37 8H146Q156 8 156 18V138Z" />
    <path d="M42 22H142V64H34Z" fill={BRANCO} />
    {motorista && (
      <>
        <path d="M82 64Q82 52 100 52T118 64Z" fill={TRACO} />
        <path d="M100 36V38" strokeWidth="18" />
        <path d="M52 62L62 40" strokeWidth="6" />
      </>
    )}
    <path d="M19 88H36V104H17Z" fill={BRANCO} />
    <path d="M6 116H50V140H6Z" fill={ESCURO} />
    <Roda x={106} y={120} r={47} cor={OLHE} />
  </>
);

/** De perto, as rodas de trás do lado do motorista: a traseira do caminhão fica à direita. */
const RodasDeTras = () => (
  <>
    {CHAO}
    <path d="M-6 74H226V98H-6Z" fill={ESCURO} />
    <path d="M-6 6H28V104H-6Z" />
    <path d="M36 22H98V78H36ZM98 22H160V78H98ZM160 22H224V78H160Z" />
    <path d="M58 40H76M120 40H138M182 40H200" />
    <path d="M210 102H220V146H210Z" fill={TRACO} />
    <path d="M212 84H236V104H212Z" fill={BRANCO} />
    <Roda x={64} y={124} r={43} cor={OLHE} />
    <Roda x={158} y={124} r={43} cor={OLHE} />
  </>
);

/** Embaixo do caminhão, onde fica o estepe. */
export const Suporte = ({ cor = ESCURO, children }) => (
  <>
    {CHAO}
    <path d="M-40 6H280V34H-40Z" />
    <path d="M-40 34H280V52H-40Z" fill={ESCURO} />
    <Roda x={6} y={130} r={37} />
    <Roda x={234} y={130} r={37} />
    <Faixa d="M62 52V152H178V52" l={7} cor={cor} />
    {children}
  </>
);

/** A interrogação de "outra coisa", por cima do desenho. */
export const Duvida = () => (
  <>
    <circle cx="176" cy="112" r="54" fill={OLHE} />
    <path
      d="M156 99Q156 80 176 80T196 99Q196 110 176 118V125M176 144v1"
      strokeWidth="12"
      fill="none"
    />
  </>
);

export const caminhao = {
  luz_freio_setas: () => (
    <>
      <path
        d="M30 120H50V170H30ZM54 120H74V170H54ZM166 120H186V170H166ZM190 120H210V170H190Z"
        fill={ESCURO}
      />
      <path d="M20 8H220V60H20Z" />
      <path d="M120 8V60M106 28V42M134 28V42" />
      <path d="M8 60H232V134H8Z" fill={MEDIO} />
      <path d="M104 84H136V110H104Z" fill={BRANCO} />
      <path d="M13 97L36 75V87H47V107H36V119ZM227 97L204 75V87H193V107H204V119Z" fill={OLHE} />
      <circle cx="75" cy="97" r="17" fill={OLHE} />
      <circle cx="165" cy="97" r="17" fill={OLHE} />
      <Raios x={75} y={97} de={23} ate={29} graus={[-125, -90, -55, 55, 90, 125]} />
      <Raios x={165} y={97} de={23} ate={29} graus={[-125, -90, -55, 55, 90, 125]} />
    </>
  ),
  vazamento_chao: () => (
    <>
      <path d="M-24 6H264V50H-24Z" />
      <path d="M22 24H42M94 24H146M198 24H218M68 6V50M172 6V50" />
      <path d="M-24 50H264V66H-24Z" fill={ESCURO} />
      <path d="M88 66H152L144 84H96Z" fill={MEDIO} />
      <Roda x={28} y={114} r={42} />
      <Roda x={212} y={114} r={42} />
      <Gota x={120} y={122} r={12} />
      <path
        d="M52 161C50 151 66 147 80 149C90 150 92 142 112 141C134 140 142 148 154 147C172 145 190 151 188 161C186 172 150 174 120 174C88 174 54 172 52 161Z"
        fill={OLHE}
      />
      <path d="M78 162Q94 154 112 156" stroke={BRANCO} strokeWidth="6" fill="none" />
    </>
  ),
  braco_recolhido: () => (
    <>
      <Lado braco={OLHE} sapata={OLHE} />
      <Seta x={168} y={31} graus={90} />
      <Seta x={90} y={136} graus={-90} />
    </>
  ),
  farois_lanternas: () => (
    <>
      <Frente />
      <Raios x={74} y={114} de={29} ate={42} graus={[162, 185, 208]} />
      <Raios x={166} y={114} de={29} ate={42} graus={[18, -5, -28]} />
      <Raios x={120} y={28} de={26} ate={38} graus={[190, 215, 325, 350]} />
    </>
  ),
  lado_motorista: () => <Lado cabine={OLHE} corpo={OLHE} />,
  lado_passageiro: () => (
    <Virado>
      <Lado cabine={OLHE} corpo={OLHE} motorista={false} />
    </Virado>
  ),
  pneu_frente_motorista: () => <RodaDaFrente />,
  pneus_tras_motorista: () => <RodasDeTras />,
  pneus_tras_passageiro: () => (
    <Virado>
      <RodasDeTras />
    </Virado>
  ),
  pneu_frente_passageiro: () => (
    <Virado>
      <RodaDaFrente motorista={false} />
    </Virado>
  ),
  estepe: () => (
    <Suporte>
      <Roda x={120} y={98} r={46} cor={OLHE} />
    </Suporte>
  ),
  banheiro: () => (
    <>
      <path d="M70 8H214V168H70Z" fill={MEDIO} />
      <path d="M70 8L22 20V174L70 168Z" />
      <path d="M34 96V108" />
      <path d="M160 52H192V104H160Z" fill={OLHE} />
      <path d="M96 98H192Q192 134 162 140L166 158H118L124 140Q98 132 96 98Z" fill={OLHE} />
      <path d="M92 98H160" strokeWidth="10" />
    </>
  ),
  "inicio:caminhao": () => <Lado cabine={OLHE} corpo={OLHE} />,
  "inicio:defeito": () => (
    <>
      <Lado />
      <path d="M176 64L232 158Q236 170 224 170H128Q116 170 120 158Z" fill={OLHE} />
      <path d="M176 98V130M176 149v1" strokeWidth="11" />
    </>
  ),
  outra_coisa: () => (
    <>
      <Lado />
      <Duvida />
    </>
  ),
};
