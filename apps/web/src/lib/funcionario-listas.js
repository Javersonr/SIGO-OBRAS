/**
 * Listas fixas do cadastro de funcionário: estado civil, raça/cor, grau de instrução e tipo de conta.
 *
 * A tabela `funcionario` tem CHECK nesses quatro campos e só aceita o texto exato da opção
 * (migração 0009). A importação por planilha mandava o texto como veio ("ensino médio completo") e o
 * banco recusava a linha inteira, com a tela dizendo só "N linha(s) com falha". Aqui a escrita
 * diferente vira a opção da lista e o que não existe nela vira erro na prévia, antes de importar.
 */
import { ajustarCamposDeLista } from "@/lib/opcao-da-lista";

export const ESTADOS_CIVIS = [
  "Solteiro",
  "Casado",
  "Divorciado",
  "Viúvo",
  "União Estável",
  "Outros",
];
export const RACAS = ["Indígena", "Branca", "Negra", "Amarela", "Parda", "Outros"];
export const INSTRUCOES = [
  "Analfabeto",
  "Fundamental até 5º Incompleto",
  "Fundamental 5º Completo",
  "Fundamental 6º ao 9º",
  "Fundamental Completo",
  "Ensino Médio Incompleto",
  "Ensino Médio Completo",
  "Superior Incompleto",
  "Superior Completo",
  "Pós-Graduação",
  "Mestrado",
  "Doutorado",
];
export const TIPOS_CONTA = ["Conta Corrente", "Conta Poupança"];

/** [campo, rótulo, "select", opções] — mesmo formato do CAMPOS_FORM da Contratação. */
export const CAMPOS_DE_LISTA = [
  ["estado_civil", "Estado civil", "select", ESTADOS_CIVIS],
  ["raca_cor", "Raça/cor", "select", RACAS],
  ["grau_instrucao", "Grau de instrução", "select", INSTRUCOES],
  ["banco_tipo_conta", "Tipo de conta", "select", TIPOS_CONTA],
];

const emLista = (opcoes) =>
  opcoes.length > 1
    ? `${opcoes.slice(0, -1).join(", ")} ou ${opcoes[opcoes.length - 1]}`
    : opcoes[0];

/**
 * Confere uma linha da planilha. Devolve a linha com as opções escritas como na lista (sem mudar a
 * recebida) e um erro por campo cujo valor não existe na lista, no formato da prévia ("Linha N: ...").
 */
export function ajustarListasDaLinha(linha, numeroDaLinha) {
  const { valores, foraDaLista } = ajustarCamposDeLista(linha, CAMPOS_DE_LISTA);
  const erros = foraDaLista.map(({ campo, rotulo, valor }) => {
    const opcoes = CAMPOS_DE_LISTA.find(([c]) => c === campo)[3];
    return `Linha ${numeroDaLinha}: ${rotulo} "${valor}" não está na lista. Use: ${emLista(opcoes)}.`;
  });
  return { linha: { ...linha, ...valores }, erros };
}

/** Motivo legível de uma linha que o banco recusou. */
export function motivoDaFalha(erro) {
  const msg = String(erro?.message || "").trim();
  if (!msg) return "erro desconhecido";
  const check = msg.match(/funcionario_(\w+)_check/);
  const campo = check && CAMPOS_DE_LISTA.find(([c]) => c === check[1]);
  if (campo) return `${campo[1]} fora da lista`;
  return msg;
}
