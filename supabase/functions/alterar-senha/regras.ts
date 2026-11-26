/**
 * Regras puras do alterar-senha (sem I/O; testadas em regras.test.ts).
 *
 * Modo sem JWT (C-09): quem entrou com senha provisória não recebe sessão no
 * login, só um `token_troca` (login-custom/regras.ts). Com ele troca a senha
 * aqui e depois entra de novo, normalmente, com a senha nova.
 */

/** Precisa ser o mesmo de login-custom/regras.ts (ESCOPO_TROCA_SENHA). */
const ESCOPO_TROCA_SENHA = "troca-senha";

/** Uma mensagem só para qualquer falha do token: não diz o que falhou. */
export const MSG_TROCA_INVALIDA = "Pedido de troca inválido ou expirado. Entre novamente.";

/**
 * `token_troca` no corpo ⇒ modo sem JWT. Valor de tipo errado continua no
 * modo token (e cai no 401): o pedido nunca escorrega para o modo com JWT.
 */
export function modoDoPedido(body: unknown): "token" | "jwt" {
  const t = (body as { token_troca?: unknown } | null)?.token_troca;
  return t === undefined || t === null || t === "" ? "jwt" : "token";
}

/**
 * Cópia de login-custom/regras.ts (impressaoDoHash): 16 primeiros
 * hexadecimais do SHA-256 do `senha_hash`. Cada função leva só a própria pasta
 * e o `_shared` no deploy, por isso a cópia; o teste confere que as duas dão o
 * mesmo resultado.
 */
export async function impressaoDoHash(senhaHash: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(senhaHash));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
}

/** `sub` da carga, se ela for de troca de senha; senão null (não identifica ninguém). */
export function subDaCargaDeTroca(carga: Record<string, unknown> | null): string | null {
  if (!carga || carga.escopo !== ESCOPO_TROCA_SENHA) return null;
  return typeof carga.sub === "string" && carga.sub ? carga.sub : null;
}

/**
 * A troca pelo token vale só se: a carga é de troca e não venceu; o `sub` é
 * este usuário; ele está ativo (estrito: nulo NÃO é ativo) e AINDA com senha
 * provisória; e a impressão do token é a do hash atual — senha já trocada
 * (pelo próprio token, por um admin ou pela recuperação) mata o token.
 */
export function trocaPermitida(opts: {
  carga: Record<string, unknown> | null;
  usuario: { id: string; ativo?: unknown; senha_provisoria?: unknown } | null;
  impressaoAtual: string | null;
  agoraSeg: number;
}): boolean {
  const { carga, usuario, impressaoAtual, agoraSeg } = opts;
  const sub = subDaCargaDeTroca(carga);
  if (!sub || !usuario || !impressaoAtual) return false;
  if (typeof carga!.exp !== "number" || carga!.exp < agoraSeg) return false;
  if (sub !== usuario.id) return false;
  if (usuario.ativo !== true || usuario.senha_provisoria !== true) return false;
  return typeof carga!.v === "string" && carga!.v === impressaoAtual;
}

/** Campos gravados na troca (os dois modos): senha nova, fim da provisória e da recuperação pendente. */
export function camposDaSenhaNova(novoHash: string, agora: string) {
  return {
    senha_hash: novoHash,
    senha_provisoria: false,
    // senha trocada invalida qualquer código de recuperação pendente
    reset_token: null,
    reset_token_expira: null,
    reset_tentativas: 0,
    // revogação implícita do conector do Claude (0124): autorizações
    // anteriores a esta data caem mesmo se a revogação explícita falhar
    senha_alterada_em: agora,
    updated_at: agora,
  };
}
