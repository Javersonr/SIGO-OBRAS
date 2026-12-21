/**
 * As duas portas do conector, para o MESMO servidor e os mesmos dados:
 *
 *   direta     https://<projeto>.supabase.co/functions/v1/mcp — quem adicionou o conector pelo endereço;
 *   diretorio  https://api.sigoobras.com.br/functions/v1/mcp — o endereço listado no diretório da
 *              Anthropic. É um repasse (nginx) para a porta direta, que marca o pedido com o cabeçalho
 *              x-sigo-porta. O caminho é igual ao do Supabase para um dia poder virar domínio próprio
 *              dele sem mudar o endereço listado.
 *
 * O cabeçalho só escolhe o catálogo de ferramentas e os endereços da resposta; não dá acesso a nada
 * (a chave continua obrigatória), então forjá-lo não rende nada. Puro.
 */
import { recursoCanonico } from "./redirect.ts";

export const URL_DIRETORIO = "https://api.sigoobras.com.br";
export const RECURSO_DIRETORIO = `${URL_DIRETORIO}/functions/v1/mcp`;
export const CABECALHO_PORTA = "x-sigo-porta";

export type Porta = "direta" | "diretorio";

export function portaDaRequisicao(headers: Headers): Porta {
  return headers.get(CABECALHO_PORTA) === "diretorio" ? "diretorio" : "direta";
}

/**
 * O `resource` pedido (RFC 8707) é este conector? Os dois endereços são o mesmo servidor de recursos,
 * então uma chave vale nos dois; `gravado` é o que está no código ou na autorização.
 */
export function mesmoRecurso(pedido: unknown, gravado: string): boolean {
  const r = recursoCanonico(pedido);
  return r !== null && (r === gravado || r === RECURSO_DIRETORIO);
}

/** Troca a origem de uma URL do projeto pela do endereço público (mesmo caminho e mesma query). */
export function naUrlPublica(url: string, base: string = URL_DIRETORIO): string {
  const u = new URL(url);
  return `${base}${u.pathname}${u.search}`;
}
