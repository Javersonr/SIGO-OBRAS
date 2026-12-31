// A única porta da aba Caminhões para o banco: as funções cam_ das migrações 0196, 0199 e 0207. Nenhuma tabela cam_ é
// lida direto.
import { supabase } from "@/api/sigoClient";
import { sigo } from "@/api/sigoClient"; // só para os dois cadastros que não são das cam_
import { lugarComPlaca } from "@/lib/ferramental-peca";

/** O erro que a pessoa vê: sem internet, o do navegador não diz nada. */
const traduzir = (erro) =>
  /fetch|network|load failed/i.test(erro.message)
    ? new Error("Sem internet. Confira e tente de novo.")
    : erro;

/** `sinal`: o de quem pode desistir de esperar (comPrazo, lá embaixo). */
async function rpc(nome, args, sinal) {
  if (!supabase) throw new Error("Sem conexão com o servidor.");
  const pedido = supabase.rpc(nome, args);
  const { data, error } = await (sinal ? pedido.abortSignal(sinal) : pedido);
  if (error) throw traduzir(error);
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
/**
 * A ferramenta que faltava, estava com defeito ou precisava de manutenção. `como`: chegou_outra, consertou, apareceu ou
 * nao_precisa.
 */
export const resolverFerramenta = (pendenciaId, como, texto = null) =>
  rpc("cam_ferramenta_resolver", { p_pendencia_id: pendenciaId, p_como: como, p_texto: texto });

// Enviar para manutenção: as funções cam_manutencao da migração 0211 (o "precisa de manutenção" da vistoria é da 0210).
// De fora das cam_ vêm só dois cadastros, o dos fornecedores e o do Ferramental.

/** Os envios para o laboratório, o conserto e a oficina: { hoje, posso_editar, envios }, os abertos primeiro. */
export const lerManutencoes = (empresaId) => rpc("cam_manutencoes", { p_empresa_id: empresaId });
/**
 * `dados`: { id, tipo, caminhao_id, fornecedor_id | fornecedor_novo, saiu_em, volta_prevista, observacao, itens }. O
 * `id` vem da tela: mandar de novo o mesmo não cria outro. Devolve o envio gravado.
 */
export const enviarParaManutencao = (empresaId, dados) =>
  rpc("cam_manutencao_enviar", { p_empresa_id: empresaId, p_dados: dados });
/**
 * `dados`: { dia, itens: [{ id, boas, sem_conserto, texto, fora }], encerrar }. Os números somam ao que já tinha
 * voltado; `fora` é quantas a tela mostrava na linha: se já mudou, o banco recusa em vez de somar duas vezes.
 * `encerrar` é só da oficina: o caminhão voltou. Devolve o envio já mudado.
 */
export const voltouDaManutencao = (manutencaoId, dados) =>
  rpc("cam_manutencao_voltou", { p_manutencao_id: manutencaoId, p_dados: dados });
export const cancelarManutencao = (manutencaoId, motivo) =>
  rpc("cam_manutencao_cancelar", { p_manutencao_id: manutencaoId, p_motivo: motivo });
/**
 * O laudo novo das que voltaram aprovadas do laboratório: [{ id, numero, vence }]. O cadastro do Ferramental muda junto.
 * Devolve o envio já mudado (0215).
 */
export const escreverLaudos = (manutencaoId, laudos) =>
  rpc("cam_manutencao_laudos", { p_manutencao_id: manutencaoId, p_laudos: laudos });
/** O laudo novo, a nota ou a lista assinada. `ref`: o do arquivo já guardado em laudos/<empresa>/. */
export const anexarNaManutencao = (manutencaoId, ref, nome) =>
  rpc("cam_manutencao_anexar", { p_manutencao_id: manutencaoId, p_ref: ref, p_nome: nome });

/** Sem limite, o SDK busca todas as páginas e deixa de fora o que foi apagado. */
const lerTodos = (entidade, empresaId) =>
  sigo.entities[entidade].filter({ empresa_id: empresaId }).catch((erro) => {
    throw traduzir(erro);
  });
/** Os fornecedores ativos, em ordem de nome. `nome`: o fantasia, que é o que se conhece; senão, a razão social. */
export const lerFornecedores = async (empresaId) =>
  (await lerTodos("Fornecedor", empresaId))
    .filter((f) => f.ativo !== false)
    .map((f) => ({ ...f, nome: f.nome_fantasia?.trim() || f.nome_razao }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
/** As peças do Ferramental que estão em caminhão, com o número de série e a validade do laudo. */
export const lerPecasDoCadastro = async (empresaId) =>
  (await lerTodos("Ferramenta", empresaId)).filter((p) => lugarComPlaca(p.localizacao));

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

/** As vistorias dos laudos, em números, da mais nova para a mais velha: { posso_editar, feitas }. */
export const lerLaudos = (empresaId) => rpc("cam_laudos", { p_empresa_id: empresaId });
/** Uma vistoria inteira, com cada unidade e as fotos. */
export const verLaudo = (id) => rpc("cam_laudo_ver", { p_vistoria_id: id });
const PRAZO_MS = 20_000;
/**
 * O que está escrito na etiqueta; os dois vazios = não dá para ler. Corrigir é gravar de novo: o banco só acrescenta, e
 * vale a última leitura. `leitura`: o número desta, feito na tela. `conhecidas`: as leituras desta peça que a pessoa já
 * viu, e as que a tela já mandou. Se a última não é uma delas, outra pessoa leu nesse meio tempo, e o banco não grava.
 * Devolve a vistoria como ficou, e `gravou`.
 *
 * A internet lenta que não cai deixaria a tela esperando sem fim: passado o prazo, para de esperar e corta o pedido. Ele
 * pode já ter chegado: a frase não diz que não gravou.
 */
export function anotarLaudo({ laudo_id, n }, { numero, vence_em }, leitura, conhecidas) {
  const corte = new AbortController();
  let relogio;
  const demorou = new Promise((_, recusar) => {
    relogio = setTimeout(() => {
      corte.abort();
      recusar(new Error("A internet está lenta. Não deu para saber se gravou. Grave de novo."));
    }, PRAZO_MS);
  });
  const pedido = rpc(
    "cam_laudo_anotar",
    {
      p_laudo_id: laudo_id,
      p_n: n,
      p_numero: numero,
      p_vence_em: vence_em,
      p_id: leitura,
      p_conhecidas: conhecidas,
    },
    corte.signal
  );
  return Promise.race([pedido, demorou]).finally(() => clearTimeout(relogio));
}
