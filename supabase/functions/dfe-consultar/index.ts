/**
 * dfe-consultar — busca na Receita as notas emitidas contra o CNPJ da empresa.
 *
 * É CONSULTA (NFeDistribuicaoDFe): não declara nem manifesta nada. Vem o resumo de cada nota
 * (chave, emitente, valor, data), que é o que a conferência pagamento x nota usa.
 *
 * Ações (POST, usuário interno da empresa; consultar = Admin/dono):
 *   situacao   → quando foi a última consulta e quando pode consultar de novo
 *   consultar  → busca os documentos novos e grava as notas em nota_fiscal_eletronica
 *
 * A Receita bloqueia por 1 hora o CNPJ que consulta sem haver documento novo: a função guarda
 * a hora liberada e recusa antes disso.
 *
 * Segredo opcional ICP_BRASIL_CA_PEM: cadeia da ICP-Brasil em PEM, para o servidor confiar no
 * certificado do site da Receita.
 */
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { preflightResponse, ok, fail, withCors } from "../_shared/cors.ts";
import { usuarioDaRequisicao } from "../_shared/usuario-request.ts";
import { abrirPfx, ErroCertificado } from "../_shared/assinatura/certificado.ts";
import { podeGerenciar } from "../assinar-pdf/regras.ts";
import {
  ACAO_SOAP,
  MAX_LOTES_POR_CHAMADA,
  URL_PRODUCAO,
  codigoDaUf,
  descompactar,
  esperarAte,
  lerDocumento,
  lerResposta,
  montarEnvelope,
  podeConsultarAgora,
  proximoPasso,
  soDigitos,
} from "../_shared/dfe/dfe.ts";

const BUCKET_CERTIFICADOS = "certificados-assinatura";

function pemDoDer(der: Uint8Array): string {
  let bin = "";
  for (const b of der) bin += String.fromCharCode(b);
  const b64 = btoa(bin)
    .replace(/(.{64})/g, "$1\n")
    .trim();
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
}

function certificadosDoPem(pem: string | undefined): string[] {
  return (pem ?? "").match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
}

