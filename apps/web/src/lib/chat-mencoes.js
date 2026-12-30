import { normalizarTexto } from "@/lib/busca";

/**
 * Menção no chat: "@" mais o começo do e-mail da pessoa ("@maria.souza"), ou ele inteiro. O "@" colado numa palavra é
 * endereço de e-mail, não menção.
 */
const MENCAO = /(^|[^\w@])(@[\p{L}\p{N}._%+'-]+(?:@[\p{L}\p{N}.-]+)?)/gu;

/** O texto em pedaços, para a tela destacar as menções. */
export function separarMencoes(texto) {
  const pedacos = [];
  let fim = 0;
  for (const achado of texto.matchAll(MENCAO)) {
    const inicio = achado.index + achado[1].length;
    const mencao = achado[2].replace(/[.'-]+$/, ""); // a pontuação do fim é da frase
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

/**
 * O texto com a pessoa escolhida na lista: o começo do e-mail dela, ou ele inteiro se outra pessoa tem o mesmo começo.
 * Sai o que foi digitado para procurar (do "@" até o cursor); o que já estava escrito depois fica.
 *
 * @param {{ texto: string, inicio: number, cursor?: number, pessoa: object, pessoas: object[] }} dados
 *   inicio: a posição logo depois do "@"
 */
export function escreverMencao({ texto, inicio, cursor, pessoa, pessoas }) {
  const antes = texto.slice(0, inicio - 1).replace(/[^\s(]$/, "$& ");
  const [digitado] = texto.slice(inicio, cursor).match(/^\S*/);
  const depois = texto.slice(inicio + digitado.length).replace(/^ /, "");
  const comeco = pessoa.usuario_email.split("@")[0];
  const nome = deQuemE(comeco, pessoas) === pessoa ? comeco : pessoa.usuario_email;
  return `${antes}@${nome} ${depois}`;
}
