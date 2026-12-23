/**
 * Limpeza dos arquivos enviados e nunca registrados (link de envio e enviar_arquivo): o usuário mandou os
 * bytes, mas não concluiu, ou a conferência recusou. Sem isto eles ficariam no Storage para sempre, e 30
 * dias depois nem a linha do link sobraria para dizer que existem (conector_limpeza_envio).
 *
 * Chamada pelo pg_cron (migração 0195), pela ação `limpar_envios` do mcp-oauth. Um arquivo só é apagado se
 * as TRÊS coisas valem: o link venceu há mais de 3 h (a página gera URL de upload com 2 h de validade até o
 * último minuto do link), ele não está em `registrados` e nenhuma linha (nem excluída) aponta para ele.
 * Link usado sem nada em `registrados` (a gravação da lista falhou) não é apagado: não dá para saber o que
 * entrou. Falhou, fica para a próxima vez.
 *
 * Limpa também as partes do anexar_arquivo_do_chat que nunca se completaram (mais de 1 dia).
 * Banco e Storage injetados: roda no Node.
 */
import {
  dadosOuErro,
  storageDaEmpresa,
  type Admin,
  type StorageConector,
} from "./camada-empresa.ts";
import { BUCKET_DO_ALVO } from "./envio-regras.ts";
import { arquivosDoLink } from "./envio.ts";

export const FOLGA_DEPOIS_DE_VENCER_MS = 3 * 3_600_000;
export const LINKS_POR_LIMPEZA = 100;

interface LinkVencido {
  id: string;
  empresa_id: string;
  bucket: string;
  arquivos: unknown;
  registrados: unknown;
  usado_em: string | null;
}

/** As refs que alguma linha da empresa ainda usa. Sem filtro de excluídas: linha na lixeira também segura o arquivo. */
async function refsEmUso(admin: Admin, link: LinkVencido, refs: string[]): Promise<Set<string>> {
  const [arquivos, atestados] = await Promise.all([
    admin
      .from("arquivo_oportunidade")
      .select("url")
      .eq("empresa_id", link.empresa_id)
      .in("url", refs),
    admin
      .from("acervo_atestado")
      .select("arquivo_ref")
      .eq("empresa_id", link.empresa_id)
      .in("arquivo_ref", refs),
  ]);
  return new Set([
    ...(dadosOuErro<{ url: string }[]>(arquivos) ?? []).map((a) => a.url),
    ...(dadosOuErro<{ arquivo_ref: string }[]>(atestados) ?? []).map((a) => a.arquivo_ref),
  ]);
}

async function limparLink(
  admin: Admin,
  storage: StorageConector,
  link: LinkVencido,
  agora: Date
): Promise<number> {
  const lista = Array.isArray(link.registrados) ? (link.registrados as { ref?: string }[]) : [];
  const registrados = new Set(lista.map((r) => r?.ref));
  const semSaber = !!link.usado_em && !lista.length;
  if (semSaber) console.warn(`[conector] limpeza do envio ${link.id}: usado sem registrados`);
  const caminhos = new Map(
    arquivosDoLink(link.arquivos).map((a) => [`${link.bucket}/${a.caminho}`, a.caminho])
  );
  const soltos = semSaber ? [] : [...caminhos.keys()].filter((ref) => !registrados.has(ref));
  let apagados = 0;
  if (soltos.length) {
    const emUso = await refsEmUso(admin, link, soltos);
    const apagar = soltos.filter((ref) => !emUso.has(ref)).map((ref) => caminhos.get(ref)!);
    if (apagar.length) {
      const { data, error } = await storageDaEmpresa(storage, link.empresa_id)
        .from(link.bucket)
        .remove(apagar);
      if (error) throw new Error(error.message);
      apagados = Array.isArray(data) ? data.length : 0; // só os que existiam
    }
  }
  dadosOuErro(
    await admin
      .from("mcp_link_envio")
      .update({ arquivos_limpos_em: agora.toISOString() })
      .eq("id", link.id)
      .select("id")
  );
  return apagados;
}

const PARTE = /^[0-9a-f-]{36}\/conector-partes\/[0-9a-f-]{36}\/[0-9a-f]{64}-\d+\/parte-\d{3}$/;

/** Partes de um arquivo que ficou pela metade; quem escolhe (mais de 1 dia) é conector_partes_vencidas, da 0195. */
export async function limparPartesVencidas(
  admin: Admin,
  storage: StorageConector
): Promise<number> {
  const vencidas = dadosOuErro<string[]>(await admin.rpc("conector_partes_vencidas")) ?? [];
  const caminhos = vencidas.filter((c) => PARTE.test(c));
  if (!caminhos.length) return 0;
  const { error } = await storage.from(BUCKET_DO_ALVO.oportunidade).remove(caminhos);
  if (error) throw new Error(error.message);
  return caminhos.length;
}

export async function limparEnviosVencidos(
  admin: Admin,
  storage: StorageConector,
  agora: Date
): Promise<{ links: number; arquivos: number; falhas: number }> {
  const corte = new Date(agora.getTime() - FOLGA_DEPOIS_DE_VENCER_MS).toISOString();
  const links =
    dadosOuErro<LinkVencido[]>(
      await admin
        .from("mcp_link_envio")
        .select("id, empresa_id, bucket, arquivos, registrados, usado_em")
        .is("arquivos_limpos_em", null)
        .lt("expira_em", corte)
        .order("expira_em", { ascending: true })
        .limit(LINKS_POR_LIMPEZA)
    ) ?? [];
  const total = { links: 0, arquivos: 0, falhas: 0 };
  for (const link of links) {
    try {
      total.arquivos += await limparLink(admin, storage, link, agora);
      total.links++;
    } catch (e) {
      total.falhas++;
      console.error(`[conector] limpeza do envio ${link.id}:`, (e as Error)?.message);
    }
  }
  return total;
}
