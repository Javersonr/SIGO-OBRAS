/**
 * Ações da página de envio de arquivos do conector do Claude (/EnviarArquivos?link=<id>), chamadas
 * pela SPA com a sessão do usuário (mesma entrada das ações da tela do mcp-oauth).
 *
 *   link_envio      {link_id} → o link, a empresa, o alvo e uma vaga por arquivo esperado, com o
 *                   token de upload assinado gerado na hora (só para os que faltam);
 *   concluir_envio  {link_id, aceitar_parcial?} → registrarEnvio (a mesma rotina do Claude Code).
 *
 * Quem autoriza é o LINK (`acaoAbreSoComLink`, em envio-regras.ts, explica por quê), com ou sem
 * sessão. O que se confere a cada chamada é o DONO dele, quem o gerou: conexão do conector não
 * revogada (nem pela troca de senha), usuário e vínculo ativos, empresa com o conector e a permissão
 * do alvo. Quem perdeu o acesso perde os links na hora, e a sessão de outra pessoa no navegador não
 * atrapalha. O registro entra em nome do dono; sem a sessão dele, a nota do histórico diz "(sem
 * login)", a auditoria marca `sem_login`, e um link usado ou vencido só devolve a situação.
 *
 * O upload não depende da empresa ativa da sessão (vai por URL assinada); só a gravação do texto,
 * feita depois pela tela, passa pela RLS — sem sessão ela não acontece e a página manda usar o
 * "Preparar para o Claude" na aba Arquivos. Importável no Node (sem Deno.*): o index.ts liga a rede.
 */
import { fail, ok } from "../_shared/cors.ts";
import {
  negacaoDoDono,
  type EmpresaConector,
  type EntradaDono,
  type Vinculo,
} from "../_shared/conector/acesso.ts";
import {
  camadaDaEmpresa,
  type Admin,
  type CamadaEmpresa,
  type StorageConector,
} from "../_shared/conector/camada-empresa.ts";
import { uuidOuNull } from "../_shared/conector/entrada.ts";
import { marcaDoEnvioDireto } from "../_shared/conector/envio-direto.ts";
import {
  atendeExigencia,
  exigenciaDoAlvo,
  rotuloExigencia,
} from "../_shared/conector/permissoes-ferramentas.ts";
import { situacaoDoLink, type AlvoEnvio } from "../_shared/conector/envio-regras.ts";
import {
  arquivosDoLink,
  ErroEnvio,
  lerLinkPorId,
  registrarEnvio,
  type CodigoErroEnvio,
} from "../_shared/conector/envio.ts";

type Obj = Record<string, unknown>;

/** Usuário da sessão da SPA (mcp-oauth/index.ts → usuarioDaSessao). */
export interface UsuarioTela {
  id: string;
  email: string;
  nome: string;
  senhaProvisoria: boolean;
  senhaAlteradaEm: string | null;
}

const STATUS_DO_ERRO: Record<CodigoErroEnvio, number> = {
  alvo_nao_encontrado: 404,
  nao_encontrado: 404,
  outro_usuario: 403,
  sem_permissao: 403,
  link_expirado: 409,
  link_usado: 409,
  faltam_arquivos: 409,
  arquivos_invalidos: 409,
  ja_virou_obra: 409,
};

/** Uma frase só para todos os motivos: a página é aberta sem login e não conta o que mudou. */
const MSG_DONO_SEM_ACESSO =
  "Este link não vale mais: quem o gerou não está com acesso ao conector do SIGO. Peça um link novo.";

interface Dono {
  id: string;
  email: string;
  nome: string;
}

interface LinkDaPagina {
  link: Obj;
  alvo: AlvoEnvio;
  db: CamadaEmpresa;
  dono: Dono;
  empresaNome: string;
}

/** O link existe e o dono dele ainda tem acesso agora (ver o cabeçalho); senão, a recusa pronta. */
async function linkDaPagina(body: Obj, admin: Admin): Promise<LinkDaPagina | Response> {
  const linkId = uuidOuNull(body.link_id);
  const link = linkId ? await lerLinkPorId(admin, linkId) : null;
  // o estado de um envio direto (enviar_arquivo) não é um link de página
  if (!link || marcaDoEnvioDireto(link.arquivos)) return fail("Link não encontrado", 404);
  const semAcesso = () => fail(MSG_DONO_SEM_ACESSO, 403, { codigo: "dono_sem_acesso" });
  const [autorizacao, usuario, empresa] = await Promise.all([
    admin
      .from("conector_autorizacao")
      .select("id, usuario_email, criado_em, revogado_em")
      .eq("id", link.autorizacao_id)
      .maybeSingle(),
    admin
      .from("usuario_custom")
      .select("id, email, nome_completo, ativo, deleted_at, senha_alterada_em")
      .eq("id", link.usuario_custom_id)
      .maybeSingle(),
    admin
      .from("empresa")
      .select("id, nome, nome_fantasia, ativo, deleted_at, conector_claude")
      .eq("id", link.empresa_id)
      .maybeSingle(),
  ]);
  // falha do banco nunca vira negação (withCors → 500)
  for (const r of [autorizacao, usuario, empresa]) if (r.error) throw new Error(r.error.message);
  if (!autorizacao.data || !usuario.data) return semAcesso();
  const vinculo = await admin
    .from("usuario_empresa")
    .select("id, perfil, is_owner, permissoes, ativo, deleted_at")
    .eq("usuario_email", String(usuario.data.email).toLowerCase())
    .eq("empresa_id", link.empresa_id)
    .eq("ativo", true)
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (vinculo.error) throw new Error(vinculo.error.message);
  const negado = negacaoDoDono({
    autorizacao: autorizacao.data as EntradaDono["autorizacao"],
    usuario: usuario.data as EntradaDono["usuario"],
    vinculo: vinculo.data as Vinculo | null,
    empresa: empresa.data as EmpresaConector | null,
  });
  if (negado) return semAcesso();
  const alvo = link.alvo as AlvoEnvio;
  const exigencia = exigenciaDoAlvo(alvo);
  if (!atendeExigencia(vinculo.data as Vinculo, exigencia)) {
    return fail(
      `Quem gerou este link não tem a permissão ${rotuloExigencia(exigencia)} no SIGO.`,
      403,
      { codigo: "sem_permissao" }
    );
  }
  const email = String(usuario.data.email).toLowerCase();
  return {
    link,
    alvo,
    db: camadaDaEmpresa(admin, String(link.empresa_id)),
    dono: {
      id: String(usuario.data.id),
      email,
      nome: String(usuario.data.nome_completo ?? "").trim() || email,
    },
    empresaNome: String(empresa.data?.nome_fantasia || empresa.data?.nome || ""),
  };
}

