import React from "react";
import {
  BRANCO,
  Cabeca,
  CHAO,
  CLARO,
  ESCURO,
  Escada,
  Faixa,
  Mao,
  MEDIO,
  OITO,
  OLHE,
  Raios,
  Roda,
  Seta,
  TRACO,
} from "./formas";

/**
 * O munck aberto, de lado, com a parte de que se pergunta em amarelo: base, giro, torre, junta, braco, lanca, extensao
 * ou cilindro.
 */
const Munck = ({ olhe, children }) => {
  const cor = (parte, outra) => (parte === olhe ? OLHE : outra);
  return (
    <>
      <path d="M-6 146H246V164H-6Z" fill={ESCURO} />
      <Roda x={158} y={176} r={24} />
      <Roda x={212} y={176} r={24} />
      <path d="M26 116H104L116 146H14Z" fill={cor("base", CLARO)} />
      <path
        d={olhe === "giro" ? "M30 90H100V118H30Z" : "M38 98H92V116H38Z"}
        fill={cor("giro", MEDIO)}
      />
      <path d="M48 56H82V98H48Z" fill={cor("torre", CLARO)} />
      <Faixa d="M184 45L222 60" l={11} cor={cor("extensao", BRANCO)} />
      <path d="M222 64V84M222 84Q236 86 232 98Q226 108 214 100" fill="none" />
      <Faixa d="M138 26L188 46" l={17} cor={cor("lanca", MEDIO)} />
      <Faixa d="M76 92L112 44" l={7} cor={cor("cilindro", BRANCO)} />
      <Faixa d="M65 60L138 26" l={18} cor={cor("braco", CLARO)} />
      <circle cx="138" cy="26" r="7" fill={BRANCO} />
      <circle cx="65" cy="60" r={olhe === "junta" ? 17 : 7} fill={cor("junta", BRANCO)} />
      {children}
    </>
  );
};

/** Placa de metal com um parafuso em cada canto. */
const Placa = ({ children }) => (
  <>
    <path d="M24 26H216Q226 26 226 36V144Q226 154 216 154H24Q14 154 14 144V36Q14 26 24 26Z" />
    <path d="M36 48H204V132H36Z" fill={OLHE} />
    <path d="M26 38h.1M214 38h.1M26 142h.1M214 142h.1" strokeWidth="10" />
    {children}
  </>
);

