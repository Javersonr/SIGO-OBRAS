/**
 * login-troca-senha — decisões do passo "Defina sua nova senha" do login (C-09).
 *
 * Com senha provisória o login-custom novo NÃO devolve sessão: devolve
 * `troca_obrigatoria` e um `token_troca` de 15 min, que a tela guarda só em
 * memória (estado do React; nunca localStorage, sessionStorage ou URL) e manda
 * ao alterar-senha junto com a senha nova. A resposta antiga (sessão +
 * `must_change_password`) não passa por aqui: continua indo para TrocarSenha.
 */

/** Pedido de troca vindo do login, ou null quando a resposta não é a do passo novo. */
export function pedidoDeTrocaDoLogin(data) {
  if (data?.troca_obrigatoria !== true) return null;
  if (typeof data.token_troca !== "string" || !data.token_troca) return null;
  return {
    token: data.token_troca,
    email: data.usuario?.email ?? "",
    nome: data.usuario?.nome_completo ?? "",
  };
}

/**
 * Resultado do alterar-senha no modo token (`sigo.functions.invoke` não lança:
 * o status HTTP vem em `error.context`). 401 = token vencido, já usado ou
 * inválido → volta ao login com a mensagem do servidor; o resto fica no passo.
 */
export function resultadoDaTroca(res) {
  if (res?.data?.success === true) return { ok: true };
  return {
    ok: false,
    voltarAoLogin: res?.error?.context?.status === 401,
    erro: res?.data?.error || "Não foi possível salvar a senha nova. Tente de novo.",
  };
}
