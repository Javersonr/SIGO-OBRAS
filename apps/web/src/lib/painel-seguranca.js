/** Vencimentos do quadro de Segurança do Painel, com a mesma regra do relatório de Segurança. */
import { diasAte, lerData } from "./data-calendario";

/** Quem vence hoje ainda está válido: conta em "vencendo" (até 30 dias), não em "vencidos". */
function contar(vencimentos, hoje) {
  const dias = vencimentos.map((v) => diasAte(v, hoje)).filter((d) => d !== null);
  return {
    vencidos: dias.filter((d) => d < 0).length,
    vencendo: dias.filter((d) => d >= 0 && d <= 30).length,
  };
}

/** `aso_vencimento` já é o dia em que o exame vence, não o dia do exame. */
export const contarAso = (funcionarios, hoje) =>
  contar(
    funcionarios.map((f) => f.aso_vencimento),
    hoje
  );

/** O curso guarda o dia em que terminou e a validade em meses (12 quando não informada). */
export function contarCursos(treinamentos, hoje) {
  const vencimentos = treinamentos.map((t) => {
    const fim = lerData(t.data_fim);
    fim?.setMonth(fim.getMonth() + (t.validade_meses || 12));
    return fim;
  });
  return contar(vencimentos, hoje);
}
