/**
 * Regra da senha do Portal do Funcionário, para a tela mostrar o que vale ANTES de o aluno enviar.
 *
 * COPIA a regra do servidor (`supabase/functions/_shared/portal-funcionario.ts`: `normalizarUsuario`,
 * `SENHAS_FRACAS` e `motivoSenhaInvalida`). Quem manda é o servidor, que confere de novo em toda
 * troca; esta cópia só evita o ida-e-volta de uma senha que ele ia recusar. Mudou lá, mude aqui:
 * `portal-senha.test.js` roda as duas regras sobre as mesmas entradas (inclusive a lista de senhas
 * fracas lida do arquivo do servidor) e quebra se divergirem.
 *
 * Função pura, sem DOM e sem `@/api/sigoClient`.
 */

/** Mínimo exigido pelo servidor. Só muda com OK do Javerson (e junto com a regra de lá). */
export const TAMANHO_MINIMO_SENHA = 8;
/** Teto do servidor, em BYTES (UTF-8): o bcrypt só usa os 72 primeiros. Letra acentuada ocupa 2. */
export const TAMANHO_MAXIMO_SENHA = 72;

/** O texto único das telas em que o funcionário define ou troca a senha do portal (E4). */
export const TEXTO_REGRA_SENHA =
  "Mínimo de 8 caracteres, com letra e número. Não use datas nem sequências.";

const MSG_TAMANHO = `A senha precisa ter pelo menos ${TAMANHO_MINIMO_SENHA} caracteres`;
const MSG_LONGA = "Senha longa demais";
const MSG_LETRA_NUMERO = "A senha precisa ter pelo menos uma letra e um número";
const MSG_USUARIO = "A senha não pode ser o seu usuário/CPF";
const MSG_CPF = "A senha não pode ter números do seu CPF";
const MSG_FACIL = "Senha fácil demais — escolha outra";
const MSG_REPETICAO = "A senha não pode ter 4 caracteres iguais seguidos (como aaaa)";
const MSG_SEQUENCIA = "A senha não pode ter sequências (como 1234, 4321 ou abcd)";

/** CPF digitado com ou sem pontuação vira só dígitos; outro usuário, minúsculo. */
export function normalizarUsuario(bruto) {
  const u = (bruto || "").trim().toLowerCase();
  return /^[\d.\-\s/]+$/.test(u) ? u.replace(/\D/g, "") : u;
}

const SENHAS_FRACAS = new Set([
  "123456",
  "1234567",
  "12345678",
  "123456789",
  "654321",
  "123123",
  "000000",
  "111111",
  "222222",
  "999999",
  "senha1",
  "senha123",
  "abc123",
  "qwerty",
  "senha1234",
  "senha12345",
  "senha@123",
  "minhasenha1",
  "mudar123",
  "mudar@123",
  "trocar123",
  "teste123",
  "teste1234",
  "admin123",
  "admin1234",
  "portal123",
  "portal2026",
  "sigo1234",
  "sigoobras1",
  "sigo2026",
  "password1",
  "passw0rd",
  "qwerty123",
  "q1w2e3r4",
  "1q2w3e4r",
  "a1b2c3d4",
  "abc12345",
  "brasil123",
  "brasil2026",
  "iloveyou1",
  "funcionario1",
  "trabalho1",
  "empresa123",
  "obra2026",
]);

const caracteres = (s) => Array.from(s).length;
const bytes = (s) => new TextEncoder().encode(s).length;
const tamanhoCabe = (s) =>
  caracteres(s) >= TAMANHO_MINIMO_SENHA && bytes(s) <= TAMANHO_MAXIMO_SENHA;
const temLetraENumero = (s) => /\p{L}/u.test(s) && /\d/.test(s);

const ehUsuario = (nova, usuario) => {
  const n = nova.toLowerCase();
  // sem o usuário conhecido (tela recarregada), esta regra fica para o servidor
  return !!usuario && (n === usuario || n.replace(/\D/g, "") === usuario);
};
/** 6 ou mais dígitos seguidos do CPF (o usuário só com dígitos) dentro da senha. */
const temPedacoDoCpf = (nova, usuario) => {
  if (!/^\d{11}$/.test(usuario || "")) return false;
  const n = nova.toLowerCase();
  for (let i = 0; i + 6 <= usuario.length; i++)
    if (n.includes(usuario.slice(i, i + 6))) return true;
  return false;
};
const ehFraca = (nova) => SENHAS_FRACAS.has(nova.toLowerCase());
/** 4 ou mais caracteres iguais seguidos (aaaa, 1111), sem diferenciar maiúsculas. */
const temRepeticao = (nova) => /(.)\1{3}/u.test(nova.toLowerCase());
const ehDigito = (c) => c >= "0" && c <= "9";
const ehLetraAZ = (c) => c >= "a" && c <= "z";
/** 4 ou mais consecutivos crescentes ou decrescentes, todos dígitos ou todos letras de a a z (1234, dcba). */
const temSequencia = (nova) => {
  const c = Array.from(nova.toLowerCase());
  for (let i = 0; i + 3 < c.length; i++) {
    const janela = c.slice(i, i + 4);
    if (!(janela.every(ehDigito) || janela.every(ehLetraAZ))) continue;
    const passo = janela[1].charCodeAt(0) - janela[0].charCodeAt(0);
    if (passo !== 1 && passo !== -1) continue;
    if (
      janela.every((x, j) => j === 0 || x.charCodeAt(0) - janela[j - 1].charCodeAt(0) === passo)
    ) {
      return true;
    }
  }
  return false;
};

/**
 * null = senha aceita; senão, o motivo da recusa (mesmo texto do servidor).
 * `usuario` é o usuário JÁ normalizado (`normalizarUsuario`); vazio = não conferir as regras do usuário
 * e do CPF. A data de nascimento a tela não conhece: só o servidor confere (ao salvar).
 */
