// Quem está com o celular e em que caminhão: o nome, o CPF e a placa que a pessoa digita. Tudo se confere aqui mesmo,
// sem internet, com a equipe e os caminhões que o celular já baixou.

/** Os 11 algarismos de um CPF que existe, ou null. A mesma conta de _cam_cpf() no banco. */
export function cpfCerto(texto) {
  let d = String(texto ?? "").replace(/\D/g, "");
  if (d.length === 9 || d.length === 10) d = d.padStart(11, "0");
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return null;
  for (const n of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
    if (((soma * 10) % 11) % 10 !== Number(d[n])) return null;
  }
  return d;
}

/** 000.000.000-00, enquanto a pessoa digita. */
export const cpfTexto = (numeros) =>
  numeros
    .replace(/^(\d{3})(\d)/, "$1.$2")
    .replace(/^(\d{3}\.\d{3})(\d)/, "$1.$2")
    .replace(/^(\d{3}\.\d{3}\.\d{3})(\d)/, "$1-$2");

const palavras = (nome) =>
  String(nome ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
const LIGACAO = new Set(["da", "das", "de", "do", "dos"]);
const digitadas = (nome) => palavras(nome).filter((p) => !LIGACAO.has(p));
const casa = (digitada, doCadastro) =>
  doCadastro.some((c) => c === digitada || (digitada.length >= 3 && c.startsWith(digitada)));

/** O nome digitado é o do cadastro? Basta uma palavra dele. A mesma conta de _cam_mesmo_nome() no banco. */
export function mesmoNome(digitado, cadastro) {
  const nomes = palavras(cadastro);
  return digitadas(digitado).some((d) => casa(d, nomes));
}

/** Tudo o que a pessoa digitou está no nome do cadastro: "joao s" pode ser João da Silva, "joao souza" não. */
function podeSer(digitado, cadastro) {
  const nomes = palavras(cadastro);
  const partes = digitadas(digitado);
  return partes.length > 0 && partes.every((d) => nomes.some((c) => c.startsWith(d)));
}

/** Todo mundo dos caminhões, uma vez cada, por nome. */
export const equipeInteira = (caminhoes) =>
  [...new Map(caminhoes.flatMap((c) => c.equipe ?? []).map((p) => [p.id, p])).values()].sort(
    (a, b) => a.nome.localeCompare(b.nome)
  );

/** Os nomes para tocar em vez de escrever até o fim. */
export const sugestoes = (digitado, equipe) =>
  digitado.trim().length < 2 ? [] : equipe.filter((p) => podeSer(digitado, p.nome)).slice(0, 4);

/**
 * Procura a pessoa na equipe. `codigoDe(id, cpf)`: o resumo de que o banco mandou só o começo, em `confere`.
 * { pessoa }: o CPF e o nome são dela. { talvez }: a tela pergunta "Você é...?", um por um. Vazio: não está na lista.
 */
export async function reconhecer({ nome, cpf }, equipe, codigoDe) {
  const doCpf = [];
  for (const p of equipe)
    if (p.confere && (await codigoDe(p.id, cpf)).startsWith(p.confere)) doCpf.push(p);
  const pessoa = doCpf.find((p) => mesmoNome(nome, p.nome));
  if (pessoa) return { pessoa, talvez: [] };
  return {
    pessoa: null,
    talvez: doCpf.length ? doCpf : equipe.filter((p) => podeSer(nome, p.nome)),
  };
}

// --- a placa ---

const limparPlaca = (texto) =>
  String(texto ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

/** A placa antiga e a do Mercosul são a mesma: ABC1234 virou ABC1C34. */
const placaAntiga = (texto) =>
  limparPlaca(texto).replace(
    /^(.{4})([A-J])/,
    (_, comeco, letra) => comeco + (letra.charCodeAt(0) - 65)
  );

const LETRAS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const NUMEROS = [..."0123456789"];

/** As teclas que servem para a próxima posição: três letras, um número, letra ou número, dois números. */
export function teclasDaPlaca(digitada) {
  if (digitada.length < 3) return LETRAS;
  return digitada.length === 4 ? [...NUMEROS, ...LETRAS.slice(0, 10)] : NUMEROS;
}

/** Os caminhões que começam com o que foi digitado, a partir da terceira letra. */
export const caminhoesDaPlaca = (digitada, caminhoes) =>
  digitada.length < 3
    ? []
    : caminhoes.filter((c) => placaAntiga(c.placa).startsWith(placaAntiga(digitada)));
