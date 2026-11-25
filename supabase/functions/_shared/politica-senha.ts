/**
 * politica-senha — regra ÚNICA de senha do SIGO no servidor.
 *
 * Antes cada função tinha a sua cópia (alterar-senha e redefinir-senha-codigo
 * com 8 caracteres e classes; redefinir-senha-admin aceitava 6). Uma regra só
 * evita que o caminho mais fraco vire a porta de entrada.
 *
 * O teto é em BYTES de UTF-8, não em caracteres: o bcrypt usa só os 72
 * primeiros bytes e descarta o resto calado — duas senhas que só diferem
 * depois disso seriam a mesma. Sem imports de URL: roda no Node p/ teste.
 */

export const MIN_CARACTERES_SENHA = 8;
export const MAX_BYTES_SENHA = 72;

/** Trechos previsíveis (comparados sem diferenciar maiúsculas). */
export const TRECHOS_PROIBIDOS = ["12345678", "abcdefgh", "qwertyui", "password", "senha"];

/** Mensagem em português do motivo da recusa, ou null se a senha serve. */
export function motivoSenhaFraca(senha: unknown): string | null {
  if (typeof senha !== "string") return "Senha inválida";
  if (senha.length < MIN_CARACTERES_SENHA) return "Senha deve ter ao menos 8 caracteres";
  if (new TextEncoder().encode(senha).length > MAX_BYTES_SENHA) {
    return "Senha muito longa: use no máximo 72 caracteres (letras com acento contam como dois)";
  }
  if (!/[a-z]/.test(senha)) return "Senha precisa de pelo menos 1 letra minúscula";
  if (!/[A-Z]/.test(senha)) return "Senha precisa de pelo menos 1 letra maiúscula";
  if (!/[0-9]/.test(senha)) return "Senha precisa de pelo menos 1 número";
  const minuscula = senha.toLowerCase();
  if (TRECHOS_PROIBIDOS.some((t) => minuscula.includes(t))) {
    return "Senha muito previsível, escolha outra";
  }
  return null;
}
