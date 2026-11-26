/**
 * acesso-desativado — o que o site faz quando o servidor tira o acesso de quem
 * está logado (Lote 3, C-02; decisão do dono: cai NA HORA, com aviso).
 *
 * Dois sinais chegam do servidor:
 *   1. a guarda do banco (0182/0183) recusa a Data API com HTTP 403 e corpo
 *      { code: "PT403", message: "SIGO_ACESSO_DESATIVADO", details: <motivo> }
 *      (ehRecusaDeAcesso / deveTratarRecusa);
 *   2. o gatilho apaga as sessões no Auth, o refresh do token falha e o
 *      supabase-js emite SIGNED_OUT (deveIrParaLogin). Logout em outra aba do
 *      mesmo navegador chega igual (o supabase-js avisa as outras abas) e
 *      também leva ao login: é o comportamento desejado.
 *
 * Em ambos, o site encerra a sessão local, limpa a identidade da tela e leva à
 * página de login, que mostra o aviso uma única vez. O aviso vai no
 * sessionStorage por CÓDIGO (nunca o texto, nunca na URL): valor desconhecido
 * na chave não vira texto na tela.
 *
 * Funções puras (o armazenamento é injetado): a lib não importa o sigoClient.
 */

export const AVISO_ACESSO_DESATIVADO = "Seu acesso foi desativado ou alterado. Entre novamente.";
export const AVISO_SESSAO_TERMINOU = "Sua sessão terminou. Entre novamente.";

/** Chave própria do aviso no sessionStorage. */
export const CHAVE_AVISO_LOGIN = "sigo_aviso_login";

const AVISOS = {
  acesso_desativado: AVISO_ACESSO_DESATIVADO,
  sessao_terminou: AVISO_SESSAO_TERMINOU,
};

/**
 * É a recusa da guarda do banco? Só 403 com code PT403 e message
 * SIGO_ACESSO_DESATIVADO: um 403 comum de RLS/permissão (42501) segue o
 * tratamento de sempre da tela.
 */
export function ehRecusaDeAcesso(status, corpo) {
  if (status !== 403) return false;
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return false;
  return corpo.code === "PT403" && corpo.message === "SIGO_ACESSO_DESATIVADO";
}

/**
 * A recusa deve levar ao login? Não em página pública nem nos portais
 * (fornecedor, funcionário, cliente: não usam sessão do Supabase Auth) e só uma
 * vez (várias requisições em voo recebem a recusa ao mesmo tempo).
 */
export function deveTratarRecusa({ status, corpo, paginaPublica, jaTratando }) {
  if (jaTratando || paginaPublica) return false;
  return ehRecusaDeAcesso(status, corpo);
}

/**
 * SIGNED_OUT que NÃO foi o logout do próprio app, com identidade de usuário
 * interno na aba e fora de página pública → login com "Sua sessão terminou".
 */
export function deveIrParaLogin({ evento, temIdentidade, paginaPublica, logoutProprio }) {
  return evento === "SIGNED_OUT" && !!temIdentidade && !paginaPublica && !logoutProprio;
}

/**
 * O `custom_auth` (texto do sessionStorage) é de um usuário interno? O login do
 * fornecedor e o do cliente também gravam `custom_auth`, mas os portais não
 * usam sessão do Auth: ficam de fora.
 */
export function temIdentidadeInterna(customAuthTexto) {
  if (!customAuthTexto) return false;
  let dados;
  try {
    dados = JSON.parse(customAuthTexto);
  } catch {
    return false;
  }
  const u = dados?.usuario || dados;
  if (!u || typeof u !== "object") return false;
  if (!u.id || !u.email || !u.empresa_id) return false;
  if (u.fornecedor_id || u.perfil === "Fornecedor" || u.perfil === "Cliente") return false;
  return true;
}

/** Guarda o aviso (pelo código) para a página de login. Nunca lança. */
export function guardarAvisoDoLogin(armazenamento, codigo) {
  if (!AVISOS[codigo]) return;
  try {
    armazenamento?.setItem(CHAVE_AVISO_LOGIN, codigo);
  } catch {
    /* armazenamento bloqueado: sai sem aviso */
  }
}

/**
 * Texto do aviso guardado (ou null). Só lê: quem mostra apaga depois com
 * apagarAvisoDoLogin (o React pode chamar o inicializador do estado duas vezes).
 */
export function lerAvisoDoLogin(armazenamento) {
  try {
    const codigo = armazenamento?.getItem(CHAVE_AVISO_LOGIN);
    return Object.prototype.hasOwnProperty.call(AVISOS, codigo) ? AVISOS[codigo] : null;
  } catch {
    return null;
  }
}

/** Apaga o aviso (depois de mostrado). Nunca lança. */
export function apagarAvisoDoLogin(armazenamento) {
  try {
    armazenamento?.removeItem(CHAVE_AVISO_LOGIN);
  } catch {
    /* ok */
  }
}
