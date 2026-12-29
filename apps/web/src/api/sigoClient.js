/**
 * sigoClient — cliente de backend do SIGO Obras (100% Supabase).
 *
 * Superfície (compatível com o código existente):
 *   sigo.entities.X.filter/list/get/create/update/delete  → @sigoobras/sdk
 *   sigo.functions.invoke(nome, payload)                  → Edge Functions
 *   sigo.auth.me() / .logout()                            → sessão custom
 *   sigo.integrations.Core.UploadFile / InvokeLLM         → Supabase / ia-processar
 *
 * O SDK legado (@base44/sdk) foi REMOVIDO em set/2026 — o backend Base44
 * está desativado desde a migração. Funções ainda não migradas retornam
 * erro claro em vez de falha silenciosa (antes: HTML do SPA com HTTP 200).
 */
import { createClient as createSupaClient } from "@sigoobras/sdk";
import { ehBase44 } from "@/lib/anexo-ref";
import {
  criarFetchComGuarda,
  criarLevarAoLogin,
  criarTravaDeTroca,
  deveIrParaLogin,
  temIdentidadeInterna,
} from "@/lib/acesso-desativado";
import { ehPaginaPublica, paginaDoCaminho } from "@/lib/paginas-publicas";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

// ---------------------------------------------------------------------------
// Acesso tirado pelo servidor (Lote 3, C-02): quem é desativado, vira "Cliente"
// ou perde o super admin cai NA HORA, com aviso, e volta ao login.
// ---------------------------------------------------------------------------
// Logout do próprio app em andamento (encerrarSessao): o SIGNED_OUT dele não é
// "sessão encerrada pelo servidor".
let saidaPeloApp = false;

/** Página atual é pública ou portal? Sem `window` (ou erro), não age: trata como pública. */
function paginaPublicaAgora() {
  try {
    return ehPaginaPublica(paginaDoCaminho(window.location.pathname));
  } catch {
    return true;
  }
}

function identidadeInternaNaAba() {
  try {
    return temIdentidadeInterna(sessionStorage.getItem("custom_auth"));
  } catch {
    return false;
  }
}