async function existeNoStorage(
  storage: StorageConector,
  bucket: string,
  caminho: string
): Promise<boolean> {
  const corte = caminho.lastIndexOf("/");
  const nome = caminho.slice(corte + 1);
  const { data, error } = await storage
    .from(bucket)
    .list(caminho.slice(0, corte), { search: nome, limit: 1 });
  if (error) throw new Error(error.message);
  return (data ?? []).some((o) => o.name === nome);
}

export async function acaoLinkEnvio(
  body: Obj,
  uc: UsuarioTela | null,
  admin: Admin,
  agora: Date = new Date()
): Promise<Response> {
  const r = await linkDaPagina(body, admin);
  if (r instanceof Response) return r;
  const { link, alvo, db, dono, empresaNome } = r;
  const situacao = situacaoDoLink(link as { expira_em: string; usado_em: string | null }, agora);
  // Link usado ou vencido não serve para mais nada: sem a sessão do dono, só a situação
  if (situacao !== "pendente" && uc?.id !== dono.id) {
    return ok({
      link_id: link.id,
      empresa: { id: null, nome: "" },
      alvo,
      alvo_nome: null,
      situacao,
      expira_em: link.expira_em,
      arquivos: [],
    });
  }
  const bucket = String(link.bucket);
  const storage: StorageConector = admin.storage;
  const doAlvo =
    alvo === "oportunidade"
      ? await db.porId<{ nome: string | null }>(
          "oportunidade",
          String(link.oportunidade_id),
          "id, nome"
        )
      : await db.porId<{ numero: string | null; objeto: string | null }>(
          "acervo_atestado",
          String(link.atestado_id),
          "id, numero, objeto"
        );
  const alvoNome =
    alvo === "oportunidade"
      ? ((doAlvo as { nome: string | null } | null)?.nome ?? null)
      : (() => {
          const at = doAlvo as { numero: string | null; objeto: string | null } | null;
          if (!at) return null;
          return at.numero ? `CAT/Atestado ${at.numero}` : at.objeto;
        })();
  const registrados = (Array.isArray(link.registrados) ? link.registrados : []) as Obj[];
  const arquivos = [];
  for (const a of arquivosDoLink(link.arquivos)) {
    let enviado = registrados.some((x) => x.indice === a.indice);
    let upload: { bucket: string; path: string; token: string } | null = null;
    if (situacao === "pendente" && !enviado) {
      enviado = await existeNoStorage(storage, bucket, a.caminho);
      if (!enviado) {
        const { data, error } = await storage.from(bucket).createSignedUploadUrl(a.caminho);
        if (error || !data) throw new Error(error?.message ?? "URL de envio sem resposta");
        upload = { bucket, path: data.path, token: data.token };
      }
    }
    arquivos.push({
      indice: a.indice,
      nome: a.nome,
      tipo: a.tipo,
      categoria: a.categoria,
      pasta: a.pasta,
      enviado,
      upload,
    });
  }
  return ok({
    link_id: link.id,
    empresa: { id: link.empresa_id, nome: empresaNome },
    alvo,
    alvo_nome: alvoNome,
    situacao,
    expira_em: link.expira_em,
    arquivos,
  });
}

export async function acaoConcluirEnvio(
  body: Obj,
  uc: UsuarioTela | null,
  admin: Admin,
  fetchFn: typeof fetch = fetch,
  agora: Date = new Date(),
  auditar: (linha: Obj) => Promise<void> = async () => {}
): Promise<Response> {
  const r = await linkDaPagina(body, admin);
  if (r instanceof Response) return r;
  const { link, db, dono } = r;
  const semLogin = uc?.id !== dono.id;
  try {
    const resultado = await registrarEnvio(db, admin.storage, {
      linkId: String(link.id),
      origem: "pagina",
      autorizacaoId: null,
      usuarioCustomId: dono.id,
      usuarioNome: dono.nome,
      aceitarParcial: body.aceitar_parcial === true,
      agora,
      fetchFn,
      semLogin,
    });
    await auditar({
      empresa_id: link.empresa_id,
      usuario_email: dono.email,
      autorizacao_id: link.autorizacao_id,
      cliente: "Página de envio",
      ferramenta: "concluir_envio",
      alvo: resultado.alvo_id,
      motivo: semLogin ? "sem_login" : null,
    });
    return ok(resultado);
  } catch (e) {
    if (!(e instanceof ErroEnvio)) throw e;
    return fail(e.message, STATUS_DO_ERRO[e.codigo], { codigo: e.codigo, ...(e.detalhes ?? {}) });
  }
}