Deno.serve(
  withCors(async (req) => {
    if (req.method === "OPTIONS") return preflightResponse();
    if (req.method !== "POST") return fail("Método não permitido", 405);

    const staff = await usuarioDaRequisicao(req);
    if (!staff) return fail("Sessão inválida", 401);
    const empresaId = staff.empresa_id;
    if (!empresaId) return fail("Entre numa empresa para consultar as notas", 403);

    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      // corpo vazio = situacao
    }
    const acao = String(body.acao ?? "situacao");
    const admin = createAdminClient();

    const { data: vinculo, error: vErr } = await admin
      .from("usuario_empresa")
      .select("perfil, is_owner, permissoes, ativo, deleted_at")
      .eq("usuario_email", staff.email.toLowerCase())
      .eq("empresa_id", empresaId)
      .eq("ativo", true)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (vErr) return fail("Erro ao conferir o acesso", 500);
    const superAdmin = staff.is_super_admin === true;
    if (!vinculo && !superAdmin) return fail("Você não tem acesso a esta empresa", 403);

    const { data: controle } = await admin
      .from("contabil_dfe_controle")
      .select(
        "ultimo_nsu, max_nsu, ultima_consulta, proxima_consulta_apos, ultimo_status, ultimo_motivo, notas_gravadas"
      )
      .eq("empresa_id", empresaId)
      .maybeSingle();
    const agora = new Date();
    const liberado = podeConsultarAgora(controle?.proxima_consulta_apos, agora);

    if (acao === "situacao") {
      return ok({ controle: controle ?? null, pode_consultar: liberado });
    }
    if (acao !== "consultar") return fail("Ação desconhecida", 400);
    if (!podeGerenciar(vinculo, superAdmin)) {
      return fail("Só o administrador ou o dono da empresa consulta a Receita", 403);
    }
    if (!liberado) {
      return fail("A Receita só permite nova consulta depois do horário liberado.", 429, {
        proxima_consulta_apos: controle?.proxima_consulta_apos,
      });
    }

    const { data: empresa } = await admin
      .from("empresa")
      .select("id, cnpj, estado")
      .eq("id", empresaId)
      .maybeSingle();
    const cnpj = soDigitos(empresa?.cnpj);
    const cUF = codigoDaUf(empresa?.estado);
    if (cnpj.length !== 14) return fail("Cadastre o CNPJ da empresa antes de consultar", 400);
    if (!cUF) return fail("Cadastre o estado (UF) da empresa antes de consultar", 400);

    // Certificado e-CNPJ válido, da mesma raiz de CNPJ da empresa
    const { data: certs, error: cErr } = await admin
      .from("certificado_assinatura")
      .select("id, tipo, titular_nome, valido_ate, arquivo_ref")
      .eq("empresa_id", empresaId)
      .eq("tipo", "e-CNPJ")
      .is("deleted_at", null)
      .gt("valido_ate", agora.toISOString())
      .order("valido_ate", { ascending: false });
    if (cErr) return fail("Erro ao ler os certificados", 500);
    if (!certs?.length) {
      return fail(
        "Cadastre um certificado A1 do tipo e-CNPJ válido em Configurações > Empresa > Certificados para assinatura.",
        400
      );
    }

    const forgeMod = await import("npm:node-forge@1.4.4");
    // deno-lint-ignore no-explicit-any
    const forge: any = (forgeMod as any).default ?? forgeMod;
    let pemCert = "";
    let pemChave = "";
    for (const c of certs) {
      const prefixo = BUCKET_CERTIFICADOS + "/";
      const caminho = String(c.arquivo_ref ?? "").startsWith(prefixo)
        ? String(c.arquivo_ref).slice(prefixo.length)
        : null;
      if (!caminho) continue;
      const { data: blob } = await admin.storage.from(BUCKET_CERTIFICADOS).download(caminho);
      const { data: senha } = await admin.rpc("certificado_assinatura_senha", { p_id: c.id });
      if (!blob || typeof senha !== "string" || !senha) continue;
      try {
        const aberto = abrirPfx(new Uint8Array(await blob.arrayBuffer()), senha, forge);
        if (soDigitos(aberto.titular.documento).slice(0, 8) !== cnpj.slice(0, 8)) continue;
        pemCert = pemDoDer(aberto.certificadoDer) + aberto.cadeiaDer.map(pemDoDer).join("");
        pemChave = forge.pki.privateKeyToPem(aberto.chavePrivada);
        break;
      } catch (e) {
        if (!(e instanceof ErroCertificado)) throw e;
      }
    }
    if (!pemCert) {
      return fail("Nenhum certificado e-CNPJ cadastrado é do CNPJ desta empresa.", 400);
    }

    // deno-lint-ignore no-explicit-any
    const criarCliente = (Deno as any).createHttpClient;
    if (typeof criarCliente !== "function") {
      return fail("Este servidor não permite conexão com certificado de cliente.", 501);
    }
    const caCerts = certificadosDoPem(Deno.env.get("ICP_BRASIL_CA_PEM"));
    const cliente = criarCliente({
      cert: pemCert,
      key: pemChave,
      ...(caCerts.length ? { caCerts } : {}),
    });

    let ultNSU = controle?.ultimo_nsu ?? "0";
    let maxNSU = controle?.max_nsu ?? null;
    let status = "";
    let motivo = "";
    let novas = 0;
    let canceladas = 0;
    let lotes = 0;
    let esperar: string | null = null;

    try {
      while (lotes < MAX_LOTES_POR_CHAMADA) {
        lotes++;
        const resp = await fetch(URL_PRODUCAO, {
          method: "POST",
          headers: { "Content-Type": `application/soap+xml; charset=utf-8; action="${ACAO_SOAP}"` },
          body: montarEnvelope({ cnpj, cUF, ultNSU }),
          // deno-lint-ignore no-explicit-any
          client: cliente,
        } as any);
        const texto = await resp.text();
        if (!resp.ok) throw new Error(`A Receita respondeu ${resp.status}`);
        const r = lerResposta(texto);
        status = r.cStat;
        motivo = r.xMotivo;
        maxNSU = r.maxNSU;

        for (const doc of r.documentos) {
          const lido = lerDocumento(doc.schema, await descompactar(doc.conteudo));
          if (!lido) continue;
          if (lido.tipo === "evento") {
            if (lido.cancelamento) {
              const { data: upd } = await admin
                .from("nota_fiscal_eletronica")
                .update({ status: "Cancelada" })
                .eq("empresa_id", empresaId)
                .eq("chave_nfe", lido.chave)
                .neq("status", "Cancelada")
                .select("id");
              canceladas += upd?.length ?? 0;
            }
            continue;
          }
          const { data: existente } = await admin
            .from("nota_fiscal_eletronica")
            .select("id, status")
            .eq("empresa_id", empresaId)
            .eq("chave_nfe", lido.chave)
            .is("deleted_at", null)
            .maybeSingle();
          if (existente) {
            // nota já importada (XML no Financeiro): não sobrescreve, só registra o cancelamento
            if (lido.cancelada && existente.status !== "Cancelada") {
              await admin
                .from("nota_fiscal_eletronica")
                .update({ status: "Cancelada" })
                .eq("id", existente.id);
              canceladas++;
            }
            continue;
          }
          const emitida = lido.emit_cnpj === cnpj;
          const { error: insErr } = await admin.from("nota_fiscal_eletronica").insert({
            empresa_id: empresaId,
            tipo: emitida ? "NFe_emitida" : "NFe_recebida",
            modelo: lido.chave.slice(20, 22),
            chave_nfe: lido.chave,
            numero: lido.numero,
            serie: lido.serie,
            data_emissao: lido.data_emissao,
            emit_cnpj: lido.emit_cnpj,
            emit_nome: lido.emit_nome,
            emit_ie: lido.emit_ie,
            dest_cnpj: emitida ? null : cnpj,
            valor_total: lido.valor_total,
            status: lido.cancelada ? "Cancelada" : "Pendente Conferencia",
            origem_captura: "receita_dfe",
            nsu: doc.nsu,
            observacoes: lido.completa ? null : "Resumo vindo da Receita (sem os itens da nota).",
          });
          if (insErr && insErr.code !== "23505")
            throw new Error("Erro ao gravar a nota: " + insErr.message);
          if (!insErr) novas++;
        }

        // só avança o NSU depois de gravar o lote inteiro
        if (r.cStat === "138") ultNSU = r.ultNSU;
        const passo = proximoPasso(r);
        if (passo === "continuar") continue;
        if (passo === "esperar") esperar = esperarAte(new Date());
        if (passo === "erro")
          throw new Error(`A Receita recusou a consulta: ${r.cStat} ${r.xMotivo}`);
        break;
      }
    } catch (e) {
      const mensagem = (e as Error)?.message ?? String(e);
      console.error("[dfe-consultar]", mensagem);
      await admin.from("contabil_dfe_controle").upsert(
        {
          empresa_id: empresaId,
          ultimo_nsu: ultNSU,
          max_nsu: maxNSU,
          ultima_consulta: agora.toISOString(),
          ultimo_status: status || "erro",
          ultimo_motivo: mensagem.slice(0, 500),
          notas_gravadas: (controle?.notas_gravadas ?? 0) + novas,
        },
        { onConflict: "empresa_id" }
      );
      return fail("Não foi possível consultar a Receita: " + mensagem, 502, { notas_novas: novas });
    } finally {
      try {
        cliente.close();
      } catch {
        // nada
      }
    }

    await admin.from("contabil_dfe_controle").upsert(
      {
        empresa_id: empresaId,
        ultimo_nsu: ultNSU,
        max_nsu: maxNSU,
        ultima_consulta: agora.toISOString(),
        proxima_consulta_apos: esperar,
        ultimo_status: status,
        ultimo_motivo: motivo.slice(0, 500),
        notas_gravadas: (controle?.notas_gravadas ?? 0) + novas,
      },
      { onConflict: "empresa_id" }
    );

    return ok({
      notas_novas: novas,
      notas_canceladas: canceladas,
      lotes,
      ha_mais: !esperar,
      proxima_consulta_apos: esperar,
      situacao: `${status} ${motivo}`.trim(),
    });
  })
);
