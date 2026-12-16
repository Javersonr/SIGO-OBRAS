/**
 * Regras PURAS da ler-documento-ia (testáveis com node --test): o registro dos moldes, a
 * conferência do pedido (molde, ref da MESMA empresa e do bucket do molde, formato), a permissão
 * e a leitura em dois níveis (padrão e, se vier fraca, forte) — o chamarIA vem por parâmetro.
 */
import type { NivelIA, OpcoesIA, RespostaIA } from "../_shared/ia-tipos.ts";
import { contabilizar, type MedidorUso } from "../_shared/ia-uso.ts";
import { temPermissaoServidor, type Vinculo } from "../_shared/conector/acesso.ts";
import {
  faltasAtestado,
  normalizarAtestado,
  promptAtestado,
  SCHEMA_ATESTADO,
} from "./molde-atestado.ts";
import {
  faltasCertidao,
  normalizarCertidao,
  promptCertidao,
  SCHEMA_CERTIDAO,
} from "./molde-certidao.ts";
import type { Schema } from "./util.ts";

export type ChamarIA = (o: OpcoesIA) => Promise<RespostaIA>;

export interface Molde {
  /** bucket aceito: o arquivo tem de ser da pasta da empresa NESTE bucket */
  bucket: string;
  /** ação gravada em ia_uso (conta na cota geral: _shared/ia-cotas.ts ACOES_GERAIS) */
  acao: string;
  schema: Schema;
  nomeSchema: string;
  prompt: () => string;
  maxTokens: number;
  normalizar: (bruto: unknown) => { resultado: unknown; avisos: string[] };
  /** o que falta para a leitura ser boa ([] = boa) */
  faltas: (resultado: never) => string[];
}

export const MOLDES: Record<string, Molde> = {
  atestado: {
    bucket: "certificados",
    acao: "ler_documento_atestado",
    schema: SCHEMA_ATESTADO,
    nomeSchema: "atestado_acervo",
    prompt: promptAtestado,
    maxTokens: 24_000,
    normalizar: normalizarAtestado,
    faltas: faltasAtestado,
  },
  certidao: {
    bucket: "habilitacao",
    acao: "ler_documento_certidao",
    schema: SCHEMA_CERTIDAO,
    nomeSchema: "documento_habilitacao",
    prompt: promptCertidao,
    maxTokens: 4_000,
    normalizar: normalizarCertidao,
    faltas: faltasCertidao,
  },
};

export const EXTENSOES_ACEITAS = ["pdf", "jpg", "jpeg", "png", "webp"] as const;
export const LIMITE_BYTES_IA = 15 * 1024 * 1024; // _shared/openai.ts baixarRef
/** por nível: padrão + forte cabem em ~120 s, como o "Ler documento" do Financeiro */
export const TEMPO_POR_NIVEL_MS = 60_000;

export const MSG = {
  grande: "Arquivo grande demais para a IA (máx. 15 MB) — preencha à mão.",
  formato: "Formato não aceito pela IA — envie PDF, JPG, PNG ou WEBP.",
  permissao: "Sem permissão para ler documentos da habilitação.",
  falha: "A IA não conseguiu ler agora — preencha à mão ou tente de novo.",
  naoConfigurada: "A leitura por IA não está disponível — preencha à mão.",
  cota: "Limite diário de leituras por IA atingido — preencha à mão ou tente amanhã.",
} as const;

export type Pedido =
  | { ok: true; molde: Molde; nomeMolde: string; ref: string; bucket: string; path: string }
  | { ok: false; status: number; erro: string };

/** "bucket/<empresa>/caminho" já passado pelo validarRef de _shared/openai.ts (null = recusado) */
export interface RefValidada {
  bucket: string;
  path: string;
  empresaId: string;
}

/**
 * Confere o corpo { molde, file_ref } contra a empresa do token. `ref` é o file_ref já validado
 * pelo index (validarRef: sem "..", "%", "?" etc.; null = inválido). Super admin lê de qualquer
 * empresa (como na ia-processar); os demais, só da própria.
 */
