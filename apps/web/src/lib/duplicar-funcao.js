/** "Duplicar" função (configuracoes/FuncoesTab.jsx): a função e os treinamentos que ela exige. */
import { safeParseJSON } from "./json-utils";

function assinaturaDosInstrutores(treinamento) {
  if (treinamento.instrutor_assinatura_url) return treinamento.instrutor_assinatura_url;
  const instrutores = safeParseJSON(treinamento.instrutor_nome, null);
  if (!Array.isArray(instrutores)) return "";
  return instrutores
    .map((i) => i.assinatura_url)
    .filter(Boolean)
    .join("|");
}

export async function duplicarFuncao(sigo, funcao, empresaId) {
  const { Funcao, Treinamento } = sigo.entities;
  const modelos = Object.entries(funcao).filter(([campo]) => campo.startsWith("modelo_"));
  const [nova, treinamentos] = await Promise.all([
    Funcao.create({
      empresa_id: empresaId,
      nome: `${funcao.nome} (cópia)`,
      descricao: funcao.descricao,
      categoria: funcao.categoria,
      salario: funcao.salario,
      ativo: funcao.ativo,
      ...Object.fromEntries(modelos),
    }),
    Treinamento.filter({ empresa_id: empresaId, funcao_id: funcao.id }),
  ]);

  // o certificado importado de uma pessoa fica na mesma tabela, com a função dela: não é exigência da função
  const copias = treinamentos
    .filter((t) => !t.aluno_nome)
    .map((t) => ({
      empresa_id: empresaId,
      funcao_id: nova.id,
      modelo_treinamento_id: t.modelo_treinamento_id,
      nome: t.nome,
      codigo: t.codigo,
      carga_horaria: t.carga_horaria,
      validade_meses: t.validade_meses,
      data_inicio: t.data_inicio,
      data_fim: t.data_fim,
      obrigatorio: t.obrigatorio,
      instrutor_nome: t.instrutor_nome,
      instrutor_cpf: t.instrutor_cpf,
      instrutor_assinatura_url: assinaturaDosInstrutores(t),
      responsavel_tecnico_nome: t.responsavel_tecnico_nome,
      responsavel_tecnico_criacao: t.responsavel_tecnico_criacao,
      responsavel_tecnico_assinatura_url: t.responsavel_tecnico_assinatura_url,
      engenheiro_responsavel_nome: t.engenheiro_responsavel_nome,
      engenheiro_responsavel_crea: t.engenheiro_responsavel_crea,
      engenheiro_responsavel_assinatura_url: t.engenheiro_responsavel_assinatura_url,
      conteudo_programatico: t.conteudo_programatico,
      aproveitamento: t.aproveitamento,
      local: t.local,
      ativo: t.ativo,
    }));
  if (copias.length > 0) await Treinamento.bulkCreate(copias);
  return nova;
}
