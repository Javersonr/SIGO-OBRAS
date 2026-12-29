/**
 * Número no formato do banco (_numero_br da 0155): com vírgula é "1.234,56"; sem vírgula é
 * "1234.56". Vazio ou inválido → null.
 */
export function numeroBr(valor) {
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  let texto = String(valor ?? "").trim();
  if (!texto) return null;
  if (texto.includes(",")) texto = texto.replace(/\./g, "").replace(/,/g, ".");
  const n = Number(texto);
  return Number.isFinite(n) ? n : null;
}
