/**
 * Regras puras do login-custom (sem I/O; testadas em regras.test.ts).
 *
 * Troca obrigatória de senha (C-09): senha provisória NÃO entra no sistema.
 * Antes o login devolvia a sessão completa com `must_change_password` e só a
 * tela mandava para a troca — quem ignorava a tela usava o sistema (ou a
 * sessão direto no PostgREST) com a senha provisória. Agora, senha certa e
 * provisória ⇒ nenhuma sessão, nenhum token de portal, nenhum dado de empresa:
 * só um `token_troca` curto que o alterar-senha aceita sem JWT.
 */

/** Escopo da carga do token de troca (o alterar-senha confere o mesmo valor). */
export const ESCOPO_TROCA_SENHA = "troca-senha";

/** Validade do token de troca: 15 minutos. */
export const VALIDADE_TOKEN_TROCA_SEG = 15 * 60;

/** Senha provisória (qualquer perfil, inclusive Cliente e super admin) exige a troca. */
export function exigeTrocaDeSenha(usuario: { senha_provisoria?: unknown } | null): boolean {
  return usuario?.senha_provisoria === true;
}

/**
 * Impressão do hash atual: 16 primeiros hexadecimais do SHA-256 do
 * `senha_hash`. Vai no token: quando a senha muda, a impressão muda e o token
 * morre sozinho (uso único por estado, sem tabela nova). O hash em si nunca
 * sai do servidor. A cópia em alterar-senha/regras.ts tem de ser idêntica
 * (teste de paridade lá).
 */
export async function impressaoDoHash(senhaHash: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(senhaHash));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
}

export interface CargaTokenTroca {
  escopo: typeof ESCOPO_TROCA_SENHA;
  sub: string;
  v: string;
}

/**
 * Carga do token de troca. De propósito SEM `scope` e sem `empresa_id`: todo
 * verificador de token de portal confere `scope` ("cliente", "fornecedor"...),
 * então este token não abre nenhum portal; e nenhum token de portal tem
 * `escopo`, então nenhum deles troca senha.
 */
export function cargaDoTokenTroca(usuarioId: string, impressao: string): CargaTokenTroca {
  return { escopo: ESCOPO_TROCA_SENHA, sub: usuarioId, v: impressao };
}

/**
 * Resposta do login com senha provisória, no formato de sucesso que o site já
 * lê. `session: null` e `usuario` só com e-mail e nome: o site antigo em cache
 * não consegue montar uma identidade a partir disto (sem id nem empresa).
 */
export function respostaTrocaObrigatoria(
  usuario: { email: string; nome_completo: string | null },
  tokenTroca: string
) {
  return {
    troca_obrigatoria: true,
    must_change_password: true,
    token_troca: tokenTroca,
    session: null,
    usuario: { email: usuario.email, nome_completo: usuario.nome_completo },
  };
}
