/**
 * registreponto-sync — envia ao Registre Ponto o cadastro de funcionários das empresas com a
 * integração ligada (migração 0180). O SIGO sempre inicia a chamada; a regra fica em
 * `_shared/registreponto/sync-nucleo.ts`.
 *
 * Duas entradas:
 *   - agendamento (pg_cron via pg_net, sem credencial e sem corpo útil): passa por todas as empresas
 *     ligadas, respeitando um intervalo mínimo por empresa. Como a função é pública, chamar de fora
 *     só adianta o que o agendamento faria; a resposta é só { success: true } (as contagens ficam no
 *     banco, por empresa, e saem pela RPC da tela).
 *   - usuário do SIGO ({ acao: "sincronizar" }, com o JWT da sessão): roda na hora, só a empresa
 *     ATIVA da sessão. Exige Segurança do Trabalho → RH → editar (super admin, Admin e dono passam).
 *
 * A chave do ponto vem do Vault (RPC integracao_registreponto_chave, só servidor). O endereço do
 * ponto é fixo no servidor (URL_PADRAO, ou o secret REGISTREPONTO_RH_SYNC_URL): nunca vem da tela,
 * para o cadastro não ser enviado a outro lugar.
 * Deploy: --no-verify-jwt.
 */
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { fail, ok, preflightResponse, withCors } from "../_shared/cors.ts";
import { usuarioDaRequisicao } from "../_shared/usuario-request.ts";
import { temPermissaoServidor, type Vinculo } from "../_shared/conector/acesso.ts";
import {
  URL_PADRAO,
  podeRodarAgora,
  sincronizarEmpresa,
  type FuncionarioSigo,
  type RespostaHttp,
  type ResultadoEmpresa,
  type VinculoAnterior,
} from "../_shared/registreponto/sync-nucleo.ts";

const ESTADO = "integracao_registreponto";
const VINCULOS = "integracao_registreponto_funcionario";
const PAGINA = 1000;
const MAX_EMPRESAS_POR_RODADA = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// deno-lint-ignore no-explicit-any
type Admin = any;

