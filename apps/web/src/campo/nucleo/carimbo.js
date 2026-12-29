// O que fica escrito embaixo de cada foto: o dia, a hora e onde o celular estava.
import { diaBrasilia, horaCurta } from "./tempo.js";

/** `lugar`: { lat, lon, erro } em metros, ou null: sem permissão ou sem sinal, a foto sai só com a hora. */
export function carimbo(agora, lugar) {
  const dia = diaBrasilia(agora).split("-").reverse().join("/");
  const onde = lugar
    ? `${lugar.lat.toFixed(5)}, ${lugar.lon.toFixed(5)} (±${Math.ceil(lugar.erro)} m)`
    : "sem localização";
  return `${dia} ${horaCurta(agora)} · ${onde}`;
}
