/**
 * politica-senha — regra ÚNICA de senha do SIGO nas telas.
 *
 * Espelho de supabase/functions/_shared/politica-senha.ts (o servidor é quem
 * decide; a tela só avisa antes de mandar). O teste de paridade
 * (politica-senha-paridade.test.js) roda as duas com as mesmas senhas: mudou
 * lá, muda aqui. Antes cada tela tinha o seu mínimo (6 no perfil e no cadastro
 * do admin, 8 nas outras).
 *
 * NÃO confundir com lib/portal-senha.js: aquela é a regra do PORTAL DO
 * FUNCIONÁRIO, outra regra.
 */

export const MIN_CARACTERES_SENHA = 8;
export const MAX_BYTES_SENHA = 72;

/** Trechos previsíveis (comparados sem diferenciar maiúsculas). */
export const TRECHOS_PROIBIDOS = ["12345678", "abcdefgh", "qwertyui", "password", "senha"];

/** Texto único da regra, mostrado em toda tela que define senha. */
export const TEXTO_REGRA_SENHA = "Mínimo de 8 caracteres, com letra maiúscula, minúscula e número.";

/** Mensagem em português do motivo da recusa, ou null se a senha serve. */
export function motivoSenhaFraca(senha) {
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

/** Nova senha + confirmação: primeiro a regra, depois se as duas batem. null = pode enviar. */
export function conferirNovaSenha(nova, confirmacao) {
  return motivoSenhaFraca(nova) ?? (nova !== confirmacao ? "As senhas não conferem" : null);
}
