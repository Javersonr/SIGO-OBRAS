/** Importação de movimentações por planilha (estoque/ImportarMovimentacoesModal.jsx). */
import { hojeLocalISO } from "./data-calendario";

/** O banco só aceita uma lista fechada em `referencia_tipo`, sem "Importação": a origem vai na observação. */
const ORIGEM = "Importado por planilha";

async function materialDaLinha(sigo, linha, empresa_id) {
  if (linha.material_id) return linha.material_id;
  const { material_codigo: codigo, material_descricao: descricao, material_unidade } = linha;
  // a linha de cima, ou uma tentativa que parou no meio, pode ter acabado de cadastrar este material
  const [cadastrado] = await sigo.entities.Material.filter({
    empresa_id,
    ativo: true,
    ...(codigo ? { codigo } : { descricao }),
  });
  const material =
    cadastrado ??
    (await sigo.entities.Material.create({
      empresa_id,
      codigo: codigo || null,
      nome: descricao,
      descricao,
      unidade: material_unidade,
      ativo: true,
    }));
  return material.id;
}

/**
 * Uma linha de cada vez: grava o movimento e, só depois dele, o saldo. `aoGravar(linha)` é chamado quando a linha
 * entrou inteira; na primeira recusa a importação para, e quem chama sabe quais faltam.
 */
export async function importarMovimentacoes(sigo, linhas, { tipo, empresaId, usuario, aoGravar }) {
  for (const linha of linhas) {
    const noAlmoxarifado = {
      empresa_id: empresaId,
      material_id: await materialDaLinha(sigo, linha, empresaId),
      almoxarifado_id: linha.almoxarifado_id,
    };
    const [saldo] = await sigo.entities.EstoqueSaldo.filter(noAlmoxarifado);

    await sigo.entities.EstoqueMovimento.create({
      ...noAlmoxarifado,
      material_descricao: linha.material_descricao,
      almoxarifado_nome: linha.almoxarifado_nome,
      tipo,
      quantidade: linha.quantidade,
      valor_unitario: linha.valor_unitario,
      valor_total: linha.quantidade * linha.valor_unitario,
      data_movimento: hojeLocalISO(),
      projeto_id: linha.projeto_id,
      projeto_nome: linha.projeto_nome,
      referencia_tipo: "Manual",
      usuario_nome: usuario,
      observacoes: [ORIGEM, linha.observacoes].filter(Boolean).join(": "),
    });

    const havia = saldo?.quantidade ?? 0;
    const quantidade =
      tipo === "Saída" ? Math.max(0, havia - linha.quantidade) : havia + linha.quantidade;
    if (saldo) await sigo.entities.EstoqueSaldo.update(saldo.id, { quantidade });
    else
      await sigo.entities.EstoqueSaldo.create({
        ...noAlmoxarifado,
        material_codigo: linha.material_codigo,
        material_descricao: linha.material_descricao,
        almoxarifado_nome: linha.almoxarifado_nome,
        quantidade,
        valor_medio: linha.valor_unitario,
        estoque_minimo: 0,
        unidade: linha.material_unidade,
      });

    await aoGravar(linha);
  }
}
