// A lista de ferramentas que o caminhão tem de ter, para pedir a entrega: uma linha por ferramenta.
import { safeParseJSON } from "@/lib/json-utils";

/** A que saiu do cadastro aparece pelo nome escrito na lista do caminhão, sem ligação: a tela procura outra no estoque. */
export function listaDoCaminhao(campos, ferramentas) {
  const cadastro = new Map(ferramentas.map((f) => [f.id, f]));
  const vistas = new Map();
  for (const campo of campos)
    for (const id of safeParseJSON(campo.ferramenta_ids, []))
      if (!vistas.has(id)) vistas.set(id, campo.nome_campo);
  return [...vistas].map(([id, nome]) => {
    const f = cadastro.get(id);
    return {
      ferramenta_id: f ? id : null,
      descricao: f?.descricao || nome || "Ferramenta sem nome",
      tipo: f?.tipo || "Ferramenta",
      quantidade: 1,
    };
  });
}
