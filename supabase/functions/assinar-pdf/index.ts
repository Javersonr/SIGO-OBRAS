/**
 * assinar-pdf — assinatura digital A1 dos PDFs (spec docs/superpowers/specs/2026-12-15-assinatura-digital-a1-design.md).
 *
 * Deploy com --no-verify-jwt: o JWT é validado aqui (usuarioDaRequisicao, mesma guarda da 0182).
 * Ações (campo "acao"):
 *   listar       usuário interno da empresa: certificados (sem arquivo e senha); para quem
 *                gerencia, também os autorizados, os usuários da empresa e o registro recente
 *   cadastrar    Admin/dono: { papel, pfx_base64, senha, autorizados[], titular_email? }
 *   autorizados  Admin/dono: { certificado_id, autorizados[], titular_email? }
 *   remover      Admin/dono: { certificado_id }
 *   assinar      quem pode anexar arquivos em Oportunidades e é autorizado no certificado:
 *                { arquivo_id, sha256, assinaturas: [{ certificado_id, pagina?, rect? }] } — um
 *                certificado por pedido; `sha256` é o do PDF que a pessoa abriu (o servidor só
 *                assina esse mesmo arquivo) e a resposta traz o do assinado, para o próximo pedido
 *
 * O .pfx fica no bucket privado certificados-assinatura e a senha no Vault (migração 0189);
 * nenhuma resposta devolve arquivo ou senha.
 */
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { preflightResponse, ok, fail, withCors } from "../_shared/cors.ts";
import { usuarioDaRequisicao } from "../_shared/usuario-request.ts";
import type { Vinculo } from "../_shared/conector/acesso.ts";
import { refDaEmpresa } from "../_shared/storage-assinar.ts";
import {
  abrirPfx,
  ErroCertificado,
  situacaoDaValidade,
  type CertificadoAberto,
} from "../_shared/assinatura/certificado.ts";
import { assinarPdf, sha256, type Assinante } from "../_shared/assinatura/assinar.ts";
import { ErroPdf } from "../_shared/assinatura/pdf-incremental.ts";
import {
  avisoAoTitular,
  BUCKET_ARQUIVOS,
  BUCKET_CERTIFICADOS,
  bytesDoBase64,
  caminhoDoAssinado,
  LIMITE_PDF,
  LIMITE_PFX,
  nomeDoCampo,
  normalizarAutorizados,
  normalizarTitularEmail,
  papelValido,
  pareceePdf,
  podeAssinarArquivos,
  podeGerenciar,
  resumoDoCertificado,
  situacaoDoCertificado,
  validarPedidoAssinatura,
  type LinhaCertificado,
} from "./regras.ts";

const COLUNAS =
  "id, empresa_id, papel, titular_nome, titular_cpf, tipo, nome_no_certificado, emissor, icp_brasil, " +
  "numero_serie, valido_de, valido_ate, arquivo_ref, autorizados, titular_email, created_at";

// deno-lint-ignore no-explicit-any
type Libs = { forge: any; pdfLib: any };
let libsCache: Promise<Libs> | null = null;
function carregarLibs(): Promise<Libs> {
  libsCache ??= Promise.all([import("npm:node-forge@1.4.4"), import("npm:pdf-lib@1.17.1")]).then(
    // deno-lint-ignore no-explicit-any
    ([f, p]: any[]) => ({ forge: f.default ?? f, pdfLib: p.PDFDocument ? p : p.default })
  );
  return libsCache;
}

const dataBr = (iso: string | Date) =>
  new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

