/**
 * ia-uso — consumo da IA e cotas diárias por empresa (tabela public.ia_uso,
 * migrações 0114_ia_uso_cota.sql e 0123_ia_uso_provedor_custo.sql).
 *
 *   - 1 linha por requisição que chegou a chamar a IA (Gemini e/ou OpenAI),
 *     com os tokens de TODAS as chamadas da requisição somados (fallback de
 *     provedor, escalonamento etc.), o(s) provedor(es), o(s) modelo(s) e o
 *     custo estimado em US$ (ia-precos.ts; null se nenhum modelo tem preço);
 *   - DUAS cotas por dia (fuso de Brasília), cada uma contando só as suas ações
 *     (uma requisição conta numa cota só):
 *       · edital_*  → saas_config 'ia_cota_edital_dia', padrão COTA_EDITAL_PADRAO
 *         (400): verificarCotaEdital;
 *       · llm, extrair_documentos, validar_exames_pcmso e
 *         financeiro_ler_documento → saas_config 'ia_cota_geral_dia', padrão
 *         COTA_GERAL_PADRAO (300): verificarCotaGeral.
 *     ANTES de chamar a IA: linhas da empresa no dia ≥ cota → a ação é
 *     recusada (429 COTA_IA). Cota = inteiro ≥ 1 ou o padrão. Super admin
 *     isento (mas o uso dele também é gravado). As duas usam a mesma
 *     verificarCota (contar, ler a cota, isentar e liberar em caso de erro).
 *   - Falha ao ler a cota/contar (ex.: migração ainda não aplicada) libera a
 *     ação; falha ao gravar só vai para o log — nunca derruba a ação.
 *
 * As constantes e funções puras das cotas (padrões, chaves, listas de ações, ehAcao*, lerCota)
 * ficam em ./ia-cotas.ts — a saas-config importa de lá — e são reexportadas daqui.
 *
 * Mora em _shared porque três funções publicadas separadamente gravam consumo: a ia-processar
 * (que importa por ia-processar/ia-uso.ts, um reexport deste arquivo), a
 * portal-fornecedor-orcamento (leitura do orçamento anexado pelo fornecedor, com cota própria:
 * verificarCotaOrcamentoFornecedor) e a portal-campo (KM e litros nas fotos do campo:
 * verificarCotaCampoLerFoto).
 *
 * Só importa ./ia-precos.ts e ./ia-cotas.ts (puros); o cliente (service role) vem de quem
 * chama — testável em Node.
 */
import { custoUsd } from "./ia-precos.ts";
import {
  ACAO_CAMPO_LER_FOTO,
  ACAO_ORCAMENTO_FORNECEDOR,
  ACOES_EDITAL,
  ACOES_GERAIS,
  CHAVE_COTA_CAMPO_LER_FOTO,
  CHAVE_COTA_EDITAL,
  CHAVE_COTA_GERAL,
  CHAVE_COTA_ORCAMENTO_FORNECEDOR,
  COTA_CAMPO_LER_FOTO_PADRAO,
  COTA_EDITAL_PADRAO,
  COTA_GERAL_PADRAO,
  COTA_ORCAMENTO_FORNECEDOR_PADRAO,
  lerCota,
} from "./ia-cotas.ts";

export {
  ACOES_EDITAL,
  ACOES_GERAIS,
  CHAVE_COTA_EDITAL,
  CHAVE_COTA_GERAL,
  COTA_EDITAL_PADRAO,
  COTA_GERAL_PADRAO,
  ehAcaoEdital,
  ehAcaoGeral,
  lerCota,
} from "./ia-cotas.ts";
export type { AcaoEdital } from "./ia-cotas.ts";

export interface UsuarioUso {
  email: string;
  is_super_admin: boolean;
  empresa_id: string | null;
}

export interface MedidorUso {
  /** chamadas a um provedor de IA que chegaram a sair (inclui erro/timeout) */
  chamadas: number;
  tokens_entrada: number;
  tokens_saida: number;
  modelos: string[];
  /** provedores chamados, na ordem ("gemini", "openai") */
  provedores: string[];
  /** soma do custo estimado (US$) das chamadas com preço conhecido */
  custo_usd: number;
  /** false = nenhuma chamada tinha preço conhecido → grava custo_usd null */
  custo_conhecido: boolean;
}

