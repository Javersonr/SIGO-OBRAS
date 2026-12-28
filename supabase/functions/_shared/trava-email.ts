/**
 * trava-email — uma alteração de login por vez em cada e-mail, entre Edge Functions diferentes.
 *
 * A senha é do e-mail e abre todas as empresas da pessoa. Quem define senha ou telefone primeiro confere em quais
 * empresas ela entra e só depois grava. Sem a trava, o administrador de uma empresa passava na conferência, outra
 * empresa cadastrava a pessoa nesse instante, e a senha que ele conhece abria as duas. O recuperar-senha também a usa:
 * sem ela, o código ia para o telefone antigo enquanto o novo era gravado, e continuava valendo.
 *
 * Usa o contador atômico do limite de tentativas (0112) com máximo 1: quem conta a primeira fica com a trava. Soltar
 * apaga a contagem; se a função cair no meio, a trava vence sozinha. Sem imports de URL: roda no Node p/ teste.
 */
import { consumirTentativa, liberarTentativas } from "./limite-tentativas.ts";

const VALIDADE_SEG = 60;

export const MSG_EMAIL_OCUPADO =
  "Este usuário está sendo alterado neste instante. Tente de novo em alguns segundos.";

/** O que `fazer` devolveu; null = outra alteração do mesmo e-mail está em andamento, e `fazer` nem começou. */
export async function comTravaDoEmail<T>(
  // deno-lint-ignore no-explicit-any
  db: any,
  email: string,
  fazer: () => Promise<T>
): Promise<T | null> {
  const trava = await consumirTentativa(
    db,
    "alteracao-de-login",
    VALIDADE_SEG,
    [{ tipo: "conta", valor: email, max: 1 }],
    // contador fora do ar: melhor não alterar do que alterar sem a trava
    { falharFechado: true }
  );
  if (!trava.permitido) return null;
  try {
    return await fazer();
  } finally {
    await liberarTentativas(db, trava);
  }
}
