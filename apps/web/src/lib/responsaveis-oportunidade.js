import { safeParseJSON } from "@/lib/json-utils";

/**
 * E-mails de quem responde pela oportunidade. `responsaveis_ids` guarda a pessoa de dois jeitos: quem cria entra pelo
 * id do vínculo com a empresa, quem é escolhido na lista de responsáveis entra pelo e-mail.
 */
export function emailsDosResponsaveis(responsaveis, pessoas) {
  const quem = safeParseJSON(responsaveis, []);
  if (!Array.isArray(quem)) return [];
  const emails = quem.map((um) =>
    String(um).includes("@") ? um : pessoas.find((p) => p.id === um)?.usuario_email
  );
  return [...new Set(emails.filter(Boolean))];
}
