/**
 * limite-tentativas — freio de força bruta nas funções públicas de
 * autenticação (login, portal do fornecedor, recuperação/troca de senha).
 *
 * Contador por janela fixa em public.auth_rate_limit (migração 0112), mexido
 * só pelas RPCs atômicas: a tentativa é CONSUMIDA antes de conferir a senha,
 * então uma rajada paralela não passa do limite. Autenticação certa devolve a
 * tentativa do IP (escritório atrás de um NAT não se tranca); o que acontece com
 * a da conta e a do par depende do `aoAcertar` de cada limite (padrão: zerar).
 * Os logins (login-custom, portal do fornecedor e portal do funcionário) usam
 * "devolver" na conta: o acerto tira só a tentativa dele, e os erros de quem
 * tenta adivinhar a senha continuam contando na janela.
 *
 * Tipo "par" (conta + rede): a chave junta a conta e o MESMO IP normalizado do
 * limite "ip" da lista (IP desconhecido = marcador fixo `sem-ip`, um balde só,
 * que falha para o lado seguro). Com "par" na lista o consumo é em duas fases
 * (ip + par; depois a conta): barrado no par, o pedido NÃO soma na conta. Assim
 * cada endereço põe no máximo `max` do par por janela no teto geral da conta, e
 * um terceiro errando a senha de alguém tranca só o par dele (C-05); para
 * trancar a conta são precisos vários endereços (ceil((teto da conta + 1) / max
 * do par)). Cada limite escolhe o que acontece no acerto (`aoAcertar`); o
 * padrão por tipo mantém quem já usava.
 *
 * Chaves vão para o banco como SHA-256 de "escopo:tipo:valor" — IP e e-mail
 * nunca ficam gravados em claro. Sem imports de URL: roda no Node p/ teste.
 */

export const MSG_MUITAS_TENTATIVAS =
  "Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.";

export type TipoLimite = "ip" | "conta" | "par";

/** O que a autenticação certa faz com a tentativa consumida. */
export type AoAcertar = "devolver" | "zerar" | "manter";

/** Padrão por tipo — o mesmo comportamento de antes para ip e conta. */
export const AO_ACERTAR_PADRAO: Record<TipoLimite, AoAcertar> = {
  ip: "devolver",
  conta: "zerar",
  par: "zerar",
};

/** Marcador do IP no tipo "par" quando a requisição não traz IP. */
export const SEM_IP = "sem-ip";

export interface Limite {
  tipo: TipoLimite;
  /** null/vazio = não limita por este tipo (ex.: IP ausente). No "par", é a conta. */
  valor: string | null | undefined;
  max: number;
  aoAcertar?: AoAcertar;
}

export interface Consumo {
  permitido: boolean;
  /** Só com falharFechado: o limitador caiu (erro na RPC) — a negação é por
   *  indisponibilidade, NÃO por excesso. Quem chama responde 503, nunca 429
   *  "muitas tentativas" nem auditoria de limite. */
  indisponivel?: boolean;
  chaves: Partial<Record<TipoLimite, string>>;
  /** Escolha de cada limite para o acerto; ausente = AO_ACERTAR_PADRAO. */
  aoAcertar?: Partial<Record<TipoLimite, AoAcertar>>;
}

/**
 * IPv4 como veio; IPv6 reduzido ao prefixo /64 (um único cliente costuma ter
 * o /64 inteiro — limitar por endereço deixaria girar entre 2^64 IPs).
 */
export function normalizarIp(bruto: string): string {
  let ip = bruto.trim().toLowerCase();
  if (ip.startsWith("[")) ip = ip.slice(1, ip.indexOf("]") > 0 ? ip.indexOf("]") : undefined);
  const v4 = ip.match(/^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/);
  if (v4) return v4[1];
  if (!ip.includes(":")) return ip;

  ip = ip.split("%")[0];
  const temAbreviacao = ip.includes("::");
  const [esq, dir = ""] = ip.split("::");
  const a = esq ? esq.split(":") : [];
  const b = temAbreviacao && dir ? dir.split(":") : [];
  const zeros = temAbreviacao ? Array(Math.max(8 - a.length - b.length, 0)).fill("0") : [];
  const grupos = [...a, ...zeros, ...b].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, ""));
  return `${grupos.join(":")}::/64`;
}

/** Maior IP que se grava: o IPv6 em texto vai até 45 caracteres; sobra folga, sem aceitar lixo longo. */
export const TAMANHO_MAX_IP = 64;

/**
 * IP do cliente como o gateway entregou, sem normalizar. O gateway do Supabase
 * CONCATENA o X-Forwarded-For que o cliente mandar ("falso, ip-real"), então
 * vale a entrada mais à DIREITA — a primeira é forjável e deixaria girar o
 * limite por requisição (e falsificar o IP gravado na trilha, na prova, no
 * certificado e na ciência). Sem X-Forwarded-For, cai para o x-real-ip; sem
 * nenhum dos dois, null (cf-connecting-ip é do cliente e não vale). O valor sai cortado em
 * `TAMANHO_MAX_IP` caracteres: ele é gravado como evidência (trilha, prova, certificado, ciência) e o
 * IPv6 mais longo em texto tem 45, então o corte só pega cabeçalho que nem é um IP.
 */
export function ipBrutoDaRequisicao(req: Request): string | null {
  const xff = req.headers.get("x-forwarded-for") ?? "";
  const ultimo = xff
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .pop();
  const bruto = ultimo || req.headers.get("x-real-ip")?.trim();
  return bruto ? bruto.slice(0, TAMANHO_MAX_IP) : null;
}

/**
 * IP do cliente para o limitador: o IP bruto normalizado (IPv6 reduzido ao
 * /64). Quem grava o endereço como evidência usa `ipBrutoDaRequisicao`.
 */
