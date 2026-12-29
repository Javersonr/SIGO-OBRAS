/**
 * login-custom — autentica usuário admin/staff via email + senha
 *
 * Fluxo:
 *   1. Recebe { email, senha, empresa_id? }
 *   2. Busca usuario_custom WHERE lower(email) = lower(?) AND ativo = true AND deleted_at IS NULL
 *   3. Valida senha (bcrypt ou SHA-256 legado com rehash transparente)
 *   4. Resolve vínculos com empresa via usuario_empresa
 *      - Se 1 empresa apenas → retorna usuario completo
 *      - Se múltiplas e empresa_id não foi passado → retorna lista para o
 *        frontend escolher
 *      - Se empresa_id foi passado → valida e retorna usuario com essa empresa
 *   5. Retorna { success, usuario, multiplas_empresas?, empresas?, usuario_base? }
 *
 * Proteções: limite de tentativas por IP, por par e-mail + rede e por e-mail
 * (_shared/limite-tentativas, 429 igual p/ e-mail cadastrado ou não) e bcrypt
 * fictício quando o usuário não existe/está inativo — resposta e tempo iguais
 * aos de senha errada.
 *
 * Senha provisória (C-09): senha certa + senha_provisoria ⇒ NÃO há sessão nem
 * dados de empresa; a resposta traz `troca_obrigatoria` e um `token_troca` de
 * 15 min para o alterar-senha (regras.ts).
 *
 * Sessão: a senha NÃO vai para o Supabase Auth (auth-bridge, Lote 3). Sessões
 * na mesma empresa convivem; entrar em empresa diferente da gravada no
 * app_metadata derruba as outras sessões do usuário.
 *
 * Compatível com a forma de resposta esperada pelo frontend atual
 * (sessionStorage 'custom_auth'). JWT real será adicionado na Phase 4.
 */

import { createAdminClient } from "../_shared/supabase-admin.ts";
import { verifyPassword, hashPassword, verificarSenhaFicticia } from "../_shared/passwords.ts";
import { preflightResponse, ok, fail, withCors } from "../_shared/cors.ts";
import { montarSessao } from "../_shared/auth-bridge.ts";
import { ehLimiteDoAuth } from "../_shared/sessoes-auth.ts";
import { ehPerfilCliente } from "../_shared/perfis.ts";
import { signPortalToken, type PortalTokenPayload } from "../_shared/portal-token.ts";
import {
  cargaDoTokenTroca,
  exigeTrocaDeSenha,
  impressaoDoHash,
  respostaTrocaObrigatoria,
  VALIDADE_TOKEN_TROCA_SEG,
} from "./regras.ts";
import { mapaLogosAssinados } from "../_shared/logos-assinados.ts";
import {
  consumirTentativa,
  ipDaRequisicao,
  liberarTentativas,
  MSG_MUITAS_TENTATIVAS,
} from "../_shared/limite-tentativas.ts";

// A cada 15 min: 30 por IP; 8 por par e-mail + rede; 50 por e-mail no total.
// Login certo devolve a do IP (escritório inteiro atrás de um NAT) e a do
// e-mail, e zera a do par. O bloqueio fino é o do PAR: um terceiro errando a
// senha de alguém tranca só o par dele, não a conta da vítima (C-05). O teto
// geral da conta segura a força bruta distribuída. Barrado no par, o pedido
// não soma na conta (consumo em duas fases), então cada endereço põe no máximo
// 8 erros por janela no teto geral. Resíduo assumido: com 7 endereços
// diferentes (7 × 8 = 56 > 50; IPv6 conta por /64) o atacante ainda tranca a
// conta por até 15 min.
const JANELA_SEG = 15 * 60;
const MAX_POR_IP = 30;
const MAX_POR_PAR = 8;
const MAX_POR_CONTA = 50;

// O Auth recusou a emissão da sessão por limite (HTTP 429).
const MSG_AUTH_OCUPADO =
  "O servidor de login está recebendo muitos acessos agora. Tente de novo em instantes.";

/** Sinal interno: o GoTrue respondeu 429 ao montar a sessão. */
class AuthOcupado extends Error {}

