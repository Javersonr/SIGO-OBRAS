import { safeParseJSON } from "@/lib/json-utils";

/**
 * Quem está num canal do chat. O canal guarda ids de dois tipos: o de quem criou é o da conta (`user.id`) e o das
 * pessoas escolhidas é o do vínculo com a empresa (o `id` da lista de pessoas). A regra do banco (0177) aceita os
 * dois e o e-mail; a tela confere do mesmo jeito.
 */
const lista = (valor) => {
  const itens = safeParseJSON(valor, []);
  return Array.isArray(itens) ? itens : [];
};

/** Quem cria entra sempre, mais as pessoas escolhidas (`escolhidos`: ids da lista de pessoas). */
export function quemParticipa(user, pessoas, escolhidos) {
  const outras = pessoas.filter((p) => escolhidos.includes(p.id) && p.usuario_email !== user.email);
  return {
    participantes: [user.id, ...outras.map((p) => p.id)],
    participantes_emails: [user.email, ...outras.map((p) => p.usuario_email)],
    nomes: [user.full_name, ...outras.map((p) => p.nome_completo || p.usuario_email)],
  };
}

/** O canal aparece para quem entrou? */
export function participaDoCanal(canal, user, pessoas) {
  if (canal.tipo === "Geral") return true;
  const ids = lista(canal.participantes);
  const meuVinculo = pessoas.find((p) => p.usuario_email === user.email);
  return (
    ids.includes(user.id) ||
    (!!meuVinculo && ids.includes(meuVinculo.id)) ||
    lista(canal.participantes_emails).includes(user.email)
  );
}