export function ipDaRequisicao(req: Request): string | null {
  const bruto = ipBrutoDaRequisicao(req);
  return bruto ? normalizarIp(bruto) : null;
}

export async function chaveLimite(
  escopo: string,
  tipo: TipoLimite,
  valor: string
): Promise<string> {
  const texto = `${escopo}:${tipo}:${valor.trim().toLowerCase()}`;
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Consome 1 tentativa de cada limite (IP, conta e/ou par) numa janela de
 * `janelaSeg`. Sem "par" na lista, é uma ida só à RPC. Com "par", são DUAS
 * fases: primeiro ip + par; só se passarem, a conta (barrado no par, o pedido
 * não soma na conta — ver o cabeçalho). Limitador fora do ar NÃO derruba a
 * autenticação (a conferência da senha segue valendo) — só registra o erro.
 * Com `falharFechado` (conector do Claude, envio de WhatsApp), limitador fora
 * do ar NEGA e marca `indisponivel: true`, em qualquer das fases.
 */
export async function consumirTentativa(
  // deno-lint-ignore no-explicit-any
  admin: any,
  escopo: string,
  janelaSeg: number,
  limites: Limite[],
  /** falharFechado: limitador fora do ar NEGA (uso no conector do Claude;
   *  no login o padrão continua liberando para não trancar ninguém). */
  opcoes: { falharFechado?: boolean } = {}
): Promise<Consumo> {
  const ativos = limites.filter((l) => !!l.valor);
  // "par": conta + o mesmo IP que o limite "ip" usa (ou o marcador fixo)
  const ip = limites.find((l) => l.tipo === "ip" && !!l.valor)?.valor?.trim() || SEM_IP;
  const valorDaChave = (l: Limite) =>
    l.tipo === "par" ? `${l.valor!.trim().toLowerCase()}|${ip}` : l.valor!;
  const chaves = await Promise.all(ativos.map((l) => chaveLimite(escopo, l.tipo, valorDaChave(l))));
  const porTipo: Consumo["chaves"] = {};
  const aoAcertar: NonNullable<Consumo["aoAcertar"]> = {};
  ativos.forEach((l, i) => {
    porTipo[l.tipo] = chaves[i];
    aoAcertar[l.tipo] = l.aoAcertar ?? AO_ACERTAR_PADRAO[l.tipo];
  });
  if (chaves.length === 0) return { permitido: true, chaves: porTipo, aoAcertar };

  /** Uma ida à RPC: true/false = veredito; null = limitador fora do ar. */
  const consumir = async (indices: number[]): Promise<boolean | null> => {
    if (indices.length === 0) return true;
    const { data, error } = await admin.rpc("auth_rate_limit_consumir", {
      p_chaves: indices.map((i) => chaves[i]),
      p_limites: indices.map((i) => ativos[i].max),
      p_janela_seg: janelaSeg,
    });
    if (error) {
      console.error(`[limite-tentativas] ${escopo}: limitador indisponível:`, error.message);
      return null;
    }
    return data !== false;
  };
  const negado = (indisponivel: boolean): Consumo =>
    indisponivel
      ? { permitido: false, indisponivel: true, chaves: porTipo, aoAcertar }
      : { permitido: false, chaves: porTipo, aoAcertar };

  // Sem "par": uma chamada só, exatamente como antes.
  const todos = ativos.map((_, i) => i);
  if (!ativos.some((l) => l.tipo === "par")) {
    const r = await consumir(todos);
    if (r === null) {
      return opcoes.falharFechado ? negado(true) : { permitido: true, chaves: porTipo, aoAcertar };
    }
    return r ? { permitido: true, chaves: porTipo, aoAcertar } : negado(false);
  }

  // Com "par": DUAS fases. A RPC soma em todas as chaves que recebe, mesmo
  // quando nega; numa chamada só, um endereço barrado no par seguiria subindo
  // o contador da conta até trancá-la para todo mundo. Então a conta só conta
  // as tentativas que passaram pelo freio fino (ip + par). Uma rajada paralela
  // pode passar do teto da conta por poucas unidades — aceitável.
  const fase1 = todos.filter((i) => ativos[i].tipo !== "conta");
  const fase2 = todos.filter((i) => ativos[i].tipo === "conta");
  const r1 = await consumir(fase1);
  if (r1 === false) return negado(false);
  if (r1 === null && opcoes.falharFechado) return negado(true);
  const r2 = await consumir(fase2);
  if (r2 === false) return negado(false);
  if (r2 === null && opcoes.falharFechado) return negado(true);
  return { permitido: true, chaves: porTipo, aoAcertar };
}

/**
 * Autenticação certa: cada chave recebe o `aoAcertar` do seu limite (padrão:
 * devolve a do IP, zera a da conta e a do par; "manter" não mexe).
 */
export async function liberarTentativas(
  // deno-lint-ignore no-explicit-any
  admin: any,
  consumo: Consumo
): Promise<void> {
  const devolver: string[] = [];
  const zerar: string[] = [];
  for (const tipo of ["ip", "par", "conta"] as TipoLimite[]) {
    const chave = consumo.chaves[tipo];
    if (!chave) continue;
    const acao = consumo.aoAcertar?.[tipo] ?? AO_ACERTAR_PADRAO[tipo];
    if (acao === "devolver") devolver.push(chave);
    else if (acao === "zerar") zerar.push(chave);
  }
  if (devolver.length === 0 && zerar.length === 0) return;
  const { error } = await admin.rpc("auth_rate_limit_liberar", {
    p_devolver: devolver,
    p_zerar: zerar,
  });
  if (error) console.error("[limite-tentativas] liberar:", error.message);
}