/**
 * Resolve a credencial pós-login:
 *  - perfil "Cliente" (usuário EXTERNO do portal): NÃO recebe sessão Supabase
 *    Auth (uma sessão tenant-wide o deixaria ler todo o financeiro da empresa).
 *    Recebe um `portal_token` (HMAC) escopado à oportunidade/projeto do vínculo.
 *  - demais perfis (staff): recebem a sessão real do Supabase Auth.
 */
// deno-lint-ignore no-explicit-any
async function resolverCredencial(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  // deno-lint-ignore no-explicit-any
  usuario: any,
  // deno-lint-ignore no-explicit-any
  vinc: any,
  // deno-lint-ignore no-explicit-any
  empresa: any
): Promise<{ session: unknown; portal_token: string | null }> {
  if (ehPerfilCliente(vinc?.perfil)) {
    let portal_token: string | null = null;
    try {
      portal_token = await signPortalToken({
        scope: "cliente",
        empresa_id: empresa.id,
        oportunidade_id: vinc.projeto_id,
        email: usuario.email,
      });
    } catch (e) {
      console.error("[login-custom] portal_token (cliente) falhou:", (e as Error)?.message);
    }
    return { session: null, portal_token };
  }
  const session = await gerarSessao(supabase, usuario, empresa.id, vinc.perfil);
  return { session, portal_token: null };
}

/**
 * Gera a sessão real do Supabase Auth (best-effort). Se a ponte falhar, o login
 * segue funcionando como antes (sem sessão) — Etapa 1 não pode quebrar o login.
 * Exceção: 429 do Auth vira AuthOcupado, para o usuário ler "tente de novo"
 * em vez de entrar sem sessão.
 */
// deno-lint-ignore no-explicit-any
async function gerarSessao(supabase: any, usuario: any, empresa_id: string, perfil: string) {
  try {
    return await montarSessao(supabase, {
      email: usuario.email,
      usuarioCustomId: usuario.id,
      authUserId: usuario.auth_user_id,
      empresa_id,
      perfil,
      is_super_admin: !!usuario.is_super_admin,
    });
  } catch (e) {
    if (ehLimiteDoAuth(e)) {
      console.error("[login-custom] Auth recusou por limite (429):", (e as Error)?.message);
      throw new AuthOcupado();
    }
    console.error("[login-custom] auth-bridge falhou (segue sem sessão):", (e as Error)?.message);
    return null;
  }
}

interface LoginBody {
  email?: string;
  senha?: string;
  empresa_id?: string;
}

Deno.serve(
  withCors(async (req) => {
    try {
      return await tratarLogin(req);
    } catch (e) {
      if (e instanceof AuthOcupado) return fail(MSG_AUTH_OCUPADO, 429);
      throw e;
    }
  })
);