async function vinculoDoChamador(
  // deno-lint-ignore no-explicit-any
  admin: any,
  email: string,
  empresaId: string
): Promise<(Vinculo & { nome_completo?: string | null }) | null> {
  const { data, error } = await admin
    .from("usuario_empresa")
    .select("perfil, is_owner, permissoes, ativo, deleted_at, nome_completo")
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

/** Usuários ativos da empresa (sem o perfil Cliente): quem pode ser autorizado ou titular. */
// deno-lint-ignore no-explicit-any
async function usuariosDaEmpresa(admin: any, empresaId: string) {
  const { data, error } = await admin
    .from("usuario_empresa")
    .select("usuario_email, nome_completo, perfil")
    .eq("empresa_id", empresaId)
    .eq("ativo", true)
    .is("deleted_at", null);
  if (error) throw new Error("usuario_empresa: " + error.message);
  const vistos = new Map<string, { email: string; nome: string }>();
  for (const u of data ?? []) {
    const email = String(u.usuario_email ?? "").toLowerCase();
    if (!email || u.perfil === "Cliente" || vistos.has(email)) continue;
    vistos.set(email, { email, nome: u.nome_completo || email });
  }
  return [...vistos.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

async function registrar(
  // deno-lint-ignore no-explicit-any
  admin: any,
  linha: Record<string, unknown>
): Promise<void> {
  const { error } = await admin.from("assinatura_digital_registro").insert(linha);
  if (error) console.error("[assinar-pdf] registro:", error.message);
}

const caminhoDoRef = (ref: string, bucket: string) =>
  ref.startsWith(bucket + "/") ? ref.slice(bucket.length + 1) : null;

Deno.serve(
  withCors(async (req) => {
    if (req.method === "OPTIONS") return preflightResponse();
    if (req.method !== "POST") return fail("Método não permitido", 405);

    const staff = await usuarioDaRequisicao(req);
    if (!staff) return fail("Sessão inválida", 401);
    const empresaId = staff.empresa_id;
    if (!empresaId) return fail("Entre numa empresa para usar a assinatura digital", 403);

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return fail("Pedido inválido", 400);
    }

    const admin = createAdminClient();
    const vinculo = await vinculoDoChamador(admin, staff.email, empresaId);
    const superAdmin = staff.is_super_admin === true;
    if (!vinculo && !superAdmin) return fail("Você não tem acesso a esta empresa", 403);
    const gerencia = podeGerenciar(vinculo, superAdmin);
    const quem = vinculo?.nome_completo || staff.email;
    const agora = new Date();
    const acao = String(body.acao ?? "listar");

    // ---- listar -----------------------------------------------------------------------------
    if (acao === "listar") {
      const { data, error } = await admin
        .from("certificado_assinatura")
        .select(COLUNAS)
        .eq("empresa_id", empresaId)
        .is("deleted_at", null)
        .order("created_at", { ascending: true });
      if (error) return fail("Erro ao ler os certificados: " + error.message, 500);
      const resposta: Record<string, unknown> = {
        pode_gerenciar: gerencia,
        pode_assinar: podeAssinarArquivos(vinculo, superAdmin),
        certificados: (data ?? []).map((c: LinhaCertificado) =>
          resumoDoCertificado(c, { email: staff.email, gerencia, agora })
        ),
      };
      if (gerencia) {
        resposta.usuarios = await usuariosDaEmpresa(admin, empresaId);
        const { data: reg } = await admin
          .from("assinatura_digital_registro")
          .select("evento, certificado_id, titular_nome, usuario_email, nome_arquivo, created_at")
          .eq("empresa_id", empresaId)
          .order("created_at", { ascending: false })
          .limit(30);
        resposta.registro = reg ?? [];
      }
      return ok(resposta);
    }

    // ---- cadastrar --------------------------------------------------------------------------
    if (acao === "cadastrar") {
      if (!gerencia) return fail("Só o administrador da empresa cadastra certificados", 403);
      if (!papelValido(body.papel)) return fail("Escolha o papel de quem assina", 400);
      const bytes = bytesDoBase64(body.pfx_base64);
      if (!bytes || bytes.length === 0) return fail("Arquivo do certificado inválido", 400);
      if (bytes.length > LIMITE_PFX) return fail("O arquivo do certificado passa de 100 KB", 400);
      const senha = String(body.senha ?? "");
      if (!senha) return fail("Informe a senha do certificado", 400);
      const emails = (await usuariosDaEmpresa(admin, empresaId)).map((u) => u.email);
      const aut = normalizarAutorizados(body.autorizados, emails);
      if ("erro" in aut) return fail(aut.erro, 400);
      const tit = normalizarTitularEmail(body.titular_email, emails);
      if ("erro" in tit) return fail(tit.erro, 400);

      const { forge } = await carregarLibs();
      let cert: CertificadoAberto;
      try {
        cert = abrirPfx(bytes, senha, forge);
      } catch (e) {
        if (e instanceof ErroCertificado) return fail(e.message, 400, { codigo: e.codigo });
        throw e;
      }
      const t = cert.titular;
      const sit = situacaoDaValidade(t, agora);
      if (sit === "vencido") return fail(`Este certificado venceu em ${dataBr(t.validoAte)}`, 400);
      if (sit === "ainda_nao_valido") {
        return fail(`Este certificado só vale a partir de ${dataBr(t.validoDe)}`, 400);
      }
      const { data: dup } = await admin
        .from("certificado_assinatura")
        .select("id")
        .eq("empresa_id", empresaId)
        .eq("numero_serie", t.numeroSerie)
        .eq("emissor", t.emissor)
        .is("deleted_at", null)
        .maybeSingle();
      if (dup) return fail("Este certificado já está cadastrado", 409);

      const id = crypto.randomUUID();
      const caminho = `${empresaId}/${id}.pfx`;
      const { error: upErr } = await admin.storage
        .from(BUCKET_CERTIFICADOS)
        .upload(caminho, bytes, { contentType: "application/x-pkcs12", upsert: false });
      if (upErr) return fail("Erro ao guardar o arquivo do certificado: " + upErr.message, 500);
      const apagarArquivo = () => admin.storage.from(BUCKET_CERTIFICADOS).remove([caminho]);

      const { error: insErr } = await admin.from("certificado_assinatura").insert({
        id,
        empresa_id: empresaId,
        papel: body.papel,
        titular_nome: t.nome,
        titular_cpf: t.cpf,
        tipo: t.tipo,
        nome_no_certificado: t.nomeNoCertificado,
        emissor: t.emissor,
        icp_brasil: t.icpBrasil,
        numero_serie: t.numeroSerie,
        valido_de: t.validoDe.toISOString(),
        valido_ate: t.validoAte.toISOString(),
        arquivo_ref: `${BUCKET_CERTIFICADOS}/${caminho}`,
        autorizados: aut.emails,
        titular_email: tit.email,
        created_by_email: staff.email,
      });
      if (insErr) {
        await apagarArquivo();
        if (insErr.code === "23505") return fail("Este certificado já está cadastrado", 409);
        return fail("Erro ao gravar o certificado: " + insErr.message, 500);
      }
      const { error: senhaErr } = await admin.rpc("certificado_assinatura_guardar_senha", {
        p_id: id,
        p_senha: senha,
      });
      if (senhaErr) {
        // exclusão lógica, como no resto do SIGO (as funções nunca apagam linha): o índice único
        // só vale para deleted_at nulo, então o mesmo certificado pode ser cadastrado de novo
        await admin
          .from("certificado_assinatura")
          .update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq("id", id);
        await apagarArquivo();
        return fail("Erro ao guardar a senha do certificado: " + senhaErr.message, 500);
      }
      await registrar(admin, {
        empresa_id: empresaId,
        evento: "cadastro",
        certificado_id: id,
        titular_nome: t.nome,
        usuario_email: staff.email,
        detalhes: { papel: body.papel, autorizados: aut.emails.length, icp_brasil: t.icpBrasil },
      });
      const { data: linha } = await admin
        .from("certificado_assinatura")
        .select(COLUNAS)
        .eq("id", id)
        .single();
      return ok({
        certificado: resumoDoCertificado(linha, { email: staff.email, gerencia, agora }),
        icp_brasil: t.icpBrasil,
      });
    }

    // ---- autorizados / remover: o certificado tem de ser desta empresa -----------------------
    if (acao === "autorizados" || acao === "remover") {
      if (!gerencia) return fail("Só o administrador da empresa muda os certificados", 403);
      const id = String(body.certificado_id ?? "");
      const { data: cert } = await admin
        .from("certificado_assinatura")
        .select(COLUNAS)
        .eq("id", id)
        .eq("empresa_id", empresaId)
        .is("deleted_at", null)
        .maybeSingle();
      if (!cert) return fail("Certificado não encontrado", 404);

      if (acao === "autorizados") {
        const emails = (await usuariosDaEmpresa(admin, empresaId)).map((u) => u.email);
        const aut = normalizarAutorizados(body.autorizados, emails);
        if ("erro" in aut) return fail(aut.erro, 400);
        const tit = normalizarTitularEmail(body.titular_email, emails);
        if ("erro" in tit) return fail(tit.erro, 400);
        const { error } = await admin
          .from("certificado_assinatura")
          .update({
            autorizados: aut.emails,
            titular_email: tit.email,
            updated_at: agora.toISOString(),
          })
          .eq("id", id);
        if (error) return fail("Erro ao gravar os autorizados: " + error.message, 500);
        await registrar(admin, {
          empresa_id: empresaId,
          evento: "autorizados",
          certificado_id: id,
          titular_nome: cert.titular_nome,
          usuario_email: staff.email,
          detalhes: { antes: (cert.autorizados ?? []).length, depois: aut.emails.length },
        });
        return ok({ atualizado: true });
      }

      // primeiro sai da lista (não pode mais ser usado); depois apaga a senha e o arquivo
      const { error } = await admin
        .from("certificado_assinatura")
        .update({
          deleted_at: agora.toISOString(),
          autorizados: [],
          updated_at: agora.toISOString(),
        })
        .eq("id", id);
      if (error) return fail("Erro ao remover o certificado: " + error.message, 500);
      const { error: senhaErr } = await admin.rpc("certificado_assinatura_apagar_senha", {
        p_id: id,
      });
      if (senhaErr) console.error("[assinar-pdf] apagar a senha do Vault:", senhaErr.message);
      const caminho = caminhoDoRef(String(cert.arquivo_ref ?? ""), BUCKET_CERTIFICADOS);
      if (caminho) {
        const { error: rmErr } = await admin.storage.from(BUCKET_CERTIFICADOS).remove([caminho]);
        if (rmErr) console.error("[assinar-pdf] apagar .pfx:", rmErr.message);
      }
      await registrar(admin, {
        empresa_id: empresaId,
        evento: "remocao",
        certificado_id: id,
        titular_nome: cert.titular_nome,
        usuario_email: staff.email,
      });
      return ok({ removido: true });
    }

    // ---- assinar ----------------------------------------------------------------------------
    if (acao === "assinar") {
      if (!podeAssinarArquivos(vinculo, superAdmin)) {
        return fail("Você não tem permissão para trocar os arquivos das oportunidades", 403);
      }
      const v = validarPedidoAssinatura(body);
      if ("erro" in v) return fail(v.erro, 400);
      const pedido = v.pedido;

      const { data: arq } = await admin
        .from("arquivo_oportunidade")
        .select("id, empresa_id, oportunidade_id, nome, url, tipo, deleted_at")
        .eq("id", pedido.arquivo_id)
        .maybeSingle();
      if (!arq || arq.deleted_at || arq.empresa_id !== empresaId) {
        return fail("Arquivo não encontrado", 404);
      }
      const ref = refDaEmpresa(arq.url, empresaId);
      const caminhoOriginal = ref ? caminhoDoRef(ref, BUCKET_ARQUIVOS) : null;
      if (!caminhoOriginal) {
        return fail("Este arquivo não está guardado no SIGO e não pode ser assinado aqui", 400);
      }

      const { data: certs, error: certErr } = await admin
        .from("certificado_assinatura")
        .select(COLUNAS)
        .in(
          "id",
          pedido.assinaturas.map((a) => a.certificado_id)
        )
        .eq("empresa_id", empresaId)
        .is("deleted_at", null);
      if (certErr) return fail("Erro ao ler os certificados: " + certErr.message, 500);
      type Linha = LinhaCertificado & { arquivo_ref: string };
      const porId = new Map<string, Linha>((certs ?? []).map((c: Linha) => [c.id, c]));
      for (const a of pedido.assinaturas) {
        const c = porId.get(a.certificado_id);
        if (!c) return fail("Certificado não encontrado", 404);
        if (!(c.autorizados ?? []).includes(staff.email.toLowerCase())) {
          return fail(`Você não está autorizado a usar o certificado de ${c.titular_nome}`, 403);
        }
        const sit = situacaoDoCertificado(c, agora).situacao;
        if (sit === "vencido") return fail(`O certificado de ${c.titular_nome} venceu`, 400);
        if (sit === "ainda_nao_valido") {
          return fail(`O certificado de ${c.titular_nome} ainda não vale`, 400);
        }
      }

      const { data: blob, error: dlErr } = await admin.storage
        .from(BUCKET_ARQUIVOS)
        .download(caminhoOriginal);
      if (dlErr || !blob) return fail("Não consegui baixar o arquivo para assinar", 500);
      const pdf = new Uint8Array(await blob.arrayBuffer());
      if (pdf.length > LIMITE_PDF)
        return fail("O PDF passa de 20 MB e não pode ser assinado aqui", 400);
      if (!pareceePdf(pdf)) return fail("O arquivo não é um PDF", 400);
      const hashOriginal = hex(await sha256(pdf));
      if (hashOriginal !== pedido.sha256) {
        return fail(
          "O arquivo mudou depois que você abriu a janela. Feche e abra de novo para assinar.",
          409
        );
      }

      const libs = await carregarLibs();
      const assinantes: Assinante[] = [];
      for (const a of pedido.assinaturas) {
        const c = porId.get(a.certificado_id)!;
        const caminhoPfx = caminhoDoRef(String(c.arquivo_ref ?? ""), BUCKET_CERTIFICADOS);
        const { data: pfxBlob } = caminhoPfx
          ? await admin.storage.from(BUCKET_CERTIFICADOS).download(caminhoPfx)
          : { data: null };
        const { data: senha } = await admin.rpc("certificado_assinatura_senha", { p_id: c.id });
        if (!pfxBlob || typeof senha !== "string" || !senha) {
          return fail(`O certificado de ${c.titular_nome} está incompleto: cadastre de novo`, 500);
        }
        try {
          assinantes.push({
            nomeCampo: nomeDoCampo(c.id),
            pagina: a.pagina,
            rect: a.rect,
            certificado: abrirPfx(new Uint8Array(await pfxBlob.arrayBuffer()), senha, libs.forge),
          });
        } catch (e) {
          if (e instanceof ErroCertificado) {
            return fail(`Não consegui abrir o certificado de ${c.titular_nome}: ${e.message}`, 500);
          }
          throw e;
        }
      }

      let resultado: Awaited<ReturnType<typeof assinarPdf>>;
      try {
        resultado = await assinarPdf(pdf, assinantes, libs, agora);
      } catch (e) {
        if (e instanceof ErroPdf) return fail(e.message, 422, { codigo: e.codigo });
        throw e;
      }
      if (resultado.assinados.length === 0) {
        return ok({
          assinados: 0,
          pulados: resultado.pulados.length,
          mensagem: "Este arquivo já tinha essas assinaturas",
          sha256: hashOriginal,
        });
      }

      const novoCaminho = caminhoDoAssinado(empresaId, arq.nome, agora, crypto.randomUUID());
      const { error: upErr } = await admin.storage
        .from(BUCKET_ARQUIVOS)
        .upload(novoCaminho, resultado.bytes, { contentType: "application/pdf", upsert: false });
      if (upErr) return fail("Erro ao guardar o PDF assinado: " + upErr.message, 500);
      const novoRef = `${BUCKET_ARQUIVOS}/${novoCaminho}`;
      const { data: trocou, error: updErr } = await admin
        .from("arquivo_oportunidade")
        .update({ url: novoRef, tamanho: resultado.bytes.length, assinatura: "assinado" })
        .eq("id", arq.id)
        .eq("empresa_id", empresaId)
        .eq("url", arq.url)
        .select("id");
      if (updErr || !trocou?.length) {
        await admin.storage.from(BUCKET_ARQUIVOS).remove([novoCaminho]);
        if (updErr) return fail("Erro ao trocar o arquivo: " + updErr.message, 500);
        return fail("O arquivo mudou enquanto eu assinava. Tente de novo.", 409);
      }

      const hash = hex(await sha256(resultado.bytes));
      const assinadosIds = new Set(resultado.assinados);
      for (const a of pedido.assinaturas) {
        const c = porId.get(a.certificado_id)!;
        if (!assinadosIds.has(nomeDoCampo(c.id))) continue;
        await registrar(admin, {
          empresa_id: empresaId,
          evento: "assinatura",
          certificado_id: c.id,
          titular_nome: c.titular_nome,
          usuario_email: staff.email,
          arquivo_oportunidade_id: arq.id,
          oportunidade_id: arq.oportunidade_id,
          nome_arquivo: arq.nome,
          ref_original: arq.url,
          ref_assinado: novoRef,
          sha256: hash,
          detalhes: { pagina: a.pagina, posicao: a.rect ? "bloco" : "fim da pagina" },
        });
        const titular = String(c.titular_email ?? "").toLowerCase();
        if (titular && titular !== staff.email.toLowerCase()) {
          const aviso = avisoAoTitular({ quem, arquivo: arq.nome || "documento" });
          const { error: nErr } = await admin.from("notificacao").insert({
            empresa_id: empresaId,
            usuario_email: titular,
            titulo: aviso.titulo,
            mensagem: aviso.mensagem,
            tipo: "Sistema",
            prioridade: "Normal",
          });
          if (nErr) console.error("[assinar-pdf] notificação:", nErr.message);
        }
      }
      return ok({
        assinados: resultado.assinados.length,
        pulados: resultado.pulados.length,
        sha256: hash,
      });
    }

    return fail("Ação desconhecida: " + acao, 400);
  })
);
