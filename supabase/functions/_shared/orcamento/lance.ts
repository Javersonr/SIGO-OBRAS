/**
 * O desconto linear que leva o orçamento ao valor do lance (spec 2026-12-21 §C). As contas são as da tela
 * (`aplicarDesconto`): o total muda aos saltos, porque o % tem 2 casas e o unitário é cortado na 2ª casa, então o
 * lance exato quase nunca existe. Vale o maior total que NÃO passa dele. Puro: roda no Deno e no Node.
 */
import { aplicarDesconto, resumoOrcamento, type ItemOrcamento } from "./desconto.ts";
import { lerNumeroBR } from "./numeros.ts";

/**
 * "150.000", "150,000" ou "1500.000": milhar (à brasileira ou à americana) ou número com 3 casas? Não dá para saber,
 * e o erro seria de mil vezes.
 */
const MILHAR_AMBIGUO = /^\D*\d+[.,]\d{3}$/;

export function validarLance(
  entrada: unknown
): { ok: true; valor: number } | { ok: false; erro: string } {
  if (typeof entrada === "string" && MILHAR_AMBIGUO.test(entrada.trim())) {
    return { ok: false, erro: "Escreva o valor do lance com os centavos (150.000,00)" };
  }
  const n = lerNumeroBR(entrada);
  if (n === null || !Number.isFinite(n)) return { ok: false, erro: "Valor do lance inválido" };
  if (n <= 0) return { ok: false, erro: "O valor do lance deve ser maior que zero" };
  const valor = Math.round(n * 100) / 100;
  if (Math.abs(valor - n) > 1e-6) {
    return { ok: false, erro: "O valor do lance vai até 2 casas decimais" };
  }
  return { ok: true, valor };
}

export type DescontoParaLance =
  | { ok: true; pct: number; total: number }
  /** `limite`: o maior lance possível (acima_da_referencia) ou o menor total alcançável (inalcancavel). */
  | { ok: false; motivo: "acima_da_referencia" | "inalcancavel"; limite: number };

/** O MENOR desconto (0 a 99,99, 2 casas) cujo total não passa do lance. */
export function descontoParaLance(itens: ItemOrcamento[], lance: number): DescontoParaLance {
  /** Total com o desconto em centésimos de %: os itens sem referência ficam como estão. */
  const totalCom = (centesimos: number): number => {
    const novos = new Map(aplicarDesconto(itens, centesimos / 100).map((a) => [a.id, a]));
    return resumoOrcamento(itens.map((i) => ({ ...i, ...novos.get(i.id) }))).totalProposta;
  };
  const semDesconto = totalCom(0);
  if (semDesconto <= lance) {
    // o corte do unitário na 2ª casa já deixa o total sem desconto abaixo da referência: o lance pode ir até ela
    const semReferencia = resumoOrcamento(
      itens.filter((i) => aplicarDesconto([i], 0).length === 0)
    ).totalProposta;
    const referencia = resumoOrcamento(itens).totalReferencia;
    const maximo = Math.round((referencia + semReferencia) * 100) / 100;
    return lance > Math.max(maximo, semDesconto)
      ? { ok: false, motivo: "acima_da_referencia", limite: Math.max(maximo, semDesconto) }
      : { ok: true, pct: 0, total: semDesconto };
  }
  let acima = 0;
  let cabe = 9999;
  const minimo = totalCom(cabe);
  if (minimo > lance) return { ok: false, motivo: "inalcancavel", limite: minimo };
  while (cabe - acima > 1) {
    const meio = Math.floor((acima + cabe) / 2);
    if (totalCom(meio) > lance) acima = meio;
    else cabe = meio;
  }
  return { ok: true, pct: cabe / 100, total: totalCom(cabe) };
}