/** Os itens que só existem no guia do mês. As partes do munck saem todas do mesmo desenho. */
export const guia = {
  "guia:base": () => <Munck olhe="base" />,
  "guia:torre": () => <Munck olhe="torre" />,
  "guia:junta": () => <Munck olhe="junta" />,
  "guia:braco": () => <Munck olhe="braco" />,
  "guia:lanca": () => <Munck olhe="lanca" />,
  "guia:cilindro": () => <Munck olhe="cilindro" />,
  "guia:extensao": () => (
    <Munck olhe="extensao">
      <Seta x={236} y={30} graus={21} />
    </Munck>
  ),
  "guia:giro": () => (
    <Munck olhe="giro">
      <path d="M20 88C4 134 126 134 111 100" fill="none" strokeWidth="6" />
      <path d="M112 78L99 100L125 100Z" fill={TRACO} />
    </Munck>
  ),
  "guia:solda": () => (
    <>
      <path d="M-6 8H246V90H-6Z" />
      <path d="M-6 90H246V172H-6Z" fill={MEDIO} />
      <Faixa d="M0 90H240" l={36} />
      <path
        d="M16 73Q28 90 16 107M42 73Q54 90 42 107M68 73Q80 90 68 107M94 73Q106 90 94 107M200 73Q212 90 200 107M226 73Q238 90 226 107"
        fill="none"
      />
      <path d="M160 44L148 66L164 82L146 98L162 114L150 138" fill="none" strokeWidth="8" />
    </>
  ),
  "guia:pino": () => (
    <>
      <path d="M58 -6H94V76Q94 128 76 128T58 76ZM146 -6H182V76Q182 128 164 128T146 76Z" />
      <path d="M94 188V70Q94 40 120 40T146 70V188Z" fill={MEDIO} />
      <path d="M26 58H214V94H26Z" fill={OLHE} />
      <path d="M12 46H32V106H12Z" fill={OLHE} />
      <path d="M200 40V112M200 112L190 124M200 112L210 124" fill="none" strokeWidth="6" />
      <circle cx="200" cy="38" r="9" fill={BRANCO} />
    </>
  ),
  "guia:filtro": () => (
    <>
      <path d="M-6 40H60V64H-6ZM180 40H246V64H180Z" fill={MEDIO} />
      <path d="M52 22H188V72H52Z" fill={ESCURO} />
      <path d="M66 72H174V150Q174 166 158 166H82Q66 166 66 150Z" fill={OLHE} />
      <path d="M90 90V146M120 90V146M150 90V146" />
    </>
  ),
  "guia:bomba": () => (
    <>
      <path d="M-6 44H56V136H-6Z" fill={MEDIO} />
      <path d="M56 78H72V104H56Z" fill={ESCURO} />
      <path d="M72 82H136V100H72Z" fill={OLHE} />
      <circle cx="78" cy="91" r="13" fill={OLHE} />
      <circle cx="130" cy="91" r="13" fill={OLHE} />
      <Faixa d="M176 60V28Q176 14 190 14H246" l={11} cor={BRANCO} />
      <path d="M144 58H208Q218 58 218 68V116Q218 126 208 126H144Z" fill={OLHE} />
      <circle cx="182" cy="92" r="16" fill={BRANCO} />
      <path d="M150 126V150H212V126" fill={ESCURO} />
      <path d="M94 62Q104 46 114 62M94 120Q104 136 114 120" fill="none" />
    </>
  ),
  "guia:controle": () => (
    <>
      <path d="M178 60V26" strokeWidth="8" />
      <Raios x={178} y={26} de={16} ate={28} graus={[-40, 0, 180, 220]} />
      <path d="M50 60H190Q206 60 206 76V156Q206 172 190 172H50Q34 172 34 156V76Q34 60 50 60Z" />
      <path d="M50 76H190V102H50Z" fill={BRANCO} />
      {[70, 120, 170].map((x) => (
        <circle key={x} cx={x} cy="136" r="18" fill={OLHE} />
      ))}
      <path d="M64 89H102" />
    </>
  ),
  "guia:emergencia": () => (
    <>
      <path d="M22 10H218V170H22Z" fill={MEDIO} />
      <circle cx="112" cy="84" r="58" fill={BRANCO} />
      <circle cx="112" cy="84" r="44" fill={OLHE} />
      <path d="M84 70A32 32 0 0 1 128 57" fill="none" />
      <Mao x={122} y={86} />
    </>
  ),
  "guia:bomba_de_mao": () => (
    <>
      {CHAO}
      <path d="M40 142H156V166H40Z" fill={ESCURO} />
      <path d="M58 82H106V142H58Z" />
      <path d="M72 58H92V82H72Z" fill={BRANCO} />
      <Faixa d="M130 142V112L82 62" l={7} cor={BRANCO} />
      <Faixa d="M82 62L186 38" l={12} />
      <Faixa d="M106 128H176Q194 128 194 146V166" l={9} cor={MEDIO} />
      <Seta x={218} y={8} graus={-90} />
      <Seta x={218} y={78} graus={90} />
    </>
  ),
  "guia:placa": () => (
    <Placa>
      <path d="M54 72H122M140 72H186M54 92H186M54 112H150" strokeWidth="7" />
    </Placa>
  ),
  "guia:relogio": () => (
    <>
      <path d="M104 140H136V190H104Z" fill={ESCURO} />
      <circle cx="120" cy="82" r="74" fill={MEDIO} />
      <circle cx="120" cy="82" r="60" fill={OLHE} />
      <Raios x={120} y={82} de={44} ate={52} graus={[150, 180, 210, 240, 270, 300, 330, 0, 30]} />
      <path d="M120 82L148 54" strokeWidth="8" />
      <circle cx="120" cy="82" r="8" fill={TRACO} />
      <path d="M104 118H136" />
    </>
  ),
  "guia:nivel": () => (
    <>
      <path d="M8 40H232V140H8Z" fill={MEDIO} />
      <path d="M58 62H182Q204 62 204 90T182 118H58Q36 118 36 90T58 62Z" fill={OLHE} />
      <path d="M104 72H136Q148 72 148 84T136 96H104Q92 96 92 84T104 72Z" fill={BRANCO} />
      <path d="M82 62V118M158 62V118" />
      <path d="M22 54h.1M218 54h.1M22 126h.1M218 126h.1" strokeWidth="9" />
    </>
  ),
  "guia:roda": () => (
    <>
      <Roda x={120} y={90} r={84} />
      <Raios x={120} y={90} de={34} ate={34.1} graus={OITO} l={22} />
      <g stroke={OLHE}>
        <Raios x={120} y={90} de={34} ate={34.1} graus={OITO} l={13} />
      </g>
    </>
  ),
  "guia:vidro": () => (
    <>
      <path d="M40 190V70L74 8H200V190Z" />
      <path d="M58 82L88 24H184V82Z" fill={BRANCO} />
      <path d="M58 82L74 51H184V82Z" fill={OLHE} />
      <path d="M156 106H182" strokeWidth="8" />
      <Seta x={104} y={100} graus={-90} />
      <Seta x={104} y={176} graus={90} />
    </>
  ),
  "guia:banco": () => (
    <>
      <path d="M6 169H234" stroke={ESCURO} />
      <path d="M86 6H122Q132 6 132 16V34H76V16Q76 6 86 6Z" fill={OLHE} />
      <path d="M92 34V44M116 34V44" />
      <path d="M72 44H136Q148 44 148 56V116H60V56Q60 44 72 44Z" fill={OLHE} />
      <path d="M54 108H176Q190 108 190 122V142H54Z" fill={OLHE} />
      <path d="M76 142V168M168 142V168" strokeWidth="9" />
      <path d="M84 60V100M124 60V100" />
      <path d="M60 168H184" strokeWidth="7" />
    </>
  ),
  "guia:turma": () => (
    <>
      <path d="M-6 142H246V158H-6Z" fill={ESCURO} />
      <path d="M-6 30H42V142H-6Z" />
      <path d="M-6 44H28V84H-6Z" fill={BRANCO} />
      <path d="M50 14H224Q234 14 234 24V142H50Z" fill={OLHE} />
      <path d="M66 32H154V88H66Z" fill={BRANCO} />
      <path d="M72 88V82Q72 68 90 68T108 82V88M112 88V82Q112 68 130 68T148 82V88" fill={MEDIO} />
      <Cabeca x={90} y={56} r={10} />
      <Cabeca x={130} y={56} r={10} />
      <path d="M170 30H220V142H170Z" />
      <path d="M180 42H210V82H180Z" fill={BRANCO} />
      <path d="M180 104V114" strokeWidth="7" />
      <Roda x={104} y={156} r={24} />
    </>
  ),
  "guia:escada_mao": () => (
    <>
      {CHAO}
      <path d="M150 -10H172V169H150Z" fill={MEDIO} />
      <path d="M108 14H214V28H108Z" fill={ESCURO} />
      <Escada x1={62} y1={158} x2={140} y2={22} larg={44} degraus={6} />
    </>
  ),
  "inicio:guia": () => (
    <>
      <path d="M50 18H190Q200 18 200 28V166Q200 176 190 176H50Q40 176 40 166V28Q40 18 50 18Z" />
      <path d="M58 36H182V160H58Z" fill={BRANCO} />
      <path d="M92 8H148V38H92Z" fill={ESCURO} />
      <path d="M70 54H92V76H70ZM70 88H92V110H70ZM70 122H92V144H70Z" fill={OLHE} />
      <path d="M75 64L80 70L92 54M75 98L80 104L92 88M75 132L80 138L92 122" fill="none" />
      <path d="M108 65H168M108 99H168M108 133H152" stroke={ESCURO} strokeWidth="7" />
    </>
  ),
};