export function conferirPedido(
  body: unknown,
  usuario: { empresa_id?: string | null; is_super_admin?: boolean },
  ref: RefValidada | null
): Pedido {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const nomeMolde = typeof b.molde === "string" ? b.molde : "";
  const molde = Object.hasOwn(MOLDES, nomeMolde) ? MOLDES[nomeMolde] : null;
  if (!molde) return { ok: false, status: 400, erro: "molde deve ser atestado ou certidao" };
  if (!ref) return { ok: false, status: 403, erro: "Referência de arquivo inválida" };
  const empresa = String(usuario.empresa_id ?? "").toLowerCase();
  if (!usuario.is_super_admin && ref.empresaId !== empresa) {
    return { ok: false, status: 403, erro: "Arquivo de outra empresa" };
  }
  if (ref.bucket !== molde.bucket) {
    return { ok: false, status: 403, erro: "Arquivo fora da pasta deste tipo de documento" };
  }
  const nome = ref.path.split("/").pop() ?? "";
  const ext = nome.includes(".") ? (nome.split(".").pop() ?? "").toLowerCase() : "";
  if (!(EXTENSOES_ACEITAS as readonly string[]).includes(ext)) {
    return { ok: false, status: 400, erro: MSG.formato };
  }
  return {
    ok: true,
    molde,
    nomeMolde,
    ref: b.file_ref as string,
    bucket: ref.bucket,
    path: ref.path,
  };
}

/** quem pode pedir a leitura: quem edita a Documentação de Habilitação (ou super admin) */
export function podeLer(v: Vinculo | null, superAdmin: boolean): boolean {
  return superAdmin || (!!v && temPermissaoServidor(v, "Oportunidades", "Lista", "editar"));
}

export type Leitura =
  | {
      ok: true;
      resultado: unknown;
      avisos: string[];
      fraco: boolean;
      modelo: string;
      nivel: NivelIA;
    }
  | { ok: false; erro: "IA_NAO_CONFIGURADA" | "IA_FALHOU"; detalhe: string };

const NIVEIS: NivelIA[] = ["padrao", "forte"];

/** campos com valor (listas contam pelo tamanho): desempate entre duas leituras fracas */
function pontos(v: unknown): number {
  if (Array.isArray(v)) return v.length;
  if (v && typeof v === "object") {
    return Object.values(v as Record<string, unknown>).reduce<number>(
      (s, x) => s + (Array.isArray(x) ? x.length : x === null || x === "" ? 0 : 1),
      0
    );
  }
  return 0;
}

/**
 * Lê o arquivo com o molde: nível "padrao" e, se vier fraco (ou der erro), "forte". Fica com a
 * leitura boa ou, entre fracas, a mais completa. Toda chamada (inclusive a reserva OpenAI) soma
 * no medidor. Fraca no fim → aviso para conferir.
 */
/** o erro de download do _shared/ia.ts para arquivo acima do limite (baixarRef) */
export const ARQUIVO_GRANDE_DEMAIS = /acima de 15\s*MB/i;

export async function lerComMolde(
  chamar: ChamarIA,
  molde: Molde,
  ref: string,
  medidor?: MedidorUso
): Promise<Leitura> {
  let melhor: {
    resultado: unknown;
    avisos: string[];
    faltas: string[];
    pontos: number;
    modelo: string;
    nivel: NivelIA;
  } | null = null;
  let ultimoErro = "IA indisponível";
  for (const nivel of NIVEIS) {
    const r = await chamar({
      prompt: molde.prompt(),
      fileRefs: [ref],
      jsonSchema: molde.schema,
      nomeSchema: molde.nomeSchema,
      strict: true,
      timeoutMs: TEMPO_POR_NIVEL_MS,
      maxOutputTokens: molde.maxTokens,
      esforco: "low",
      nivel,
    });
    contabilizar(medidor, r);
    if (!r.ok) {
      if (r.erro === "IA_NAO_CONFIGURADA") {
        return { ok: false, erro: "IA_NAO_CONFIGURADA", detalhe: r.erro };
      }
      ultimoErro = r.erro;
      // arquivo grande demais: o outro nível baixaria o mesmo arquivo de novo e falharia igual
      if (ARQUIVO_GRANDE_DEMAIS.test(r.erro)) break;
      continue;
    }
    const { resultado, avisos } = molde.normalizar(r.resultado);
    const faltas = molde.faltas(resultado as never);
    const p = pontos(resultado);
    const fraco = faltas.length > 0;
    if (
      !melhor ||
      (melhor.faltas.length > 0 && !fraco) ||
      (melhor.faltas.length > 0 === fraco && p > melhor.pontos)
    ) {
      melhor = { resultado, avisos, faltas, pontos: p, modelo: r.modelo, nivel };
    }
    if (!fraco) break;
  }
  if (!melhor) return { ok: false, erro: "IA_FALHOU", detalhe: ultimoErro };
  const fraco = melhor.faltas.length > 0;
  const avisos = [...melhor.avisos];
  if (fraco) {
    avisos.unshift(
      `Leitura incompleta: não encontrei ${melhor.faltas.join(", ")} — confira o documento.`
    );
  }
  return {
    ok: true,
    resultado: melhor.resultado,
    avisos,
    fraco,
    modelo: melhor.modelo,
    nivel: melhor.nivel,
  };
}
