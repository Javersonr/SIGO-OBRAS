/**
 * contabil-sugerir-vinculo — a IA sugere qual nota fiscal corresponde a um pagamento.
 *
 * POST { evento_id } (usuário interno da empresa). Devolve { nota_id | null, confianca, motivo }.
 * NÃO grava vínculo: a pessoa confirma na tela. O pagamento e as notas candidatas são lidos do
 * banco pela empresa do chamador (nada vem do corpo além do id).
 *
 * Usa a mesma IA e a mesma cota diária das demais leituras (_shared/ia.ts, _shared/ia-uso.ts).
 */
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { preflightResponse, ok, fail, withCors } from "../_shared/cors.ts";
import { usuarioDaRequisicao } from "../_shared/usuario-request.ts";
import { chamarIA } from "../_shared/ia.ts";
import { contabilizar, novoMedidor, registrarUso, verificarCotaGeral } from "../_shared/ia-uso.ts";
import {
  ESQUEMA,
  conferirResposta,
  escolherCandidatas,
  montarPrompt,
  type CandidataIA,
  type PagamentoIA,
} from "../_shared/contabil/sugestao-ia.ts";

const ACAO = "contabil_sugerir_vinculo";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const somarDias = (data: string, dias: number) =>
  new Date(Date.parse(data + "T00:00:00Z") + dias * 86400000).toISOString().slice(0, 10);

Deno.serve(
  withCors(async (req) => {
    if (req.method === "OPTIONS") return preflightResponse();
    if (req.method !== "POST") return fail("Método não permitido", 405);

    const usuario = await usuarioDaRequisicao(req);
    if (!usuario) return fail("Sessão inválida", 401);
    const empresaId = usuario.empresa_id;
    if (!empresaId) return fail("Entre numa empresa para usar a sugestão", 403);

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return fail("Pedido inválido", 400);
    }
    const eventoId = String(body.evento_id ?? "");
    if (!UUID.test(eventoId)) return fail("Pagamento inválido", 400);

    const admin = createAdminClient();
    if (!usuario.is_super_admin) {
      const { data: vinculo, error } = await admin
        .from("usuario_empresa")
        .select("perfil")
        .eq("usuario_email", usuario.email.toLowerCase())
        .eq("empresa_id", empresaId)
        .eq("ativo", true)
        .is("deleted_at", null)
        .limit(1)
        .maybeSingle();
      if (error) return fail("Erro ao conferir o acesso — tente de novo.", 500);
      if (!vinculo || vinculo.perfil === "Cliente")
        return fail("Você não tem acesso a esta empresa", 403);
    }

    const { data: evento } = await admin
      .from("contabil_evento")
      .select(
        "id, origem, origem_id, tipo, valor, data, contraparte_cnpj, contraparte_nome, descricao"
      )
      .eq("id", eventoId)
      .eq("empresa_id", empresaId)
      .maybeSingle();
    if (!evento || evento.tipo !== "despesa") return fail("Pagamento não encontrado", 404);

    const pagamento: PagamentoIA = {
      valor: Number(evento.valor),
      data: String(evento.data).slice(0, 10),
      fornecedor: evento.contraparte_nome,
      cnpj: evento.contraparte_cnpj,
      descricao: evento.descricao,
    };

    // Notas recebidas na janela, ainda sem pagamento ligado
    const { data: notas, error: nErr } = await admin
      .from("nota_fiscal_eletronica")
      .select("id, emit_nome, emit_cnpj, numero, valor_total, data_emissao")
      .eq("empresa_id", empresaId)
      .in("tipo", ["NFe_recebida", "NFSe_recebida"])
      .is("deleted_at", null)
      .is("transacao_id", null)
      .not("status", "in", "(Cancelada,Inutilizada)")
      .gte("data_emissao", somarDias(pagamento.data, -120))
      .lte("data_emissao", somarDias(pagamento.data, 10))
      .limit(500);
    if (nErr) return fail("Erro ao ler as notas", 500);

    const ids = (notas ?? []).map((n) => n.id);
    const usado = new Map<string, number>();
    if (ids.length) {
      const { data: vinculos } = await admin
        .from("contabil_vinculo_documento")
        .select("nota_id, valor")
        .eq("empresa_id", empresaId)
        .in("nota_id", ids);
      for (const v of vinculos ?? [])
        usado.set(v.nota_id, (usado.get(v.nota_id) ?? 0) + Number(v.valor));
    }
    const livres: CandidataIA[] = (notas ?? [])
      .filter((n) => Number(n.valor_total ?? 0) - (usado.get(n.id) ?? 0) > 0.005)
      .map((n) => ({
        id: n.id,
        emitente: n.emit_nome,
        cnpj: n.emit_cnpj,
        numero: n.numero,
        valor: n.valor_total == null ? null : Number(n.valor_total),
        data_emissao: n.data_emissao,
      }));
    if (!livres.length) {
      return ok({
        nota_id: null,
        confianca: "baixa",
        motivo: "Não há nota livre no período para comparar.",
      });
    }
    const candidatas = escolherCandidatas(pagamento, livres);

    // Anexo do pagamento (comprovante, recibo ou a própria nota), se houver
    let fileRefs: string[] = [];
    if (evento.origem === "sigo_financeiro") {
      const { data: anexos } = await admin
        .from("transacao_anexo")
        .select("url, tipo")
        .eq("empresa_id", empresaId)
        .eq("transacao_id", evento.origem_id)
        .is("deleted_at", null)
        .limit(5);
      fileRefs = (anexos ?? [])
        .map((a) => String(a.url ?? ""))
        // só referência "bucket/<empresa>/..." da própria empresa; URL assinada ou de fora não entra
        .filter((u) => !/^https?:/i.test(u) && u.split("/")[1] === empresaId)
        .slice(0, 1);
    }

    const estouro = await verificarCotaGeral(admin, usuario);
    if (estouro) {
      return fail("A cota diária de IA da empresa acabou. Tente amanhã.", 429, {
        codigo: "COTA_IA",
      });
    }

    const medidor = novoMedidor();
    try {
      const r = await chamarIA({
        prompt: montarPrompt(pagamento, candidatas, fileRefs.length > 0),
        fileRefs,
        jsonSchema: ESQUEMA,
        nomeSchema: "sugestao_vinculo",
        strict: true,
        maxOutputTokens: 400,
        timeoutMs: 45_000,
      });
      contabilizar(medidor, r);
      if (!r.ok) {
        console.warn("[contabil-sugerir-vinculo]", r.motivo, r.erro);
        return r.motivo === "config"
          ? fail("A IA não está configurada.", 503, { codigo: "IA_NAO_CONFIGURADA" })
          : fail("A IA não conseguiu sugerir agora. Tente de novo.", 502, { codigo: "IA_FALHOU" });
      }
      const sugestao = conferirResposta(r.resultado, pagamento, candidatas);
      const nota = candidatas.find((n) => n.id === sugestao.nota_id) ?? null;
      return ok({
        ...sugestao,
        nota: nota && {
          id: nota.id,
          emitente: nota.emitente,
          numero: nota.numero,
          valor: nota.valor,
          data_emissao: nota.data_emissao,
        },
      });
    } catch (e) {
      console.error("[contabil-sugerir-vinculo]", (e as Error)?.message);
      return fail("A IA não conseguiu sugerir agora. Tente de novo.", 502, { codigo: "IA_FALHOU" });
    } finally {
      await registrarUso(admin, usuario, ACAO, medidor);
    }
  })
);
