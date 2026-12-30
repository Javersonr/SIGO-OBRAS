/**
 * acesso-desativado — o que o site faz quando o servidor tira o acesso de quem
 * está logado (Lote 3, C-02; decisão do dono: cai NA HORA, com aviso).
 *
 * Dois sinais chegam do servidor:
 *   1. a guarda do banco (0182/0183) recusa a Data API com HTTP 403 e corpo
 *      { code: "PT403", message: "SIGO_ACESSO_DESATIVADO", details: <motivo> }
 *      (ehRecusaDeAcesso / criarFetchComGuarda);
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
const AVISO_SENHA_ALTERADA = "Senha alterada. Entre com a senha nova.";
const AVISO_NAO_FEITO =
  "Isto não foi feito: a empresa ou o usuário mudou neste navegador. Atualize a página e tente de novo.";

/** Chave própria do aviso no sessionStorage. */
export const CHAVE_AVISO_LOGIN = "sigo_aviso_login";

const AVISOS = {
  acesso_desativado: AVISO_ACESSO_DESATIVADO,
  sessao_terminou: AVISO_SESSAO_TERMINOU,
  senha_alterada: AVISO_SENHA_ALTERADA,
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

/** De quem é o token, em que sessão e em que empresa; {} se não der para ler (chave anônima, token torto). */
export function dadosDoToken(token) {
  try {
    const carga = String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { sub, session_id, app_metadata } = JSON.parse(atob(carga));
    return { pessoa: sub, sessao: session_id, empresa: app_metadata?.empresa_id };
  } catch {
    return {};
  }
}

/**
 * A troca de sessão (login, senha nova, troca de empresa) segura uma trava do navegador, que vale para todas as abas,
 * desde o pedido ao servidor até a sessão nova estar aplicada. Uma por vez: no clique duplo, a segunda encerraria a sessão
 * que a primeira acabou de receber. Quem teve um pedido recusado também espera. Passados 15 segundos, ou em navegador sem
 * `navigator.locks`, segue sem a trava. Pela mesma troca presa só se espera uma vez.
 *
 * @param {LockManager|undefined} travas
 */
export function criarTravaDeTroca(travas) {
  let presa = false;
  async function trocando(fazer) {
    if (!travas) return fazer();
    const desistir = new AbortController();
    const relogio = setTimeout(() => desistir.abort(), ESPERA_MAX_TROCA_MS);
    const opcoes = presa ? { ifAvailable: true } : { signal: desistir.signal };
    let entrou = false;
    try {
      return await travas.request("sigo-troca-de-sessao", opcoes, (trava) => {
        clearTimeout(relogio);
        entrou = true;
        presa = !trava; // com ifAvailable, vem sem a trava se ela ainda está ocupada
        return fazer();
      });
    } catch (erro) {
      if (entrou) throw erro;
      presa = true;
      return fazer();
    }
  }
  return { trocando, semTrocaEmAndamento: () => trocando(() => {}) };
}
const ESPERA_MAX_TROCA_MS = 15_000;

/** Quantas vezes o mesmo pedido é refeito antes de desistir e ir ao login. */
const MAX_REPETICOES = 2;

/**
 * O `fetch` do cliente Supabase com o tratamento da recusa da guarda. As outras respostas (inclusive o 403 comum de
 * RLS) passam como vieram.
 *
 * Trocar a senha ou de empresa encerra a sessão antiga e aplica uma nova no navegador: um pedido que já estava a
 * caminho chega ao banco com o token antigo. Por isso a recusa espera a troca terminar e olha a sessão que ficou:
 *   - a mesma do pedido: o acesso acabou mesmo, vai ao login;
 *   - outra, da mesma pessoa: refaz o pedido com ela (a guarda recusa ANTES de executar, então nada sai em dobro).
 *     Gravação só se a empresa também é a mesma: a tela que pediu ainda era da outra;
 *   - outra pessoa: não refaz;
 *   - nenhuma: houve logout, e quem cuida é o SIGNED_OUT (deveIrParaLogin).
 * Quem pediu recebe a recusa com um texto que se lê, no lugar do código.
 *
 * @param {{ buscar: typeof fetch, tokenAtual: () => Promise<string|undefined>,
 *   semTrocaEmAndamento: () => Promise<void>, aoPerderAcesso: (codigoAviso: string) => void }} deps
 */
export function criarFetchComGuarda({ buscar, tokenAtual, semTrocaEmAndamento, aoPerderAcesso }) {
  /** O corpo da recusa da guarda, ou null. A contagem (HEAD) vem sem corpo: pergunta de novo com um GET. */
  async function lerRecusa(resposta, entrada, opcoes) {
    if (resposta.status !== 403) return null;
    const lida =
      opcoes?.method === "HEAD"
        ? await buscar(entrada, { ...opcoes, method: "GET" })
        : resposta.clone();
    const corpo = await lida.json().catch(() => null);
    return ehRecusaDeAcesso(lida.status, corpo) ? corpo : null;
  }

  return async function buscarComGuarda(entrada, opcoes) {
    let pedido = opcoes;
    for (let vez = 0; ; vez++) {
      const resposta = await buscar(entrada, pedido);
      const recusa = await lerRecusa(resposta, entrada, pedido);
      if (!recusa) return resposta;
      const recusar = (texto) =>
        new Response(JSON.stringify({ ...recusa, message: texto }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });

      await semTrocaEmAndamento();
      const cabecalhos = new Headers(pedido?.headers);
      const recusado = dadosDoToken(cabecalhos.get("Authorization"));
      const token = await tokenAtual();
      const atual = dadosDoToken(token);
      if (!token || atual.sessao === recusado.sessao || vez === MAX_REPETICOES) {
        const codigo =
          recusa.details === "SESSAO_ENCERRADA" ? "sessao_terminou" : "acesso_desativado";
        if (token) aoPerderAcesso(codigo);
        return recusar(AVISOS[codigo]);
      }
      const soLeitura = ["GET", "HEAD"].includes(pedido?.method ?? "GET");
      const mesmaEmpresa = atual.empresa === recusado.empresa;
      if (atual.pessoa !== recusado.pessoa || !(soLeitura || mesmaEmpresa)) {
        return recusar(AVISO_NAO_FEITO);
      }
      cabecalhos.set("Authorization", `Bearer ${token}`);
      pedido = { ...pedido, headers: cabecalhos };
    }
  };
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

/** Quanto se espera o `signOut` local antes de ir ao login mesmo assim (rede travada). */
export const ESPERA_MAX_ENCERRAR_MS = 3000;

/**
 * A sequência "encerra a sessão local, grava o aviso, substitui a página",
 * uma vez só (várias requisições em voo recebem a recusa juntas, e o
 * SIGNED_OUT do próprio encerramento não pode disparar de novo). Antes de tudo
 * limpa a identidade da tela. O login é página pública: lá nada disto age de
 * novo, então não há laço. As dependências são injetadas (o sigoClient passa o
 * sessionStorage, o encerrarSessao e o location.replace).
 *
 * @param {{ armazenamento?: Storage|null, encerrar: () => Promise<void>,
 *   irPara: (url: string) => void, esperar?: (ms: number) => Promise<void> }} deps
 * @returns {{ levar: (codigoAviso: string, encerrarAntes: boolean) => Promise<void>,
 *   emAndamento: () => boolean }}
 */
export function criarLevarAoLogin({ armazenamento, encerrar, irPara, esperar }) {
  const aguardar = esperar ?? ((ms) => new Promise((ok) => setTimeout(ok, ms)));
  let emAndamento = false;
  async function levar(codigoAviso, encerrarAntes) {
    if (emAndamento) return;
    emAndamento = true;
    try {
      armazenamento?.removeItem("custom_auth");
      armazenamento?.removeItem("empresa_ativa");
    } catch {
      /* ok */
    }
    if (encerrarAntes) {
      try {
        await Promise.race([Promise.resolve().then(encerrar), aguardar(ESPERA_MAX_ENCERRAR_MS)]);
      } catch {
        /* signOut falhou: segue para o login do mesmo jeito */
      }
    }
    // O aviso só agora, colado no replace: durante o signOut (rede) o Layout já
    // pode ter navegado pelo React Router para o login, que lê e APAGA o aviso;
    // gravado antes, a recarga abriria o login sem mensagem (E2A-I1).
    guardarAvisoDoLogin(armazenamento, codigoAviso);
    irPara("/EntrarSistema");
  }
  return { levar, emAndamento: () => emAndamento };
}