async function tratarLogin(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return preflightResponse();
  if (req.method !== "POST") return fail("Método não permitido", 405);

  let body: LoginBody;
  try {
    body = await req.json();
  } catch {
    return fail("Payload inválido", 400);
  }

  const email = (body.email ?? "").trim().toLowerCase();
  const senha = body.senha ?? "";
  const empresaIdEscolhida = body.empresa_id;

  if (!email || !senha) return fail("Email e senha são obrigatórios", 400);

  const supabase = createAdminClient();

  // 0. Limite de tentativas — consumido ANTES de conferir a senha (rajada
  // paralela não passa do teto). Conta também e-mail não cadastrado, então o
  // 429 não revela quem existe.
  const limite = await consumirTentativa(supabase, "login", JANELA_SEG, [
    { tipo: "ip", valor: ipDaRequisicao(req), max: MAX_POR_IP },
    { tipo: "par", valor: email, max: MAX_POR_PAR },
    { tipo: "conta", valor: email, max: MAX_POR_CONTA, aoAcertar: "devolver" },
  ]);
  if (!limite.permitido) return fail(MSG_MUITAS_TENTATIVAS, 429);

  // 1. Buscar usuário
  const { data: usuario, error: userErr } = await supabase
    .from("usuario_custom")
    .select(
      "id, email, senha_hash, senha_provisoria, nome_completo, empresa_id, is_super_admin, ativo, deleted_at, auth_user_id"
    )
    .eq("email", email)
    .is("deleted_at", null)
    .maybeSingle();

  if (userErr) {
    console.error("Erro consultando usuario_custom:", userErr);
    return fail("Erro interno", 500);
  }

  if (!usuario || !usuario.ativo) {
    // Mensagem E tempo iguais aos de senha errada: não vaza se o email existe
    await verificarSenhaFicticia(senha);
    return fail("Credenciais inválidas", 401);
  }

  // 2. Validar senha
  const { ok: senhaOk, needsRehash } = await verifyPassword(senha, usuario.senha_hash);
  if (!senhaOk) return fail("Credenciais inválidas", 401);
  await liberarTentativas(supabase, limite);

  // Rehash transparente: se era SHA-256 legado, regrava como bcrypt. NÃO mexe
  // em senha_provisoria: a marca de troca obrigatória (ex.: senha padrão
  // herdada do Base44) tem que sobreviver ao rehash até o usuário trocar.
  // `usuario.senha_hash` acompanha o que ficou no banco: o token de troca leva
  // a impressão dele, e o alterar-senha compara com o banco.
  if (needsRehash) {
    const senha_hash = await hashPassword(senha);
    const { data: gravados, error: rehashErr } = await supabase
      .from("usuario_custom")
      .update({ senha_hash })
      .eq("id", usuario.id)
      .eq("senha_hash", usuario.senha_hash)
      .select("id");
    if (gravados?.length) {
      usuario.senha_hash = senha_hash;
    } else if (!rehashErr) {
      // Trocada neste instante: por outro login (a mesma senha, já regravada) ou
      // por alguém que definiu outra. Vale a que está lá.
      const { data: agora } = await supabase
        .from("usuario_custom")
        .select("senha_hash, senha_provisoria")
        .eq("id", usuario.id)
        .maybeSingle();
      if (!agora || !(await verifyPassword(senha, agora.senha_hash)).ok) {
        return fail("Credenciais inválidas", 401);
      }
      Object.assign(usuario, agora);
    }
  }

  // Senha provisória (qualquer perfil) NÃO entra: sem conta-espelho, sem
  // sessão, sem token de portal e sem dados de empresa/vínculo (C-09). Só o
  // token curto para o alterar-senha; o site pede a senha nova e entra de novo.
  // O limitador já foi liberado acima (a senha estava certa).
  if (exigeTrocaDeSenha(usuario)) {
    let token_troca: string;
    try {
      const carga = cargaDoTokenTroca(usuario.id, await impressaoDoHash(usuario.senha_hash));
      token_troca = await signPortalToken(
        carga as unknown as PortalTokenPayload,
        VALIDADE_TOKEN_TROCA_SEG
      );
    } catch (e) {
      console.error("[login-custom] token de troca falhou:", (e as Error)?.message);
      return fail("Erro interno", 500);
    }
    return ok(respostaTrocaObrigatoria(usuario, token_troca));
  }

  // 3. Resolver vínculos com empresas via usuario_empresa
  const { data: vinculos, error: vincErr } = await supabase
    .from("usuario_empresa")
    .select(
      "id, empresa_id, grupo_id, perfil, is_owner, nome_completo, projeto_id, projeto_nome, ativo, deleted_at"
    )
    .eq("usuario_email", email)
    .is("deleted_at", null)
    .eq("ativo", true);

  if (vincErr) {
    console.error("Erro consultando usuario_empresa:", vincErr);
    return fail("Erro interno", 500);
  }

  // Super admin sem vínculo: cria sessão na empresa_id do usuario_custom direto
  if ((!vinculos || vinculos.length === 0) && usuario.is_super_admin) {
    const session = await gerarSessao(supabase, usuario, usuario.empresa_id, "Admin");
    return ok({
      usuario: {
        id: usuario.id,
        email: usuario.email,
        nome_completo: usuario.nome_completo,
        empresa_id: usuario.empresa_id,
        perfil: "Admin",
        is_super_admin: true,
        must_change_password: usuario.senha_provisoria,
      },
      session,
    });
  }

  if (!vinculos || vinculos.length === 0) {
    return fail("Usuário sem vínculo ativo em nenhuma empresa", 403);
  }

  // 4. Carrega dados das empresas vinculadas
  const empresaIds = vinculos.map((v) => v.empresa_id);
  const { data: empresas } = await supabase
    .from("empresa")
    .select(
      "id, nome, nome_fantasia, razao_social, cnpj, logo_url, tema_cores, is_holding, grupo_id, ativo"
    )
    .in("id", empresaIds)
    .eq("ativo", true);

  const empresasAtivas = (empresas ?? []).filter((e) => e.ativo);

  if (empresasAtivas.length === 0) {
    return fail("Nenhuma empresa ativa vinculada ao usuário", 403);
  }

  // 5. Caso 1: empresa_id veio na chamada — valida e retorna
  if (empresaIdEscolhida) {
    const empresa = empresasAtivas.find((e) => e.id === empresaIdEscolhida);
    const vinc = vinculos.find((v) => v.empresa_id === empresaIdEscolhida);
    if (!empresa || !vinc) {
      return fail("Empresa escolhida não está vinculada ao usuário", 403);
    }
    const { session, portal_token } = await resolverCredencial(supabase, usuario, vinc, empresa);
    return ok({
      usuario: { ...buildUsuarioResponse(usuario, vinc, empresa), portal_token },
      session,
      logos_assinados: await mapaLogosAssinados(supabase, [
        { id: empresa.id, logo_url: empresa.logo_url, empresasPermitidas: [empresa.id] },
      ]),
    });
  }

  // 6. Caso 2: 1 empresa só — retorna direto
  if (empresasAtivas.length === 1) {
    const empresa = empresasAtivas[0];
    const vinc = vinculos.find((v) => v.empresa_id === empresa.id)!;
    const { session, portal_token } = await resolverCredencial(supabase, usuario, vinc, empresa);
    return ok({
      usuario: { ...buildUsuarioResponse(usuario, vinc, empresa), portal_token },
      session,
      logos_assinados: await mapaLogosAssinados(supabase, [
        { id: empresa.id, logo_url: empresa.logo_url, empresasPermitidas: [empresa.id] },
      ]),
    });
  }

  // 7. Caso 3: múltiplas empresas — devolve lista pro frontend escolher
  const gruposIds = [...new Set(vinculos.map((v) => v.grupo_id).filter(Boolean))];
  let grupos: { id: string; nome: string; logo_url?: string | null }[] = [];
  if (gruposIds.length > 0) {
    const { data: gruposData } = await supabase
      .from("grupo_empresarial")
      .select("id, nome, logo_url")
      .in("id", gruposIds);
    grupos = gruposData ?? [];
  }

  // Tela de escolha roda SEM sessão: logos já assinados, num mapa por id
  // (empresa ou grupo). Logo de grupo só se estiver na pasta de uma empresa
  // ativa do próprio grupo.
  const logos_assinados = await mapaLogosAssinados(supabase, [
    ...empresasAtivas.map((e) => ({
      id: e.id,
      logo_url: e.logo_url,
      empresasPermitidas: [e.id],
    })),
    ...grupos.map((g) => ({
      id: g.id,
      logo_url: g.logo_url,
      empresasPermitidas: empresasAtivas.filter((e) => e.grupo_id === g.id).map((e) => e.id),
    })),
  ]);

  return ok({
    logos_assinados,
    multiplas_empresas: true,
    empresas: empresasAtivas.map((e) => ({
      ...e,
      perfil: vinculos.find((v) => v.empresa_id === e.id)?.perfil ?? "Operador",
    })),
    grupos,
    usuario_base: {
      id: usuario.id,
      email: usuario.email,
      nome_completo: usuario.nome_completo,
      is_super_admin: usuario.is_super_admin,
      must_change_password: usuario.senha_provisoria,
    },
  });
}

function buildUsuarioResponse(
  // deno-lint-ignore no-explicit-any
  usuario: any,
  // deno-lint-ignore no-explicit-any
  vinculo: any,
  // deno-lint-ignore no-explicit-any
  empresa: any
) {
  return {
    id: usuario.id,
    email: usuario.email,
    nome_completo: usuario.nome_completo,
    empresa_id: empresa.id,
    empresa_nome: empresa.nome,
    empresa: empresa,
    perfil: vinculo.perfil,
    is_owner: vinculo.is_owner,
    is_super_admin: usuario.is_super_admin,
    grupo_id: vinculo.grupo_id,
    must_change_password: usuario.senha_provisoria,
  };
}
