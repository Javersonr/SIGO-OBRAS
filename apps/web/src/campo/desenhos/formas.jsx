import React from "react";

export const TRACO = "#0f172a";
export const CLARO = "#e2e8f0";
export const MEDIO = "#cbd5e1";
export const ESCURO = "#94a3b8";
export const BRANCO = "#fff";
/** A parte que é para olhar. Vermelho e verde não entram: são as cores das respostas. */
export const OLHE = "#facc15";

const casa = (n) => +n.toFixed(1);

/** Ponto a `r` de distância, na direção `graus`: 0 = direita, 90 = para baixo. */
const ponto = (x, y, r, graus) => {
  const a = (graus * Math.PI) / 180;
  return [casa(x + r * Math.cos(a)), casa(y + r * Math.sin(a))];
};

export const CHAO = <path d="M6 169H234" stroke={ESCURO} />;

/** Mangueira, cinta ou cabo: linha grossa com contorno. Os pedaços do mesmo `d` se juntam. */
export const Faixa = ({ d, l = 9, cor = OLHE, t = 9 }) => (
  <g fill="none">
    <path d={d} strokeWidth={l + t} />
    <path d={d} strokeWidth={l} stroke={cor} />
  </g>
);

/** Escada do pé (x1, y1) até a ponta (x2, y2), em qualquer inclinação. */
export const Escada = ({ x1, y1, x2, y2, larg, degraus, l = 8 }) => {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const meia = larg / 2 / Math.hypot(dx, dy);
  // p = altura na escada (0 a 1); s = de que lado do meio (-1 a 1)
  const em = (p, s) => [casa(x1 + dx * p + dy * meia * s), casa(y1 + dy * p - dx * meia * s)];
  let d = `M${em(0, 1)}L${em(1, 1)}M${em(0, -1)}L${em(1, -1)}`;
  for (let i = 1; i <= degraus; i++) {
    d += `M${em(i / (degraus + 1), 0.9)}L${em(i / (degraus + 1), -0.9)}`;
  }
  return <Faixa d={d} l={l} />;
};

/** Riscos em volta do que acende ou faz barulho. */
export const Raios = ({ x, y, de, ate, graus, l }) => (
  <path
    d={graus.map((g) => `M${ponto(x, y, de, g)}L${ponto(x, y, ate, g)}`).join("")}
    strokeWidth={l}
  />
);

export const Gota = ({ x, y, r, cor = OLHE }) => (
  <path
    d={`M${x} ${y - 1.8 * r}q${r} ${1.1 * r} ${r} ${1.8 * r}a${r} ${r} 0 0 1${-2 * r} 0q0${-0.7 * r} ${r}${-1.8 * r}z`}
    fill={cor}
  />
);

/** Seta com a ponta em x, y: 90 = para baixo, -90 = para cima. */
export const Seta = ({ x, y, graus }) => (
  <path
    transform={`translate(${x} ${y}) rotate(${graus})`}
    d="M0 0L-14-12V-5H-26V5H-14V12Z"
    fill={TRACO}
  />
);

export const OITO = [22.5, 67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5];

/** Roda de caminhão. Na pequena os detalhes virariam borrão, então só a grande tem. */
export const Roda = ({ x, y, r, cor = ESCURO }) => (
  <>
    <circle cx={x} cy={y} r={r} fill={cor} />
    {r > 35 && (
      <Raios x={x} y={y} de={r * 0.86} ate={r - 3} graus={OITO.flatMap((g) => [g, g + 22.5])} />
    )}
    <circle cx={x} cy={y} r={r * 0.6} fill={CLARO} />
    {r > 35 && <Raios x={x} y={y} de={r * 0.38} ate={r * 0.39} graus={OITO} l={r * 0.15} />}
    <circle cx={x} cy={y} r={r * 0.16} fill={MEDIO} />
  </>
);

/** Cabeça com capacete, de frente; x, y é o meio do rosto. */
export const Cabeca = ({ x, y, r }) => {
  const [meia, aba] = [casa(r * 1.3), casa(y - r * 0.15)];
  return (
    <>
      <circle cx={x} cy={y} r={r} fill={BRANCO} />
      <path d={`M${x - meia} ${aba}a${meia} ${meia} 0 0 1 ${2 * meia} 0z`} fill={ESCURO} />
    </>
  );
};

/** Vira o desenho: do lado do motorista para o do passageiro. */
export const Virado = ({ children }) => <g transform="matrix(-1 0 0 1 240 0)">{children}</g>;

const DEDOS = "M0 7V44M15 31V46M28 34V48M40 39V50M-13 50L0 66";

/** Mão tocando a tela: a ponta do dedo fica em x, y. */
export const Mao = ({ x, y }) => (
  <g transform={`translate(${x} ${y})`} fill={BRANCO}>
    <path d="M-6 44H46V62Q46 86 30 86H10Q0 86-6 74Z" strokeWidth="9" />
    <path d={DEDOS} strokeWidth="22" fill="none" />
    <path d={DEDOS} strokeWidth="13" stroke={BRANCO} fill="none" />
    <path d="M-6 38H46V62Q46 86 30 86H10Q0 86-6 74Z" stroke="none" />
  </g>
);
