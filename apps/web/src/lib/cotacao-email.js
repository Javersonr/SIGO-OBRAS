/** O SIGO não envia e-mail: a tela abre o programa de e-mail da pessoa com a mensagem da cotação já escrita. */
import { diasAte } from "./data-calendario";
import { formatarDataBR } from "./financeiro-utils";

function avisoDePrazo(dias) {
  if (dias === 0) return " (último dia!)";
  if (dias === 1) return " (falta 1 dia!)";
  return dias > 1 && dias <= 3 ? ` (faltam ${dias} dias!)` : "";
}

export function linkDoEmail(
  { cotacao, fornecedor, link, empresa, lembrete = false },
  hoje = new Date()
) {
  const { numero, projeto_nome, data_limite } = cotacao;
  const prazo =
    data_limite && formatarDataBR(data_limite) + avisoDePrazo(diasAte(data_limite, hoje));
  const dadosDaCotacao = [
    projeto_nome && `Projeto: ${projeto_nome}`,
    prazo && `Prazo para resposta: ${prazo}`,
  ].filter(Boolean);

  const texto = [
    `Olá ${fornecedor.fornecedor_nome},`,
    lembrete
      ? `Este é um LEMBRETE sobre a cotação ${numero}, que ainda aguarda sua resposta.`
      : `Você foi convidado a participar da cotação ${numero}.`,
    dadosDaCotacao.join("\r\n"),
    `Clique para acessar a cotação:\r\n${link}`,
    `Atenciosamente,\r\n${empresa}`,
  ]
    .filter(Boolean)
    .join("\r\n\r\n");

  // o @ fica como está: há programa de e-mail que não entende %40. O resto do endereço é codificado, para o
  // cadastro não conseguir acrescentar outro destinatário.
  const para = encodeURIComponent(fornecedor.fornecedor_email.trim()).replace(/%40/g, "@");
  const assunto = `${lembrete ? "LEMBRETE - " : ""}Cotação ${numero} - ${empresa}`;
  return `mailto:${para}?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(texto)}`;
}
