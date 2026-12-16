/**
 * ler-documento-ia — a IA lê um arquivo que a pessoa acabou de anexar e devolve os campos para a
 * tela PREENCHER. Nada é gravado aqui: a pessoa confere e salva pelo caminho normal da tela.
 * Desenho: docs/superpowers/specs/2026-12-16-leitura-ia-habilitacao-design.md
 *
 *   POST { molde: "atestado" | "certidao", file_ref: "bucket/<empresa>/…" }
 *     → 200 { success, molde, resultado, avisos[], fraco, modelo }
 *
 * Moldes (regras.ts): atestado = CAT/atestado/CAO do Acervo Técnico (bucket certificados);
 * certidao = Documentos e certidões da Documentação de Habilitação (bucket habilitacao). As
 * etapas seguintes (SST, Ferramental, Financeiro) só acrescentam moldes.
 *
 * Porta: JWT do SIGO conferido aqui (verify_jwt = false no config.toml, como as demais); empresa
 * SEMPRE a do token; o arquivo tem de ser da pasta da empresa no bucket do molde; permissão
 * Oportunidades → Lista → editar (Admin/dono/super admin passam). PDF/JPG/JPEG/PNG/WEBP até
 * 15 MB (413 acima). Cota geral diária da empresa (_shared/ia-cotas.ts; 429 COTA_IA). Consumo
 * em ia_uso com a ação do molde. Falha da IA → 502; sem chave de IA → 503.
 *
 * O arquivo e a resposta da IA são dado não confiável: a normalização de cada molde confere tudo.
 */
import { preflightResponse, ok, fail, withCors } from "../_shared/cors.ts";
import { usuarioDaRequisicao } from "../_shared/usuario-request.ts";
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { validarRef } from "../_shared/openai.ts";
import { chamarIA } from "../_shared/ia.ts";
import { novoMedidor, registrarUso, verificarCotaGeral } from "../_shared/ia-uso.ts";
import type { Vinculo } from "../_shared/conector/acesso.ts";
import {
  ARQUIVO_GRANDE_DEMAIS,
  conferirPedido,
  LIMITE_BYTES_IA,
  lerComMolde,
  MSG,
  podeLer,
  type RefValidada,
} from "./regras.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;

async function vinculoDoChamador(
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

/** tamanho do arquivo pelo Storage (null = não deu para saber: segue e o download confere) */
async function tamanhoDoArquivo(admin: Admin, bucket: string, path: string) {
  const i = path.lastIndexOf("/");
  const pasta = path.slice(0, i);
  const nome = path.slice(i + 1);
  try {
    const { data, error } = await admin.storage
      .from(bucket)
      .list(pasta, { search: nome, limit: 10 });
    if (error) return null;
    const achado = (data ?? []).find((a: { name?: string }) => a?.name === nome);
    const n = Number(achado?.metadata?.size);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

Deno.serve(
  withCors(async (req) => {
    if (req.method === "OPTIONS") return preflightResponse();
    if (req.method !== "POST") return fail("Método não permitido", 405);

    const usuario = await usuarioDaRequisicao(req);
    if (!usuario) return fail("Sessão inválida", 401);
    if (!usuario.empresa_id && !usuario.is_super_admin) return fail(MSG.permissao, 403);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return fail("Payload inválido", 400);
    }

    let ref: RefValidada | null = null;
    try {
      ref = validarRef((body as Record<string, unknown> | null)?.file_ref);
    } catch {
      ref = null;
    }
    const pedido = conferirPedido(body, usuario, ref);
    if (!pedido.ok) return fail(pedido.erro, pedido.status);

    const admin = createAdminClient();
    if (!usuario.is_super_admin) {
      let vinculo: Vinculo | null;
      try {
        vinculo = await vinculoDoChamador(admin, usuario.email, usuario.empresa_id as string);
      } catch (e) {
        console.error("[ler-documento-ia] vínculo:", (e as Error)?.message);
        return fail("Erro ao conferir o acesso — tente de novo.", 500);
      }
      if (!podeLer(vinculo, false)) return fail(MSG.permissao, 403);
    }

    const tamanho = await tamanhoDoArquivo(admin, pedido.bucket, pedido.path);
    if (tamanho !== null && tamanho > LIMITE_BYTES_IA) {
      return fail(MSG.grande, 413, { codigo: "ARQUIVO_GRANDE" });
    }

    const estouro = await verificarCotaGeral(admin, usuario);
    if (estouro) {
      return fail(MSG.cota, 429, { codigo: "COTA_IA", cota: estouro.cota, usadas: estouro.usadas });
    }

    const medidor = novoMedidor();
    try {
      const r = await lerComMolde(chamarIA, pedido.molde, pedido.ref, medidor);
      if (!r.ok) {
        console.warn(`[ler-documento-ia] ${pedido.nomeMolde}: ${r.erro} — ${r.detalhe}`);
        if (ARQUIVO_GRANDE_DEMAIS.test(r.detalhe)) {
          return fail(MSG.grande, 413, { codigo: "ARQUIVO_GRANDE" });
        }
        return r.erro === "IA_NAO_CONFIGURADA"
          ? fail(MSG.naoConfigurada, 503, { codigo: "IA_NAO_CONFIGURADA" })
          : fail(MSG.falha, 502, { codigo: "IA_FALHOU" });
      }
      return ok({
        molde: pedido.nomeMolde,
        resultado: r.resultado,
        avisos: r.avisos,
        fraco: r.fraco,
        modelo: r.modelo,
      });
    } catch (e) {
      console.error("[ler-documento-ia] leitura:", (e as Error)?.message);
      return fail(MSG.falha, 502, { codigo: "IA_FALHOU" });
    } finally {
      // grava o consumo (sucesso, erro ou exceção); sem chamada à IA não grava nada
      await registrarUso(admin, usuario, pedido.molde.acao, medidor);
    }
  })
);
