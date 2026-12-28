/** Reservas de material (pages/Estoque.jsx). O banco só aceita Ativa, Utilizada e Cancelada. */

/** Uma linha por reserva, com os itens dela. Enquanto faltar a baixa de um item, ela continua ativa. */
export function agruparReservas(reservas) {
  const grupos = new Map();
  for (const r of reservas) {
    const id = r.grupo_id || r.id;
    const grupo = grupos.get(id) ?? { ...r, grupo_id: id, itens: [] };
    grupo.itens.push(r);
    if (r.status === "Ativa") grupo.status = "Ativa";
    grupos.set(id, grupo);
  }
  return [...grupos.values()];
}

export const itensAtivos = (grupo) => grupo.itens.filter((r) => r.status === "Ativa");

/** O item que já teve baixa saiu do estoque: fica no histórico como está. */
export const cancelarReserva = (sigo, grupo) =>
  Promise.all(
    itensAtivos(grupo).map((r) =>
      sigo.entities.ReservaMaterial.update(r.id, { status: "Cancelada" })
    )
  );
