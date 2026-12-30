import { safeParseJSON } from "@/lib/json-utils";

/**
 * Quem responde pela oportunidade, sem repetir. `responsaveis_ids` guarda a pessoa de dois jeitos: quem cria entra pelo id
 * do vínculo com a empresa, quem é escolhido na lista entra pelo e-mail. Aqui os dois viram e-mail. Quem não está na lista
 * (saiu da empresa) fica como foi guardado: mexer em outra pessoa não o apaga.
 */
export function responsaveisPorEmail(responsaveis, pessoas) {
  const quem = safeParseJSON(responsaveis, []);
  if (!Array.isArray(quem)) return [];
  return [...new Set(quem.map((um) => pessoas.find((p) => p.id === um)?.usuario_email ?? um))];
}

/** Só os e-mails: o id de quem saiu da empresa fica de fora. */
export const emailsDosResponsaveis = (responsaveis, pessoas) =>
  responsaveisPorEmail(responsaveis, pessoas).filter((um) => String(um).includes("@"));

/**
 * Os campos de responsável que a tarefa da obra grava: os ids e, de cada um, o nome e o e-mail. Quem não está na lista
 * (saiu da empresa) mantém o nome que a tarefa já tinha.
 */
export function responsaveisDaTarefa(dados, tarefa, pessoas) {
  const achar = (id) => pessoas.find((p) => (p.usuario_id || p.id) === id);
  const nome = (pessoa) => pessoa?.nome_completo || pessoa?.usuario_email;

  const principalId = dados.responsavel_principal_id || null;
  const principal = achar(principalId);
  const antes = principalId && principalId === tarefa?.responsavel_principal_id ? tarefa : null;
  const idsDeAntes = safeParseJSON(tarefa?.responsaveis_ids, []);
  const nomesDeAntes = safeParseJSON(tarefa?.responsaveis_nomes, []);
  return {
    responsavel_principal_id: principalId,
    responsavel_principal_nome: nome(principal) || antes?.responsavel_principal_nome || "",
    responsavel_principal_email:
      principal?.usuario_email || antes?.responsavel_principal_email || "",
    responsaveis_ids: JSON.stringify(dados.responsaveis_ids),
    responsaveis_nomes: JSON.stringify(
      dados.responsaveis_ids.map(
        (id) => nome(achar(id)) || nomesDeAntes[idsDeAntes.indexOf(id)] || ""
      )
    ),
  };
}
