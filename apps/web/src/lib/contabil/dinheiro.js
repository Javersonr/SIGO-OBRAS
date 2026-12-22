// Dinheiro em centavos inteiros: somar reais em ponto flutuante acumula erro
// (0.1 + 0.2 !== 0.3) e um balancete que não fecha por 1 centavo não serve.

export function centavos(valorEmReais) {
  const n = Number(valorEmReais);
  if (!Number.isFinite(n)) return 0;
  // toFixed antes do round evita 1.005 * 100 = 100.49999999999999
  return Math.round(Number((n * 100).toFixed(4)));
}

export function reais(valorEmCentavos) {
  return Math.round(Number(valorEmCentavos) || 0) / 100;
}

export function somaCentavos(itens, campo = "valor") {
  let total = 0;
  for (const item of itens || []) total += centavos(item?.[campo]);
  return total;
}

export function soDigitos(texto) {
  return String(texto ?? "").replace(/\D/g, "");
}

// Diferença em dias entre duas datas "AAAA-MM-DD" (b - a), sem fuso.
export function diasEntre(a, b) {
  const [ya, ma, da] = String(a).slice(0, 10).split("-").map(Number);
  const [yb, mb, db] = String(b).slice(0, 10).split("-").map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000);
}