/** Lê a consulta inteira em páginas (o PostgREST corta em 1000 linhas). */
async function lerTudo<T>(
  pagina: (
    de: number,
    ate: number
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
) {
  const todos: T[] = [];
  for (let de = 0; de < 100_000; de += PAGINA) {
    const { data, error } = await pagina(de, de + PAGINA - 1);
    if (error) throw new Error(error.message);
    const linhas = (data ?? []) as T[];
    todos.push(...linhas);
    if (linhas.length < PAGINA) break;
  }
  return todos;
}

/** POST com tempo limite; a resposta que não for JSON vira corpo nulo (o núcleo trata). */
async function postar(
  url: string,
  cabecalhos: Record<string, string>,
  corpo: unknown
): Promise<RespostaHttp> {
  const resposta = await fetch(url, {
    method: "POST",
    headers: cabecalhos,
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(60_000),
  });
  return { status: resposta.status, corpo: await resposta.json().catch(() => null) };
}

/** Roda uma empresa e grava o resultado. Toda consulta é filtrada pela empresa (service role ignora a RLS). */
async function rodarEmpresa(
  admin: Admin,
  empresaId: string
): Promise<ResultadoEmpresa | { ok: false; erro: string }> {
  const { data: chave, error: erroChave } = await admin.rpc("integracao_registreponto_chave", {
    p_empresa_id: empresaId,
  });
  if (erroChave) throw new Error("chave: " + erroChave.message);
  if (!chave) return { ok: false, erro: "A integração com o Registre Ponto está desligada." };

  const { data: empresa, error: erroEmpresa } = await admin
    .from("empresa")
    .select("cnpj")
    .eq("id", empresaId)
    .maybeSingle();
  if (erroEmpresa) throw new Error("empresa: " + erroEmpresa.message);

  const funcionarios = await lerTudo<FuncionarioSigo>((de, ate) =>
    admin
      .from("funcionario")
      .select(
        "id, nome_completo, cpf, numero_registro, pis, funcao_nome, data_admissao, ativo, deleted_at"
      )
      .eq("empresa_id", empresaId)
      .order("id", { ascending: true })
      .range(de, ate)
  );
  const anteriores = await lerTudo<VinculoAnterior>((de, ate) =>
    admin
      .from(VINCULOS)
      .select("funcionario_id, resumo, resultado")
      .eq("empresa_id", empresaId)
      // "sem_dados" é só o aviso da tela (cadastro que não saiu daqui): não conta como envio anterior
      .neq("resultado", "sem_dados")
      .order("funcionario_id", { ascending: true })
      .range(de, ate)
  );

  const r = await sincronizarEmpresa(
    {
      url: (Deno.env.get("REGISTREPONTO_RH_SYNC_URL") ?? "").trim() || URL_PADRAO,
      chave,
      cnpj: empresa?.cnpj ?? "",
      funcionarios,
      anteriores,
    },
    { postar }
  );

  const agora = new Date().toISOString();
  // Quem não saiu daqui (sem CPF válido, sem nome, CPF repetido) fica registrado para a tela dizer quem é.
  // A lista é refeita a cada rodada: quem foi corrigido some dela.
  const { error: erroLimpeza } = await admin
    .from(VINCULOS)
    .delete()
    .eq("empresa_id", empresaId)
    .eq("resultado", "sem_dados");
  if (erroLimpeza) throw new Error("avisos: " + erroLimpeza.message);
  for (let i = 0; i < r.semDados.length; i += 500) {
    const { error } = await admin.from(VINCULOS).upsert(
      r.semDados.slice(i, i + 500).map((s) => ({
        funcionario_id: s.funcionario_id,
        empresa_id: empresaId,
        registreponto_id: null,
        resumo: "",
        resultado: "sem_dados",
        mensagem: s.motivo,
        enviado_em: agora,
      })),
      { onConflict: "funcionario_id" }
    );
    if (error) throw new Error("avisos: " + error.message);
  }
  for (let i = 0; i < r.vinculos.length; i += 500) {
    const { error } = await admin.from(VINCULOS).upsert(
      r.vinculos.slice(i, i + 500).map((v) => ({
        funcionario_id: v.funcionario_id,
        empresa_id: empresaId,
        registreponto_id:
          v.registreponto_id && UUID.test(v.registreponto_id) ? v.registreponto_id : null,
        resumo: v.resumo,
        resultado: v.resultado,
        mensagem: v.mensagem,
        enviado_em: agora,
      })),
      { onConflict: "funcionario_id" }
    );
    if (error) throw new Error("vínculos: " + error.message);
  }
  const { error: erroEstado } = await admin
    .from(ESTADO)
    .update({ ultimo_sync_em: agora, ultimo_resultado: r.contagens, ultimo_erro: r.erro })
    .eq("empresa_id", empresaId);
  if (erroEstado) throw new Error("estado: " + erroEstado.message);
  return r;
}

/** Erro inesperado de uma empresa: fica registrado nela, sem detalhe interno, e não derruba as outras. */
async function registrarFalha(admin: Admin, empresaId: string, e: unknown) {
  console.error("[registreponto-sync] falha na empresa", empresaId, (e as Error)?.message);
  await admin
    .from(ESTADO)
    .update({
      ultimo_sync_em: new Date().toISOString(),
      ultimo_erro: "Não foi possível sincronizar. Tente de novo em instantes.",
    })
    .eq("empresa_id", empresaId);
}

async function vinculoDoUsuario(
  admin: Admin,
  email: string,
  empresaId: string
): Promise<Vinculo | null> {
  const { data, error } = await admin
    .from("usuario_empresa")
    .select("perfil, is_owner, permissoes, ativo, deleted_at")
    .eq("usuario_email", email.toLowerCase())
    .eq("empresa_id", empresaId)
    .eq("ativo", true)
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("usuario_empresa: " + error.message);
  return data ?? null;
}

Deno.serve(
  withCors(async (req) => {
    if (req.method === "OPTIONS") return preflightResponse();
    if (req.method !== "POST") return fail("Método não permitido", 405);
    const admin = createAdminClient();

    // Sem Authorization: é o agendamento (ou alguém de fora, que só adianta o agendamento).
    if (!req.headers.get("authorization")) {
      const { data: ligadas, error } = await admin
        .from(ESTADO)
        .select("empresa_id, ultimo_sync_em")
        .eq("ativo", true)
        .order("ultimo_sync_em", { ascending: true, nullsFirst: true })
        .limit(MAX_EMPRESAS_POR_RODADA);
      if (error) throw new Error(error.message);
      const agora = new Date();
      for (const empresa of ligadas ?? []) {
        if (!podeRodarAgora(empresa.ultimo_sync_em, agora)) continue;
        try {
          await rodarEmpresa(admin, empresa.empresa_id);
        } catch (e) {
          await registrarFalha(admin, empresa.empresa_id, e);
        }
      }
      return ok({});
    }

    // Com Authorization: usuário do SIGO pedindo "Sincronizar agora" para a empresa ativa da sessão.
    const usuario = await usuarioDaRequisicao(req);
    if (!usuario) return fail("Sessão inválida", 401);
    const corpo = await req.json().catch(() => null);
    if (corpo?.acao !== "sincronizar") return fail("Ação desconhecida", 400);
    const empresaId = usuario.empresa_id;
    if (!empresaId) return fail("Selecione uma empresa", 400);
    if (!usuario.is_super_admin) {
      const vinculo = await vinculoDoUsuario(admin, usuario.email, empresaId);
      if (!vinculo || !temPermissaoServidor(vinculo, "Segurança do Trabalho", "RH", "editar")) {
        return fail("Sem permissão: Segurança do Trabalho → RH → Editar", 403);
      }
    }

    const { data: estado, error: erroEstado } = await admin
      .from(ESTADO)
      .select("ativo, ultimo_sync_em")
      .eq("empresa_id", empresaId)
      .maybeSingle();
    if (erroEstado) throw new Error(erroEstado.message);
    if (!estado?.ativo) return fail("A integração com o Registre Ponto está desligada.", 409);
    if (!podeRodarAgora(estado.ultimo_sync_em, new Date(), 1)) {
      return fail("A última sincronização foi há menos de um minuto. Aguarde um pouco.", 429);
    }

    let r;
    try {
      r = await rodarEmpresa(admin, empresaId);
    } catch (e) {
      await registrarFalha(admin, empresaId, e);
      return fail("Não foi possível sincronizar. Tente de novo em instantes.", 500);
    }
    return ok({
      sincronizado: r.ok,
      erro: r.erro,
      contagens: "contagens" in r ? r.contagens : null,
    });
  })
);
