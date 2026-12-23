import React from "react";
import { BRANCO, ESCURO, Faixa, Gota, MEDIO, OLHE, Raios, TRACO } from "./formas";

export const cabine = {
  freio: () => (
    <>
      <path d="M6 169H234" stroke={ESCURO} />
      <path d="M20 14V44L42 92" strokeWidth="10" fill="none" />
      <path d="M4 6H52V22H4Z" fill={MEDIO} />
      <path d="M106 -6V56Q106 76 88 84L62 95Q50 101 53 114L58 130L120 116Q142 110 142 90V-6Z" />
      <path d="M58 130L124 116Q144 110 143 86" fill="none" strokeWidth="9" />
      <path d="M106 34H142" />
      <Faixa d="M32 80L62 146" l={17} />
      <Faixa d="M192 138L212 70" l={18} />
      <path d="M215 58L217 51" strokeWidth="12" />
      <path d="M164 168L178 130H206L220 168Z" fill={ESCURO} />
    </>
  ),
  direcao_vidro_espelho: () => (
    <>
      <path d="M50 12H190Q198 12 200 20L216 114H24L40 20Q42 12 50 12Z" fill={BRANCO} />
      <path d="M146 28L122 58M176 32L138 80" stroke={MEDIO} strokeWidth="6" />
      <path d="M40 44H26M200 44H214" />
      <path d="M4 18H28V80H4ZM212 18H236V80H212Z" fill={OLHE} />
      <path d="M12 44L20 32M12 62L20 50M220 44L228 32M220 62L228 50" stroke={BRANCO} />
      <path d="M10 114H230V158H10Z" fill={MEDIO} />
      <Faixa d="M42 118A48 48 0 1 0 138 118A48 48 0 1 0 42 118M46 114H134M90 118V162" l={9} />
      <circle cx="90" cy="118" r="14" fill={OLHE} />
    </>
  ),
  limpador_buzina_re: () => (
    <>
      <path d="M26 8H146Q154 8 156 16L166 100H6L16 16Q18 8 26 8Z" fill={MEDIO} />
      <path d="M86 100L20 54A80 80 0 0 1 152 54Z" fill={BRANCO} />
      <path d="M86 100L62 71" strokeWidth="8" />
      <Faixa d="M66 76L38 42" l={9} />
      <Gota x={26} y={86} r={6} cor={BRANCO} />
      <Gota x={146} y={86} r={6} cor={BRANCO} />
      <Gota x={147} y={28} r={5} cor={BRANCO} />
      <path d="M94 132H134Q164 132 186 110V174Q164 152 134 152H94Z" fill={OLHE} />
      <path d="M94 126V158" strokeWidth="9" />
      <path d="M200 124Q210 142 200 160M214 112Q232 142 214 172" fill="none" />
    </>
  ),
  extintor_triangulo_macaco: () => (
    <>
      <path d="M6 166H234" stroke={ESCURO} />
      <path d="M36 48V32M18 24L36 32H56M30 36Q6 40 12 84" fill="none" strokeWidth="6" />
      <path d="M14 68Q14 48 36 48T58 68V164H14Z" fill={OLHE} />
      <path d="M26 88H46V116H26Z" fill={BRANCO} />
      <path d="M113 56L156 152Q158 162 150 162H76Q68 162 70 152Z" fill={OLHE} />
      <path d="M113 92L134 142H92Z" fill={BRANCO} />
      <path d="M214 138H221L232 100" strokeWidth="9" fill="none" />
      <path d="M186 84H204V108H186Z" fill={BRANCO} />
      <path d="M178 70H212V84H178ZM176 106H214V152H176ZM168 150H222V165H168Z" fill={OLHE} />
    </>
  ),
  tacografo: () => (
    <>
      <circle cx="82" cy="92" r="76" fill={ESCURO} />
      <circle cx="82" cy="92" r="64" fill={OLHE} />
      <Raios
        x={82}
        y={92}
        de={54}
        ate={58}
        graus={[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330]}
      />
      <path
        d="M82 58L92 60L100 46L107 62L116 64L108 78L126 82L116 92L125 104L110 108L113 122L99 121L92 134L82 122L70 131L64 118L50 116"
        fill="none"
      />
      <circle cx="82" cy="92" r="11" fill={BRANCO} />
      <path d="M170 82H214V164L203 154L192 164L181 154L170 164Z" fill={OLHE} />
      <path d="M182 104H202M182 122H202M182 138H194" />
      <path d="M150 38H234V84H150Z" fill={MEDIO} />
      <path d="M164 72H220" strokeWidth="7" />
      <path d="M164 54H184" />
    </>
  ),
  combustivel_oleo_agua: () => (
    <>
      <path
        d="M14 156Q6 156 6 148V60Q6 20 60 20H180Q234 20 234 60V148Q234 156 226 156Z"
        fill={MEDIO}
      />
      <path d="M22 130V56Q22 50 28 50H54Q60 50 60 56V130Z" fill={OLHE} />
      <path d="M31 60H51V78H31Z" fill={BRANCO} />
      <path d="M16 130H66M60 90Q70 90 70 100V112Q76 120 80 110V76L70 62" fill="none" />
      <path d="M104 82H138L146 90L166 76L171 85L142 118H104Z" fill={OLHE} />
      <path d="M104 88H92V102H104M120 82V70M109 70H131" fill="none" />
      <Faixa d="M200 52V96" l={10} />
      <circle cx="200" cy="100" r="12" fill={OLHE} />
      <path d="M216 56H224M216 72H224M178 128Q186 118 194 128T210 128T226 128" fill="none" />
    </>
  ),
  km: () => (
    <>
      <path d="M8 172V92Q8 10 120 10T232 92V172Z" fill={MEDIO} />
      <circle cx="120" cy="96" r="76" fill={BRANCO} />
      <Raios x={120} y={96} de={58} ate={66} graus={[180, 210, 240, 270, 300, 330, 0]} />
      <path d="M120 92L84 58" strokeWidth="7" />
      <circle cx="120" cy="92" r="7" fill={TRACO} />
      <path d="M36 110H204V160H36Z" fill={OLHE} strokeWidth="6" />
      <path
        d="M54 126L60 121V149M81 121H97V135H81V149H97M113 121H129V149H113M113 135H129M145 121V135H161M161 121V149M193 121H177V135H193V149H177"
        fill="none"
        strokeWidth="5"
      />
    </>
  ),
  cintos: () => (
    <>
      <path
        d="M28 30V20Q28 8 40 8H56Q68 8 68 20V30ZM100 30V20Q100 8 112 8H128Q140 8 140 20V30ZM172 30V20Q172 8 184 8H200Q212 8 212 20V30Z"
        fill={MEDIO}
      />
      <path d="M12 118V44Q12 30 26 30H214Q228 30 228 44V118Z" />
      <path d="M84 30V118M156 30V118" />
      <path d="M6 118H234V150Q234 160 224 160H16Q6 160 6 150Z" fill={MEDIO} />
      <path d="M24 160V174M216 160V174" />
      <Faixa d="M70 38L32 116M142 38L104 116M214 38L176 116" l={11} />
      <path d="M18 106H44V134H18ZM90 106H116V134H90ZM162 106H188V134H162Z" fill={OLHE} />
      <path d="M26 120H36M98 120H108M170 120H180" />
    </>
  ),
};
