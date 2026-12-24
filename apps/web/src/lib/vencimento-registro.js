import { vazioENulo } from "./campos-vazios";
import { diasAte } from "./data-calendario";

/** Linha de `vencimento` pronta para gravar. No dia do vencimento o documento ainda vale. */
export function registroDoVencimento(form, empresa, hoje) {
  const dias = diasAte(form.data_vencimento, hoje);
  return vazioENulo({
    ...form,
    status: dias < 0 ? "Vencido" : dias <= form.alerta_dias ? "A Vencer" : "OK",
    empresa_id: empresa.id,
    empresa_nome: empresa.razao_social || empresa.nome_fantasia || empresa.nome,
    grupo_id: empresa.grupo_id || null,
  });
}
