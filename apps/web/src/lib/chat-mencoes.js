import { normalizarTexto } from "@/lib/busca";

/**
 * Menção no chat: "@" mais o começo do e-mail da pessoa ("@maria.souza"). O "@" no meio de uma palavra é endereço de
 * e-mail, não menção.
 */
const MENCAO = /(^|[^\w.@-])(@[^\s@,;:!?()]+(?:@[^\s@,;:!?()]+)?)/g;

/** O texto em pedaços, para a tela destacar as menções. */
export function separarMencoes(texto) {
  const pedacos = [];
  let fim = 0;
  for (const achado of texto.matchAll(MENCAO)) {
    const inicio = achado.index + achado[1].length;
    const mencao = achado[2].replace(/[.'"-]+$/, ""); // a pontuação do fim é da frase
    if (mencao === "@") continue;
    if (inicio > fim) pedacos.push({ texto: texto.slice(fim, inicio), mencao: false });
    pedacos.push({ texto: mencao, mencao: true });
    fim = inicio + mencao.length;
  }
  if (fim < texto.length) pedacos.push({ texto: texto.slice(fim), mencao: false });
  return pedacos;
}

/** De quem é o nome escrito depois do "@". null = ninguém, ou serve a mais de uma pessoa. */
function deQuemE(nome, pessoas) {
  const procurado = normalizarTexto(nome);
  const email = (p) => normalizarTexto(p.usuario_email);
  const inteiro = pessoas.filter((p) => [email(p), email(p).split("@")[0]].includes(procurado));
  const servem =
    inteiro.length > 0 ? inteiro : pessoas.filter((p) => email(p).startsWith(procurado));
  return servem.length === 1 ? servem[0] : null;
}

/** As pessoas mencionadas no texto, uma vez cada. Na dúvida entre duas, ninguém: o aviso leva parte da mensagem. */
export function quemFoiMencionado(texto, pessoas) {
  const achadas = separarMencoes(texto)
    .filter((pedaco) => pedaco.mencao)
    .map((pedaco) => deQuemE(pedaco.texto.slice(1), pessoas))
    .filter(Boolean);
  return [...new Set(achadas)];
}

/** Como a sugestão escreve a pessoa: o começo do e-mail, ou ele inteiro se outra pessoa tem o mesmo começo. */
export function escreverMencao(pessoa, pessoas) {
  const comeco = pessoa.usuario_email.split("@")[0];
  return `@${deQuemE(comeco, pessoas) === pessoa ? comeco : pessoa.usuario_email}`;
}