export const novoMedidor = (): MedidorUso => ({
  chamadas: 0,
  tokens_entrada: 0,
  tokens_saida: 0,
  modelos: [],
  provedores: [],
  custo_usd: 0,
  custo_conhecido: false,
});

/** o que interessa de RespostaIA (ok ou não) — ver _shared/ia-tipos.ts */
interface RespostaComUso {
  ok: boolean;
  motivo?: string;
  modelo?: string;
  provedor?: string;
  usage?: { input_tokens: number; output_tokens: number };
  /** chamarIA: TODAS as respostas da chamada (Gemini e reserva), na ordem */
  tentativas?: RespostaComUso[];
}

/**
 * Soma uma resposta ao medidor. Com `tentativas` (chamarIA), soma cada uma
 * delas — a resposta final já está na lista e não é somada de novo; sem,
 * soma a própria resposta. "config" (sem chave) não chegou a chamar a IA.
 */
export function contabilizar(
  m: MedidorUso | undefined,
  r: RespostaComUso,
  modeloPedido?: string
): void {
  if (!m) return;
  const lista = r.tentativas?.length ? r.tentativas : [r];
  for (const t of lista) {
    if (!t.ok && t.motivo === "config") continue;
    m.chamadas++;
    const entrada = Math.max(0, Math.round(Number(t.usage?.input_tokens) || 0));
    const saida = Math.max(0, Math.round(Number(t.usage?.output_tokens) || 0));
    m.tokens_entrada += entrada;
    m.tokens_saida += saida;
    const modelo = t.modelo || modeloPedido;
    if (modelo && !m.modelos.includes(modelo)) m.modelos.push(modelo);
    if (t.provedor && !m.provedores.includes(t.provedor)) m.provedores.push(t.provedor);
    const custo = custoUsd(modelo, { input_tokens: entrada, output_tokens: saida });
    if (custo !== null) {
      // soma em micro-dólar para não acumular erro de ponto flutuante
      m.custo_usd = Math.round((m.custo_usd + custo) * 1_000_000) / 1_000_000;
      m.custo_conhecido = true;
    }
  }
}

/** 00:00 de hoje em Brasília (UTC−3; sem horário de verão desde 2019), em ISO */
export function inicioDoDiaBR(agora = new Date()): string {
  const dia = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
  return `${dia}T00:00:00-03:00`;
}

// supabase-js com service role (tipado solto de propósito: sem imports aqui)
// deno-lint-ignore no-explicit-any
type Cliente = any;

/** filtro do "dono" do consumo: a empresa; sem empresa, o próprio usuário */
// deno-lint-ignore no-explicit-any
function doDono(q: any, u: UsuarioUso) {
  return u.empresa_id
    ? q.eq("empresa_id", u.empresa_id)
    : q.is("empresa_id", null).eq("usuario_email", u.email);
}

/** o que muda entre as cotas: a chave no saas_config, o padrão e as ações contadas */
interface RegraCota {
  chave: string;
  padrao: number;
  acoes: readonly string[];
}

type EstouroCota = { cota: number; usadas: number } | null;

/**
 * null = pode seguir; { cota, usadas } = passou da cota do dia.
 * Erro de leitura → libera (a cota é freio de custo, não pode parar o SaaS).
 */
async function verificarCota(
  admin: Cliente,
  u: UsuarioUso,
  regra: RegraCota,
  agora: Date
): Promise<EstouroCota> {
  if (u.is_super_admin) return null;
  try {
    const [cfg, cont] = await Promise.all([
      admin.from("saas_config").select("valor").eq("chave", regra.chave).maybeSingle(),
      doDono(admin.from("ia_uso").select("id", { count: "exact", head: true }), u)
        .in("acao", [...regra.acoes])
        .gte("criado_em", inicioDoDiaBR(agora)),
    ]);
    if (cont?.error) {
      console.warn("[ia-processar] cota: falha ao contar ia_uso —", cont.error.message);
      return null;
    }
    const cota = lerCota(cfg?.error ? null : cfg?.data?.valor, regra.padrao);
    const usadas = Number(cont?.count) || 0;
    return usadas >= cota ? { cota, usadas } : null;
  } catch (e) {
    console.warn("[ia-processar] cota: erro —", (e as Error)?.message);
    return null;
  }
}

