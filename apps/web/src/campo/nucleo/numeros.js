// Os números que a pessoa digita e lê: KM, litros e km por litro.

const SALTO_ESTRANHO = 1000;

/** O que foi batido no teclado, com até `casas` algarismos; null = ainda não é um número. */
export function numeroDigitado(texto, casas) {
  const digitos = String(texto ?? "").replace(/\D/g, "");
  if (!digitos || digitos.length > casas) return null;
  return Number(digitos) || null;
}

/** "45.678" */
export const kmTexto = (km) => String(Math.round(km)).replace(/\B(?=(\d{3})+$)/g, ".");

/** "3,8" ou "108": uma casa depois da vírgula, só quando ela existe. */
export const comVirgula = (n) => String(Math.round(n * 10) / 10).replace(".", ",");

/** "108,45": os litros como estão no comprovante, para a pessoa comparar. */
export const litrosTexto = (n) => String(Math.round(n * 100) / 100).replace(".", ",");

/** ok, menor (que a última) ou muito_maior: as duas últimas pedem confirmação. */
export function conferirKm(km, ultima) {
  if (!ultima) return "ok";
  if (km < Math.floor(ultima)) return "menor";
  return km - ultima > SALTO_ESTRANHO ? "muito_maior" : "ok";
}
