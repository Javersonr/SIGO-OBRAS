/**
 * registreponto-sync — envia ao Registre Ponto o cadastro de funcionários das empresas com a
 * integração ligada (migração 0180). O SIGO sempre inicia a chamada; a regra fica em
 * `_shared/registreponto/sync-nucleo.ts`.
 *
 * Duas entradas:
 *   - agendamento (pg_cron via pg_net, sem credencial e sem corpo útil): passa pelas empresas ligadas,
 *     no máximo uma rodada por empresa a cada INTERVALO_MINIMO_MINUTOS. Como a função é pública, chamar
 *     de fora só adianta o que o agendamento faria; a resposta é só { success: true } (as contagens
 *     ficam no banco, por empresa, e saem pela RPC da tela).
 *   - usuário do SIGO ({ acao: "sincronizar" }, com o JWT da sessão): roda na hora, só a empresa
 *     ATIVA da sessão. Exige Segurança do Trabalho → RH → editar (super admin, Admin e dono passam).
 *
 * Cada rodada RESERVA a empresa antes de começar (um UPDATE condicional em rodada_iniciada_em): duas
 * chamadas ao mesmo tempo, do agendamento, do botão ou de fora, não processam a mesma empresa juntas.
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
  INTERVALO_MINIMO_MINUTOS,
  URL_PADRAO,
  linhasDeVinculo,
  podeComecarRodada,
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
/** Edge Function tem limite de tempo: depois disto o agendamento não começa empresa nova (fica para a próxima). */
const TEMPO_MAXIMO_DA_RODADA_MS = 100_000;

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

/**
 * Reserva a empresa para uma rodada. Lê o estado, confere a regra (podeComecarRodada: a anterior terminou e o
 * intervalo passou, ou a reserva venceu) e grava rodada_iniciada_em = agora com um UPDATE condicionado ao valor
 * lido: de duas chamadas simultâneas, só uma muda a linha. ultimo_sync_em (o que a tela mostra e que marca o fim
 * da rodada) só é gravado no fim.
 */
async function reservar(admin: Admin, empresaId: string, minutos: number): Promise<boolean> {
  const { data: estado, error: erroLeitura } = await admin
    .from(ESTADO)
    .select("ativo, rodada_iniciada_em, ultimo_sync_em")
    .eq("empresa_id", empresaId)
    .maybeSingle();
  if (erroLeitura) throw new Error("reserva: " + erroLeitura.message);
  if (!estado?.ativo) return false;
  const regra = { iniciada: estado.rodada_iniciada_em, concluida: estado.ultimo_sync_em };
  if (!podeComecarRodada(regra, new Date(), minutos)) return false;
  let consulta = admin
    .from(ESTADO)
    .update({ rodada_iniciada_em: new Date().toISOString() })
    .eq("empresa_id", empresaId)
    .eq("ativo", true);
  consulta = estado.rodada_iniciada_em
    ? consulta.eq("rodada_iniciada_em", estado.rodada_iniciada_em)
    : consulta.is("rodada_iniciada_em", null);
  const { data, error } = await consulta.select("empresa_id");
  if (error) throw new Error("reserva: " + error.message);
  return (data ?? []).length === 1;
}

async function chaveDaEmpresa(admin: Admin, empresaId: string): Promise<string | null> {
  const { data, error } = await admin.rpc("integracao_registreponto_chave", {
    p_empresa_id: empresaId,
  });
  if (error) throw new Error("chave: " + error.message);
  return data ?? null;
}

async function gravarEstado(
  admin: Admin,
  empresaId: string,
  campos: Record<string, unknown>
): Promise<void> {
  const { error } = await admin.from(ESTADO).update(campos).eq("empresa_id", empresaId);
  if (error) throw new Error("estado: " + error.message);
}

