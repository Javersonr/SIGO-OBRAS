// Km por litro, de tanque cheio a tanque cheio, sem precisar de internet. É a conta de _cam_consumo (0196), que o
// servidor refaz quando o checklist chega.

/** Fora disto, um caminhão não anda: ou a KM ou os litros estão errados. */
const [MINIMA, MAXIMA] = [1, 15];

/**
 * `base`: { km, litros, media } da última vez que encheu: a KM daquele dia e o que entrou no tanque depois dela.
 * null = falta algum número para a conta.
 */
export function consumo(base, { km, litros }) {
  if (!base?.km || typeof base.litros !== "number" || !km || !litros || km <= base.km) return null;
  const rodou = km - base.km;
  const gastou = Math.round((base.litros + litros) * 100) / 100;
  const media = Math.round((rodou / gastou) * 100) / 100;
  return { rodou, gastou, media, estranha: media < MINIMA || media > MAXIMA };
}

/** A base da próxima conta. Encheu com a KM na mão: começa daqui. Sem encher (ou sem KM), só soma o que entrou. */
export function depoisDeAbastecer(base, { km, litros, encheu, media }) {
  if (encheu && km) return { km, litros: 0, media: media ?? base?.media ?? null };
  if (!base?.km) return { km: null, litros: 0, media: base?.media ?? null }; // nunca encheu: não há o que somar
  const soma = typeof base.litros === "number" && litros ? base.litros + litros : null;
  return { ...base, litros: soma };
}
