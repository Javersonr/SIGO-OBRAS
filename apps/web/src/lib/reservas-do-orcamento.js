import { vazioENulo } from "./campos-vazios";

/**
 * Uma reserva por material do orçamento, com a quantidade necessária. `dados` vai igual em todas (número, empresa,
 * obra, datas, solicitante). O material que ainda não tem saldo não tem almoxarifado: a reserva fica sem ele.
 */
export function reservasDoOrcamento(itens, saldos, dados) {
  return itens.map((item) => {
    const saldo = saldos.find((s) => s.material_id === item.material_id);
    return vazioENulo({
      ...dados,
      material_id: item.material_id,
      material_codigo: item.codigo || "",
      material_descricao: item.descricao || "",
      almoxarifado_id: saldo?.almoxarifado_id || "",
      almoxarifado_nome: saldo?.almoxarifado_nome || "",
      quantidade_reservada: item.quantidade || 0,
      unidade: item.unidade,
      status: "Ativa",
    });
  });
}

export function avisoDaReserva(numero, reservados, faltantes) {
  const reserva = `✅ Reserva ${numero} criada com ${reservados} item(ns)!`;
  if (!faltantes) return reserva;
  return `${reserva}\n\n📋 Solicitação de Compra para ${faltantes} item(ns) faltante(s) criada!`;
}
