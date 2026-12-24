// O dia e a hora do campo são sempre os de Brasília, qualquer que seja o fuso do celular.
const FUSO = "America/Sao_Paulo";
const DIA = new Intl.DateTimeFormat("en-CA", {
  timeZone: FUSO,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const HORA = new Intl.DateTimeFormat("pt-BR", {
  timeZone: FUSO,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export const diaBrasilia = (quando = new Date()) => DIA.format(new Date(quando));

/** "2026-12" */
export const mesBrasilia = (quando) => diaBrasilia(quando).slice(0, 7);

/** 28, 29, 30 ou 31: onde acaba o mês deste dia (AAAA-MM-DD). */
export const ultimoDiaDoMes = (dia) =>
  new Date(Date.UTC(Number(dia.slice(0, 4)), Number(dia.slice(5, 7)), 0)).getUTCDate();

/** "7:05" */
export const horaCurta = (quando) => HORA.format(new Date(quando)).replace(/^0/, "");

/** "23/12", de um dia (AAAA-MM-DD) ou de um instante. */
export function diaCurto(valor) {
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : diaBrasilia(valor);
  return `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
}

/** "hoje às 7:05" ou "22/12" */
export function quandoCurto(quando, agora = new Date()) {
  return diaBrasilia(quando) === diaBrasilia(agora)
    ? `hoje às ${horaCurta(quando)}`
    : diaCurto(quando);
}
