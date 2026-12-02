/**
 * Campos com opções fixas (estado civil, raça/cor, grau de instrução, tipo de conta).
 *
 * A tabela `funcionario` tem CHECK nesses campos e só aceita o texto exato da opção; a `contratacao`
 * não tem. A leitura da IA gravava "Ensino médio completo" na contratação, o campo aparecia vazio na
 * tela e o registro do funcionário era recusado pelo banco. Aqui o texto vira a opção da lista quando
 * é a mesma coisa escrita de outro jeito; o que não é a mesma opção nunca é adivinhado.
 */
import { normalizarTexto } from "@/lib/busca";

// minúsculas, sem acento, sem ordinal (º ° ª) e com hífen/pontuação valendo espaço
const chave = (s) =>
  normalizarTexto(s)
    .replace(/[º°ª]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** A opção da lista que corresponde ao texto, escrita como na lista; null se nenhuma corresponde. */
export function opcaoDaLista(valor, opcoes) {
  const k = chave(valor);
  if (!k) return null;
  return (opcoes || []).find((o) => chave(o) === k) ?? null;
}

/**
 * Confere os campos de lista de um registro. `campos` segue o CAMPOS_FORM da Contratação:
 * [campo, rótulo, tipo, opções]. Campo vazio é ignorado (o banco aceita em branco).
 * Devolve os valores como estão na lista e, à parte, o que não existe nela.
 */
export function ajustarCamposDeLista(registro, campos) {
  const valores = {};
  const foraDaLista = [];
  for (const [campo, rotulo, tipo, opcoes] of campos) {
    const valor = registro?.[campo];
    if (tipo !== "select" || !valor) continue;
    const opcao = opcaoDaLista(valor, opcoes);
    if (opcao) valores[campo] = opcao;
    else foraDaLista.push({ campo, rotulo, valor });
  }
  return { valores, foraDaLista };
}