/** cota diária das ações edital_* (saas_config 'ia_cota_edital_dia', padrão 400) */
export function verificarCotaEdital(
  admin: Cliente,
  u: UsuarioUso,
  agora = new Date()
): Promise<EstouroCota> {
  return verificarCota(
    admin,
    u,
    { chave: CHAVE_COTA_EDITAL, padrao: COTA_EDITAL_PADRAO, acoes: ACOES_EDITAL },
    agora
  );
}

/** cota diária das demais ações de IA (saas_config 'ia_cota_geral_dia', padrão 300) */
export function verificarCotaGeral(
  admin: Cliente,
  u: UsuarioUso,
  agora = new Date()
): Promise<EstouroCota> {
  return verificarCota(
    admin,
    u,
    { chave: CHAVE_COTA_GERAL, padrao: COTA_GERAL_PADRAO, acoes: ACOES_GERAIS },
    agora
  );
}

/** "usuário" gravado em ia_uso quando quem pede é o link público da cotação (sem pessoa logada) */
export const USUARIO_PORTAL_FORNECEDOR = "portal-fornecedor";

/** dono do consumo do portal do fornecedor: a empresa da cotação (nunca isento) */
export const usuarioDoPortalFornecedor = (empresaId: string): UsuarioUso => ({
  email: USUARIO_PORTAL_FORNECEDOR,
  is_super_admin: false,
  empresa_id: empresaId,
});

/**
 * cota diária, por empresa, das leituras de orçamento pedidas pelo link do fornecedor
 * (saas_config 'ia_cota_orcamento_fornecedor_dia', padrão 100). Separada da geral: a página é
 * pública e não pode gastar a cota dos usuários da empresa.
 */
export function verificarCotaOrcamentoFornecedor(
  admin: Cliente,
  empresaId: string,
  agora = new Date()
): Promise<EstouroCota> {
  return verificarCota(
    admin,
    usuarioDoPortalFornecedor(empresaId),
    {
      chave: CHAVE_COTA_ORCAMENTO_FORNECEDOR,
      padrao: COTA_ORCAMENTO_FORNECEDOR_PADRAO,
      acoes: [ACAO_ORCAMENTO_FORNECEDOR],
    },
    agora
  );
}

/** "usuário" gravado em ia_uso quando quem pede é um celular do campo (sem usuário do SIGO) */
export const USUARIO_PORTAL_CAMPO = "portal-campo";

/** dono do consumo do campo: a empresa do celular (nunca isento) */
export const usuarioDoPortalCampo = (empresaId: string): UsuarioUso => ({
  email: USUARIO_PORTAL_CAMPO,
  is_super_admin: false,
  empresa_id: empresaId,
});

/**
 * cota diária, por empresa, das leituras de foto do campo, KM e litros juntos (saas_config
 * 'ia_cota_campo_ler_foto_dia', padrão 300). Separada da geral, como a do fornecedor.
 */
export function verificarCotaCampoLerFoto(
  admin: Cliente,
  empresaId: string,
  agora = new Date()
): Promise<EstouroCota> {
  return verificarCota(
    admin,
    usuarioDoPortalCampo(empresaId),
    {
      chave: CHAVE_COTA_CAMPO_LER_FOTO,
      padrao: COTA_CAMPO_LER_FOTO_PADRAO,
      acoes: [ACAO_CAMPO_LER_FOTO],
    },
    agora
  );
}

/** grava o consumo da requisição (só se chamou a IA); erro vai só para o log */
export async function registrarUso(
  admin: Cliente,
  u: UsuarioUso,
  acao: string,
  m: MedidorUso
): Promise<void> {
  if (!m.chamadas) return;
  try {
    const { error } = await admin.from("ia_uso").insert({
      empresa_id: u.empresa_id,
      usuario_email: u.email,
      acao,
      provedor: m.provedores.join(",").slice(0, 100) || null,
      modelo: m.modelos.join(",").slice(0, 200) || null,
      tokens_entrada: m.tokens_entrada,
      tokens_saida: m.tokens_saida,
      custo_usd: m.custo_conhecido ? m.custo_usd : null,
    });
    if (error) console.warn("[ia-processar] ia_uso: falha ao gravar —", error.message);
  } catch (e) {
    console.warn("[ia-processar] ia_uso: erro ao gravar —", (e as Error)?.message);
  }
}