export function motivoSenhaInvalida(nova, usuario) {
  if (!nova || caracteres(nova) < TAMANHO_MINIMO_SENHA) return MSG_TAMANHO;
  if (bytes(nova) > TAMANHO_MAXIMO_SENHA) return MSG_LONGA;
  if (!temLetraENumero(nova)) return MSG_LETRA_NUMERO;
  if (ehUsuario(nova, usuario)) return MSG_USUARIO;
  if (temPedacoDoCpf(nova, usuario)) return MSG_CPF;
  if (ehFraca(nova)) return MSG_FACIL;
  if (temRepeticao(nova)) return MSG_REPETICAO;
  if (temSequencia(nova)) return MSG_SEQUENCIA;
  return null;
}

/**
 * As regras como lista para a tela: `{ id, texto, ok, aoSalvar }`, na ordem em que o servidor confere.
 * Sem nada digitado, ou antes do mínimo de caracteres, só o tamanho é avaliado: as outras ficam
 * pendentes (`ok: false`) em vez de aparecerem cumpridas por vacuidade. Todas `ok` (menos as
 * `aoSalvar`) = o servidor aceita a senha (exceto pela data de nascimento, que só ele conhece).
 *
 * Sem o usuário conhecido (tela recarregada: ele só existe na memória da página), a regra "diferente do
 * seu CPF ou usuário" NÃO PODE ser avaliada aqui: ela fica pendente (`ok: false`), com o texto dizendo
 * que o servidor confere ao salvar, e marcada `aoSalvar: true` para não travar o botão (T27, M1). A da
 * data de nascimento é sempre assim.
 */
export function regrasDaSenha(nova, usuario) {
  const s = nova || "";
  const tamanhoOk = tamanhoCabe(s);
  const usuarioConhecido = !!usuario;
  return [
    { id: "tamanho", texto: `Pelo menos ${TAMANHO_MINIMO_SENHA} caracteres`, ok: tamanhoOk },
    {
      id: "letra_numero",
      texto: "Pelo menos uma letra e um número",
      ok: tamanhoOk && temLetraENumero(s),
      aoSalvar: false,
    },
    {
      id: "usuario",
      texto: usuarioConhecido
        ? "Diferente do seu CPF ou usuário"
        : "Diferente do seu CPF ou usuário (o servidor confere ao salvar)",
      ok: usuarioConhecido && tamanhoOk && !ehUsuario(s, usuario) && !temPedacoDoCpf(s, usuario),
      aoSalvar: !usuarioConhecido,
    },
    {
      id: "facil",
      texto: "Nada de senha fácil, como 12345678 ou senha123",
      ok: tamanhoOk && !ehFraca(s),
      aoSalvar: false,
    },
    {
      id: "sequencia",
      texto: "Sem sequências (1234, abcd) nem repetições (aaaa)",
      ok: tamanhoOk && !temRepeticao(s) && !temSequencia(s),
      aoSalvar: false,
    },
    {
      id: "nascimento",
      texto: "Sem a sua data de nascimento (o servidor confere ao salvar)",
      ok: false,
      aoSalvar: true,
    },
  ];
}

/**
 * Aviso para a senha que passou do limite do servidor (72 bytes), em geral colada. O campo NÃO corta
 * o texto (um `maxLength` truncaria em silêncio, e o aluno só descobriria ao tentar entrar com a senha
 * inteira): ele vê o aviso, a regra de tamanho pendente e o botão desligado. null = dentro do limite.
 */
export function avisoDeSenhaLonga(senha) {
  const s = senha || "";
  if (bytes(s) <= TAMANHO_MAXIMO_SENHA) return null;
  const n = caracteres(s);
  const acento = bytes(s) > n ? " (letra com acento ou símbolo especial conta como 2 ou mais)" : "";
  return `A senha tem ${n} caracteres e o máximo é ${TAMANHO_MAXIMO_SENHA}${acento}. Use uma senha mais curta.`;
}

/** A confirmação só vale se foi digitada e é igual à nova senha. */
export function confirmacaoConfere(nova, confirma) {
  return !!confirma && nova === confirma;
}

/**
 * Avisa que a confirmação não vai bater, sem reclamar enquanto o aluno ainda digita: só quando ela saiu
 * do caminho da nova senha, isto é, não é o começo dela. Confirmação vazia, igual à nova ou mais curta e
 * ainda no caminho não avisa. (Confirmação do tamanho da nova ou maior que ainda é o começo dela só pode
 * ser igual, e igual não avisa: não há outro caso.)
 */
export function confirmacaoDivergiu(nova, confirma) {
  if (!confirma || confirma === nova) return false;
  return !(nova || "").startsWith(confirma);
}

/** Troca voluntária: o servidor recusa nova senha igual à atual. Só avisa com as duas digitadas. */
export function senhaNovaIgualAtual(nova, atual) {
  return !!nova && !!atual && nova === atual;
}

/**
 * Habilita o botão "Salvar senha". No 1º acesso (`obrigatoria`, senha provisória) não há senha atual a
 * pedir; na troca voluntária ela é obrigatória e a nova tem de ser diferente dela.
 */
export function podeTrocarSenha({ atual, nova, confirma, obrigatoria, usuario }) {
  if (!obrigatoria && !atual) return false;
  if (!obrigatoria && senhaNovaIgualAtual(nova, atual)) return false;
  // a regra que fica para o servidor (usuário desconhecido) não trava o botão: ele confere ao salvar
  if (!regrasDaSenha(nova, usuario).every((r) => r.ok || r.aoSalvar)) return false;
  return confirmacaoConfere(nova, confirma);
}