/** Roda uma empresa já reservada e grava o resultado. Toda consulta é filtrada pela empresa (service role ignora a RLS). */
async function rodarEmpresa(
  admin: Admin,
  empresaId: string
): Promise<ResultadoEmpresa | { ok: false; erro: string }> {
  const chave = await chaveDaEmpresa(admin, empresaId);
  if (!chave) {
    await gravarEstado(admin, empresaId, { ultimo_sync_em: new Date().toISOString() });
    return { ok: false, erro: "A integração com o Registre Ponto está desligada." };
  }

  const { data: empresa, error: erroEmpresa } = await admin
    .from("empresa")
    .select("cnpj, deleted_at")
    .eq("id", empresaId)
    .maybeSingle();
  if (erroEmpresa) throw new Error("empresa: " + erroEmpresa.message);
  if (!empresa || empresa.deleted_at) {
    const erro = "A empresa foi excluída no SIGO: nada é enviado ao Registre Ponto.";
    await gravarEstado(admin, empresaId, {
      ultimo_sync_em: new Date().toISOString(),
      ultimo_erro: erro,
    });
    return { ok: false, erro };
  }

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
  // O aviso "sem_dados" de quem nunca foi ao ponto não é envio anterior. O de quem já foi (tem
  // registreponto_id) é: é ele que faz o desligamento chegar ao ponto depois.
  const anteriores = await lerTudo<VinculoAnterior>((de, ate) =>
    admin
      .from(VINCULOS)
      .select("funcionario_id, resumo, resultado, registreponto_id")
      .eq("empresa_id", empresaId)
      .or("resultado.neq.sem_dados,registreponto_id.not.is.null")
      .order("funcionario_id", { ascending: true })
      .range(de, ate)
  );

  const r = await sincronizarEmpresa(
    {
      url: (Deno.env.get("REGISTREPONTO_RH_SYNC_URL") ?? "").trim() || URL_PADRAO,
      chave,
      cnpj: empresa.cnpj ?? "",
      funcionarios,
      anteriores,
    },
    { postar }
  );

  const agora = new Date().toISOString();
  // Se a chave mudou (ou a integração foi desligada) enquanto a rodada rodava, o que voltou do ponto pode ser
  // de outra empresa de lá: não grava os vínculos, e a próxima rodada envia de novo.
  if ((await chaveDaEmpresa(admin, empresaId)) !== chave) {
    const erro = "A chave mudou durante a sincronização: a próxima rodada envia de novo.";
    await gravarEstado(admin, empresaId, { ultimo_sync_em: agora, ultimo_erro: erro });
    return { ok: false, erro };
  }

  // Avisos de quem não saiu daqui (sem CPF válido, sem nome, CPF repetido). A lista de quem nunca foi ao
  // ponto é refeita a cada rodada (quem foi corrigido some dela). Quem já foi ao ponto não perde o id da
  // ficha de lá: nenhuma linha deste upsert tem a coluna registreponto_id, então ela fica fora do comando e o
  // valor gravado continua.
  const { error: erroLimpeza } = await admin
    .from(VINCULOS)
    .delete()
    .eq("empresa_id", empresaId)
    .eq("resultado", "sem_dados")
    .is("registreponto_id", null);
  if (erroLimpeza) throw new Error("avisos: " + erroLimpeza.message);
  for (let i = 0; i < r.semDados.length; i += 500) {
    const { error } = await admin.from(VINCULOS).upsert(
      r.semDados.slice(i, i + 500).map((s) => ({
        funcionario_id: s.funcionario_id,
        empresa_id: empresaId,
        resumo: "",
        resultado: "sem_dados",
        mensagem: s.motivo,
        enviado_em: agora,
      })),
      { onConflict: "funcionario_id" }
    );
    if (error) throw new Error("avisos: " + error.message);
  }
  const linhas = linhasDeVinculo(r.vinculos, anteriores, empresaId, agora);
  for (let i = 0; i < linhas.length; i += 500) {
    const { error } = await admin
      .from(VINCULOS)
      .upsert(linhas.slice(i, i + 500), { onConflict: "funcionario_id" });
    if (error) throw new Error("vínculos: " + error.message);
  }
  // A chave pode ter mudado entre a conferência acima e a gravação: se mudou, todo mundo volta a ser enviado.
  if ((await chaveDaEmpresa(admin, empresaId)) !== chave) {
    const { error } = await admin.from(VINCULOS).update({ resumo: "" }).eq("empresa_id", empresaId);
    if (error) throw new Error("vínculos: " + error.message);
    const erro = "A chave mudou durante a sincronização: a próxima rodada envia de novo.";
    await gravarEstado(admin, empresaId, { ultimo_sync_em: agora, ultimo_erro: erro });
    return { ok: false, erro };
  }
  await gravarEstado(admin, empresaId, {
    ultimo_sync_em: agora,
    ultimo_resultado: r.contagens,
    ultimo_erro: r.erro,
  });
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

/**
 * Vínculo do usuário com a empresa, comparando o e-mail sem diferenciar maiúsculas, como o banco faz em
 * tem_permissao (lower(usuario_email)). Critério de vínculo ativo estrito: ativo = true e não apagado.
 */
async function vinculoDoUsuario(
  admin: Admin,
  email: string,
  empresaId: string
): Promise<Vinculo | null> {
  const { data, error } = await admin
    .from("usuario_empresa")
    .select("usuario_email, perfil, is_owner, permissoes, ativo, deleted_at, created_at")
    .eq("empresa_id", empresaId)
    .eq("ativo", true)
    .is("deleted_at", null)
    .order("created_at", { ascending: true });
  if (error) throw new Error("usuario_empresa: " + error.message);
  const alvo = email.trim().toLowerCase();
  return (
    (data ?? []).find(
      (v: { usuario_email?: string | null }) =>
        String(v.usuario_email ?? "")
          .trim()
          .toLowerCase() === alvo
    ) ?? null
  );
}

Deno.serve(
  withCors(async (req) => {
    if (req.method === "OPTIONS") return preflightResponse();
    if (req.method !== "POST") return fail("Método não permitido", 405);
    const admin = createAdminClient();

    // Sem Authorization: é o agendamento (ou alguém de fora, que só adianta o agendamento).
    if (!req.headers.get("authorization")) {
      const inicio = Date.now();
      const { data: ligadas, error } = await admin
        .from(ESTADO)
        .select("empresa_id, rodada_iniciada_em, ultimo_sync_em")
        .eq("ativo", true)
        .order("ultimo_sync_em", { ascending: true, nullsFirst: true })
        .limit(MAX_EMPRESAS_POR_RODADA);
      if (error) throw new Error(error.message);
      let adiadas = 0;
      for (const empresa of ligadas ?? []) {
        if (Date.now() - inicio > TEMPO_MAXIMO_DA_RODADA_MS) {
          adiadas++;
          continue;
        }
        // filtro barato em memória; a reserva é que garante contra a corrida
        const regra = { iniciada: empresa.rodada_iniciada_em, concluida: empresa.ultimo_sync_em };
        if (!podeComecarRodada(regra, new Date(), INTERVALO_MINIMO_MINUTOS)) continue;
        try {
          if (!(await reservar(admin, empresa.empresa_id, INTERVALO_MINIMO_MINUTOS))) continue;
          await rodarEmpresa(admin, empresa.empresa_id);
        } catch (e) {
          await registrarFalha(admin, empresa.empresa_id, e);
        }
      }
      if (adiadas)
        console.warn(
          `[registreponto-sync] ${adiadas} empresa(s) ficaram para a próxima rodada (tempo)`
        );
      return ok({});
    }

    // Com Authorization: usuário do SIGO pedindo "Sincronizar agora" para a empresa ativa da sessão.
    const usuario = await usuarioDaRequisicao(req);
    if (!usuario) return fail("Sessão inválida", 401);
    const corpo = await req.json().catch(() => null);
    if (corpo?.acao !== "sincronizar") return fail("Ação desconhecida", 400);
    const empresaId = usuario.empresa_id;
    if (!empresaId) return fail("Selecione uma empresa", 400);
    // A tela manda a empresa que está mostrando; se for outra que a da sessão, não roda nenhuma das duas.
    if (corpo?.empresa_id && corpo.empresa_id !== empresaId) {
      return fail(
        "A empresa da tela é diferente da empresa da sua sessão. Recarregue a página e tente de novo.",
        409
      );
    }
    if (!usuario.is_super_admin) {
      const vinculo = await vinculoDoUsuario(admin, usuario.email, empresaId);
      if (!vinculo || !temPermissaoServidor(vinculo, "Segurança do Trabalho", "RH", "editar")) {
        return fail("Sem permissão: Segurança do Trabalho → RH → Editar", 403);
      }
    }

    const { data: estado, error: erroEstado } = await admin
      .from(ESTADO)
      .select("ativo")
      .eq("empresa_id", empresaId)
      .maybeSingle();
    if (erroEstado) throw new Error(erroEstado.message);
    if (!estado?.ativo) return fail("A integração com o Registre Ponto está desligada.", 409);
    if (!(await reservar(admin, empresaId, 1))) {
      return fail(
        "Já há uma sincronização desta empresa em andamento ou de menos de um minuto. Aguarde um pouco.",
        429
      );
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