function armazenamentoDaAba() {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * Limpa a identidade da tela, encerra a sessão local do Supabase (na recusa da
 * guarda; no SIGNED_OUT ela já acabou; no máximo 3 s), deixa o aviso para a
 * página de login e vai para ela com recarga completa (zera o estado do React e
 * os pedidos em voo). Uma vez só. A ordem e o "uma vez" estão em
 * lib/acesso-desativado.js (criarLevarAoLogin), com teste.
 */
const saidaParaOLogin = criarLevarAoLogin({
  armazenamento: armazenamentoDaAba(),
  encerrar: () => encerrarSessao(),
  irPara: (url) => window.location.replace(url),
});
const levarAoLogin = saidaParaOLogin.levar;
const levandoAoLogin = () => saidaParaOLogin.emAndamento();

const travaDeTroca = criarTravaDeTroca(globalThis.navigator?.locks);

/**
 * `fetch` do cliente Supabase: o ponto único por onde passa toda chamada da Data API. Acesso perdido leva ao login,
 * menos em página pública e durante o logout do próprio app.
 */
const fetchComGuardaDeAcesso = criarFetchComGuarda({
  buscar: (entrada, opcoes) => fetch(entrada, opcoes),
  tokenAtual: async () => (await supabase.auth.getSession()).data.session?.access_token,
  semTrocaEmAndamento: travaDeTroca.semTrocaEmAndamento,
  aoPerderAcesso: (codigoAviso) => {
    if (!paginaPublicaAgora() && !saidaPeloApp) levarAoLogin(codigoAviso, true);
  },
});

const supa =
  supabaseUrl && supabaseAnonKey
    ? createSupaClient({ supabaseUrl, supabaseAnonKey, fetch: fetchComGuardaDeAcesso })
    : null;

if (!supa) {
  console.error("[sigoClient] VITE_SUPABASE_URL/ANON_KEY ausentes — backend indisponível");
}

// Sessão encerrada pelo servidor (o gatilho da 0182 apaga as sessões no Auth e
// o refresh falha) ou logout em outra aba deste navegador: o supabase-js emite
// SIGNED_OUT. O callback roda dentro do lock do Auth: aqui só se mexe em
// armazenamento e na URL, nunca no supabase.
supa?._supabase?.auth.onAuthStateChange((evento) => {
  if (
    deveIrParaLogin({
      evento,
      temIdentidade: identidadeInternaNaAba(),
      paginaPublica: paginaPublicaAgora(),
      logoutProprio: saidaPeloApp || levandoAoLogin(),
    })
  ) {
    levarAoLogin("sessao_terminou", false);
  }
});

// Funções migradas pra Edge Functions Supabase (camelCase → kebab-case)
const SUPABASE_FUNCTIONS_REWRITE = {
  loginCustom: "login-custom",
  alterarSenha: "alterar-senha",
  redefinirSenhaAdmin: "redefinir-senha-admin",
  // Usuários da empresa: listar, cadastrar (com senha), alterar e remover
  gerenciarUsuario: "gerenciar-usuario",
  trocarEmpresa: "trocar-empresa",
  // Recuperação de senha por código no WhatsApp
  recuperarSenha: "recuperar-senha",
  redefinirSenhaCodigo: "redefinir-senha-codigo",
  // Portais externos (service role, sem sessão Supabase Auth)
  portalFornecedorLogin: "portal-fornecedor-login",
  portalFornecedorCotacoes: "portal-fornecedor-cotacoes",
  portalFornecedorCotacao: "portal-fornecedor-cotacao",
  portalFornecedorOrcamento: "portal-fornecedor-orcamento",
  portalFornecedorResposta: "portal-fornecedor-resposta",
  // Senha do portal e links das cotações (a tela de Compras pede ao servidor)
  fornecedorAcesso: "fornecedor-acesso",
  portalClienteDados: "portal-cliente-dados",
  portalClienteAcao: "portal-cliente-acao",
  // Plataforma de IA + config do SaaS
  iaProcessar: "ia-processar",
  saasConfig: "saas-config",
  // Portal do Funcionário (treinamentos EAD) + login gerenciado pelo RH
  portalFuncionario: "portal-funcionario",
  funcionarioAcesso: "funcionario-acesso",
  validarCertificado: "validar-certificado",
  // Recibo de pagamento com quitação eletrônica do fornecedor
  reciboFornecedor: "recibo-fornecedor",
  // Disparo de WhatsApp pelo canal do SaaS (Evolution)
  enviarWhatsApp: "enviar-whatsapp",
  // Conector do Claude (MCP): tela de autorização e apps conectados
  mcpOauth: "mcp-oauth",
  // RH: envio do cadastro de funcionários ao Registre Ponto ("Sincronizar agora")
  registrepontoSync: "registreponto-sync",
  // Assinatura digital A1 dos PDFs (Configurações → Empresa e aba Arquivos da oportunidade)
  assinarPdf: "assinar-pdf",
  // A IA lê o arquivo anexado e preenche os campos (atestados e certidões da habilitação)
  lerDocumentoIa: "ler-documento-ia",
  // Contabilidade: busca de notas na Receita (consulta) e sugestão de nota por IA
  dfeConsultar: "dfe-consultar",
  contabilSugerirVinculo: "contabil-sugerir-vinculo",
  // Página do campo (/campo): checklist do caminhão no celular, sem usuário do SIGO
  portalCampo: "portal-campo",
};

/** Encerram a sessão atual no servidor e devolvem a nova: invokeFn a aplica antes de devolver a resposta. */
const TROCAM_DE_SESSAO = ["loginCustom", "alterarSenha", "trocarEmpresa"];

/**
 * @returns {Promise<{ data: object, error?: Error }>} nunca lança: erro vem em `data.success === false` e `data.error`.
 *   Nas funções de TROCAM_DE_SESSAO, `data.sessao_aplicada` diz se este navegador ficou com a sessão nova.
 */
async function invokeFn(nome, payload = {}) {
  if (!TROCAM_DE_SESSAO.includes(nome)) {
    await travaDeTroca.semTrocaEmAndamento(); // senão a função receberia a sessão que está sendo encerrada
    return chamarFuncao(nome, payload);
  }
  return travaDeTroca.trocando(async () => {
    const resposta = await chamarFuncao(nome, payload);
    const sessao_aplicada = await aplicarSessao(resposta.data);
    return { ...resposta, data: { ...resposta.data, sessao_aplicada } };
  });
}

async function chamarFuncao(nome, payload) {
  const supaName = SUPABASE_FUNCTIONS_REWRITE[nome];
  if (!supaName) {
    // Antes caía no Base44 morto e "resolvia" com o HTML do SPA.
    const msg = `Função "${nome}" ainda não migrada do Base44 — indisponível.`;
    console.warn("[sigoClient]", msg);
    return { data: { success: false, error: msg } };
  }
  if (!supa) return { data: { success: false, error: "Backend não configurado" } };
  try {
    const data = await supa.functions.invoke(supaName, payload);
    return { data };
  } catch (err) {
    // FunctionsHttpError: err.context é a Response — o motivo real (ex.:
    // "Credenciais inválidas") está no BODY.
    let msg = err?.message || "Erro na função";
    let extra = {};
    try {
      if (err?.context && typeof err.context.json === "function") {
        const body = await err.context.json();
        msg = body?.error || body?.message || msg;
        // campos extras do erro (ex.: `codigo` que o portal usa p/ pedir login)
        if (body && typeof body === "object") extra = body;
      }
    } catch {
      /* body não-JSON: mantém a mensagem genérica */
    }
    return { data: { ...extra, success: false, error: msg }, error: err };
  }
}

/**
 * Stub de `.subscribe()` por entidade: o SDK antigo tinha pubsub realtime e
 * alguns componentes ainda chamam `entities.X.subscribe(cb)`. Devolvemos
 * no-op que retorna função de unsubscribe até migrarmos pra supabase.channel.
 */
const NOOP_UNSUBSCRIBE = () => {};
const SUBSCRIBE_NOOP = () => NOOP_UNSUBSCRIBE;

function wrapEntitiesWithSubscribeStub(entities) {
  return new Proxy(entities, {
    get(target, prop) {
      const entity = target[prop];
      if (!entity || typeof entity !== "object") return entity;
      if (typeof entity.subscribe === "function") return entity;
      return new Proxy(entity, {
        get(t, p) {
          if (p === "subscribe") return SUBSCRIBE_NOOP;
          return t[p];
        },
      });
    },
  });
}

// ---------------------------------------------------------------------------
// auth — sessão custom do SIGO (sessionStorage 'custom_auth', setada no login)
// ---------------------------------------------------------------------------
function lerSessaoCustom() {
  try {
    const raw = sessionStorage.getItem("custom_auth");
    if (!raw) return null;
    const dados = JSON.parse(raw);
    const usuario = dados?.usuario || dados || null;
    if (!usuario?.email) return null;
    // O código antigo (Base44) usava user.full_name — mantém o alias.
    return { ...usuario, full_name: usuario.full_name || usuario.nome_completo || usuario.email };
  } catch {
    return null;
  }
}

const auth = {
  async me() {
    const usuario = lerSessaoCustom();
    if (!usuario) throw new Error("Sem sessão ativa");
    return usuario;
  },
  async logout() {
    try {
      sessionStorage.removeItem("custom_auth");
    } catch {
      /* ok */
    }
    await encerrarSessao();
  },
};

// ---------------------------------------------------------------------------
// integrations.Core
// ---------------------------------------------------------------------------
const Core = {
  UploadFile: (...args) => {
    if (!supa) throw new Error("Backend não configurado");
    return supa.integrations.Core.UploadFile(...args);
  },
  /**
   * InvokeLLM — mesma assinatura do SDK antigo:
   *   { prompt, response_json_schema?, file_urls? } → resultado (JSON ou texto)
   * Hoje roteia pro ia-processar (OpenAI, chave global do SaaS).
   */
  InvokeLLM: async ({ prompt, response_json_schema, file_urls } = {}) => {
    const { data } = await invokeFn("iaProcessar", {
      acao: "llm",
      prompt,
      json_schema: response_json_schema,
      file_refs: file_urls,
    });
    if (data?.success === false) throw new Error(data.error || "IA indisponível");
    return data?.resultado;
  },
  SendEmail: async () => {
    throw new Error("Envio de e-mail ainda não migrado do Base44 — indisponível.");
  },
};

const integrations = { Core };

// Export único: `sigo`. Todo o frontend usa isso.
export const sigo = {
  entities: supa ? wrapEntitiesWithSubscribeStub(supa.entities) : {},
  functions: { invoke: invokeFn },
  integrations,
  auth,
};

// Acesso direto ao supabase-js se precisar (escape hatch)
export const supabase = supa?._supabase ?? null;

/**
 * URL do NOSSO Storage gravada no banco (assinada, pública ou autenticada) →
 * referência "bucket/caminho". Uploads antigos gravavam a URL assinada, que
 * expira em 1h e depois responde {"error":"InvalidJWT"} — agora assinamos de
 * novo a partir do caminho. null = não é URL do nosso Storage.
 */
export function refDoStorage(url) {
  if (!url || typeof url !== "string" || !supabaseUrl) return null;
  if (!url.startsWith(supabaseUrl.replace(/\/+$/, "") + "/storage/v1/object/")) return null;
  const m = url.match(/\/storage\/v1\/object\/(?:sign|public|authenticated)\/([^/?#]+)\/([^?#]+)/);
  if (!m) return null;
  try {
    return `${m[1]}/${decodeURIComponent(m[2])}`;
  } catch {
    return `${m[1]}/${m[2]}`;
  }
}

/**
 * resolveStorageUrl — transforma uma referência de arquivo numa URL acessível.
 *
 * Buckets do Supabase são privados, então a URL de acesso é ASSINADA e expira.
 * Em vez de guardar a URL assinada (que morre em 1h) no banco, guardamos a
 * REFERÊNCIA estável "bucket/caminho/arquivo.ext" e geramos uma URL assinada
 * fresca toda vez que o anexo vai ser aberto.
 *
 * Compatível com o legado: URL assinada antiga do nosso Storage é re-assinada;
 * outra URL pronta (http/data/blob) volta como está (links externos). URL do
 * Base44 → null: a plataforma antiga apagou os arquivos (abriria um 404).
 *
 * @param {string} ref  "bucket/path" OU uma URL completa
 * @param {number} expiresIn  validade da URL assinada em segundos (default 1h)
 * @returns {Promise<string|null>}
 */
export async function resolveStorageUrl(ref, expiresIn = 3600) {
  if (!ref || typeof ref !== "string") return null;
  const doStorage = refDoStorage(ref);
  if (doStorage) ref = doStorage;
  else if (/^(https?:|data:|blob:)/i.test(ref)) return ehBase44(ref) ? null : ref; // URL externa pronta
  if (!supabase) return null;
  const slash = ref.indexOf("/");
  if (slash < 1) return null;
  const bucket = ref.slice(0, slash);
  const path = ref.slice(slash + 1);
  try {
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, expiresIn);
    if (error) {
      console.warn("[resolveStorageUrl] falhou:", error.message);
      return null;
    }
    return data?.signedUrl ?? null;
  } catch (e) {
    console.warn("[resolveStorageUrl] exceção:", e?.message);
    return null;
  }
}

/**
 * Aplica a sessão que veio do login, da senha nova ou da troca de empresa. A partir daí o supabase-js manda o token do
 * usuário em toda requisição, e a RLS responde pela empresa dele.
 *
 * Sem sessão na resposta (cliente externo, senha provisória, falha na emissão) não lança: quem chamou decide.
 *
 * @param {{ session?: { access_token: string, refresh_token: string }, needs_refresh?: boolean }} resposta
 *   needs_refresh: a sessão atual continua, com a empresa nova depois de renovada
 * @returns {Promise<boolean>} este navegador ficou com a sessão nova?
 */
async function aplicarSessao({ session, needs_refresh }) {
  if (!supabase || !(session || needs_refresh)) return false;
  const aplicar = async () => {
    try {
      const { error } = session
        ? await supabase.auth.setSession({
            access_token: session.access_token,
            refresh_token: session.refresh_token,
          })
        : await supabase.auth.refreshSession();
      return error;
    } catch (e) {
      return e;
    }
  };
  let erro = await aplicar();
  if (erro) {
    // setSession confere o token pela rede antes de gravar: uma piscada da internet deixaria a pessoa sem sessão
    await new Promise((ok) => setTimeout(ok, 1000));
    erro = await aplicar();
  }
  if (erro) console.warn("[sigoClient] a sessão nova não foi aplicada:", erro.message);
  return !erro;
}

/** A senha mudou, mas este navegador ficou sem a sessão nova: volta ao login, com o aviso. */
export const entrarComASenhaNova = () => levarAoLogin("senha_alterada", true);

/**
 * Encerra a sessão do Supabase Auth (logout). `scope: "local"` limpa só este
 * dispositivo/aba — não revoga as outras sessões do usuário. Best-effort.
 * Marca a saída como do próprio app: o SIGNED_OUT que ela gera nesta aba não
 * mostra o aviso de "sessão terminou" (nas outras abas mostra: é desejado).
 */
export async function encerrarSessao() {
  if (!supabase) return;
  saidaPeloApp = true;
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch (e) {
    console.warn("[sigoClient] encerrarSessao falhou (não-fatal):", e?.message);
  } finally {
    saidaPeloApp = false;
  }
}
