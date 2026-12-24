// A única porta da aba Caminhões para o banco: as funções cam_ das migrações 0196 e 0199. Nenhuma tabela cam_ é lida
// direto.
import { supabase } from "@/api/sigoClient";

async function rpc(nome, args) {
  if (!supabase) throw new Error("Sem conexão com o servidor.");
  const { data, error } = await supabase.rpc(nome, args);
  if (error && /fetch|network|load failed/i.test(error.message))
    throw new Error("Sem internet. Confira e tente de novo.");
  if (error) throw error;
  return data;
}

/** O site pode ir ao ar antes da migração: a aba avisa em vez de mostrar erro. */
export const naoInstalado = (e) =>
  /PGRST202|42883|Could not find/i.test(`${e?.code} ${e?.message}`);

/** A resposta de cada caminhão num dia; sem `dia`, hoje. */
export const lerPainel = (empresaId, dia = null) =>
  rpc("cam_painel", { p_empresa_id: empresaId, p_dia: dia });
export const lerIrregular = (empresaId) => rpc("cam_irregular", { p_empresa_id: empresaId });
export const verChecklist = (id) => rpc("cam_checklist_ver", { p_checklist_id: id });
export const verProblema = (id) => rpc("cam_problema_ver", { p_problema_id: id });
export const verVistoria = (id) => rpc("cam_vistoria_ver", { p_vistoria_id: id });
/** O escritório leu o comprovante: a média se refaz sozinha. Devolve o abastecimento já acertado. */
export const acertarAbastecimento = (id, { km, litros, encheu }) =>
  rpc("cam_abastecimento_acertar", { p_id: id, p_km: km, p_litros: litros, p_encheu: encheu });

/** `tipo`: corretiva, programada, adiamento, troca, nao_defeito, mesmo ou negou_telefone. Devolve o problema já mudado. */
export const decidir = (problemaId, tipo, dados = {}) =>
  rpc("cam_decidir", { p_problema_id: problemaId, p_tipo: tipo, p_dados: dados });
export const registrarConserto = (problemaId, dados) =>
  rpc("cam_registrar_conserto", { p_problema_id: problemaId, p_dados: dados });
/** Registro separado: `vale` true grava, false arquiva. */
export const decidirEnvio = (envioId, vale, motivo = null) =>
  rpc("cam_envio_decidir", { p_envio_id: envioId, p_vale: vale, p_motivo: motivo });
/** A ferramenta que faltava ou estava quebrada. `como`: chegou_outra, consertou, apareceu ou nao_precisa. */
export const resolverFerramenta = (pendenciaId, como, texto = null) =>
  rpc("cam_ferramenta_resolver", { p_pendencia_id: pendenciaId, p_como: como, p_texto: texto });

export const lerCadastro = (empresaId) => rpc("cam_cadastro", { p_empresa_id: empresaId });
/** Troca a ficha inteira: o que não for mandado vira falso. */
export const salvarFicha = (caminhaoId, ficha) =>
  rpc("cam_salvar_ficha", { p_caminhao_id: caminhaoId, p_dados: ficha });
/** Troca a lista inteira: [{ funcionario_id, papeis }]. Quem falta sai. */
export const salvarPessoas = (caminhaoId, pessoas) =>
  rpc("cam_salvar_pessoas", { p_caminhao_id: caminhaoId, p_pessoas: pessoas });
/** Cada um é { email, telefone } ou nulo (fica vago). */
export const salvarGestores = (empresaId, gestor, substituto) =>
  rpc("cam_salvar_gestores", {
    p_empresa_id: empresaId,
    p_gestor: gestor,
    p_substituto: substituto,
  });
export const ligar = (empresaId, ativo, avisos) =>
  rpc("cam_ligar", { p_empresa_id: empresaId, p_ativo: ativo, p_avisos: avisos });
export const marcarDia = (empresaId, dia, trabalha, motivo = null) =>
  rpc("cam_marcar_dia", {
    p_empresa_id: empresaId,
    p_dia: dia,
    p_trabalha: trabalha,
    p_motivo: motivo,
  });
/** O que a turma e os eletricistas conferem todo dia, com a foto de cada ferramenta. */
export const lerFerramentas = (empresaId) => rpc("cam_ferramentas", { p_empresa_id: empresaId });
/** Uma ou várias: com `id`, muda só o que vier; sem `id`, é nova. Devolve a lista inteira já gravada. */
export const salvarFerramentas = (empresaId, itens) =>
  rpc("cam_ferramentas_salvar", { p_empresa_id: empresaId, p_itens: itens });
/** De quais o celular pede foto: todas, dez (sorteadas por dia) ou ruins. */
export const salvarRegraDaFoto = (empresaId, foto) =>
  rpc("cam_ferramentas_regra", { p_empresa_id: empresaId, p_foto: foto });
/** As listas que o SIGO já tem, cruas: { caminhoes, kits }. Quem arruma é trazerDoSigo (ferramentas.js). */
export const lerFerramentasDoSigo = (empresaId) =>
  rpc("cam_ferramentas_do_sigo", { p_empresa_id: empresaId });

/** Outro link para a equipe: o antigo deixa de valer, e os celulares que já entraram continuam. */
export const trocarLink = (empresaId) => rpc("cam_link_trocar", { p_empresa_id: empresaId });
export const cancelarAparelho = (id, motivo) =>
  rpc("cam_cancelar_aparelho", { p_aparelho_id: id, p_motivo: motivo });
export const testarAviso = (empresaId) => rpc("cam_testar_aviso", { p_empresa_id: empresaId });

/** `mes`: qualquer dia do mês, AAAA-MM-DD. */
export const lerMes = (empresaId, mes) =>
  rpc("cam_relatorio_mes", { p_empresa_id: empresaId, p_mes: mes });

/** Os guias do mês, os laudos e as datas de cada caminhão, quem inspeciona e a chave. `mes`: qualquer dia do mês. */
export const lerGuias = (empresaId, mes) =>
  rpc("cam_guias", { p_empresa_id: empresaId, p_mes: mes });
/** Um guia inteiro, item a item. É também o que a folha impressa usa. */
export const verGuia = (id) => rpc("cam_guia_ver", { p_guia_id: id });
export const lerDocumentos = (caminhaoId) => rpc("cam_documentos", { p_caminhao_id: caminhaoId });
/** `tipo`: laudo_munck, laudo_cesto, laudo_escada, revisao_munck, revisao_veiculo, oleo_filtros ou licenciamento. */
export const lancarDocumento = (caminhaoId, tipo, dados) =>
  rpc("cam_documento_lancar", { p_caminhao_id: caminhaoId, p_tipo: tipo, p_dados: dados });
/** `tipo`: entrega { dia, quem }, copia { dia } ou anulado { motivo }. O documento lançado não muda. */
export const registrarNoDocumento = (documentoId, tipo, dados) =>
  rpc("cam_documento_registrar", { p_documento_id: documentoId, p_tipo: tipo, p_dados: dados });
/** Muda só os campos que vierem. */
export const salvarEquipamento = (caminhaoId, dados) =>
  rpc("cam_equipamento_salvar", { p_caminhao_id: caminhaoId, p_dados: dados });
/** Quem inspeciona qualquer caminhão. Troca a lista inteira: [{ funcionario_id, papel }]. Quem falta sai. */
export const salvarEquipe = (empresaId, pessoas) =>
  rpc("cam_equipe_salvar", { p_empresa_id: empresaId, p_pessoas: pessoas });
export const ligarGuias = (empresaId, sim) =>
  rpc("cam_guias_ligar", { p_empresa_id: empresaId, p_ligar: sim });
