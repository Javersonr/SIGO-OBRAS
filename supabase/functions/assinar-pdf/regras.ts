/**
 * Regras puras da função assinar-pdf (spec 2026-12-15 §1, §2, §4). Sem I/O: roda no Node para teste.
 */
import { temPermissaoServidor, type Vinculo } from "../_shared/conector/acesso.ts";
import type { Retangulo } from "../_shared/assinatura/pdf-incremental.ts";

export const PAPEIS: Record<string, string> = {
  representante_legal: "Representante legal",
  socio: "Sócio",
  responsavel_tecnico: "Engenheiro / Responsável técnico",
  outro: "Outro",
};

export const LIMITE_PFX = 100 * 1024;
export const LIMITE_PDF = 20 * 1024 * 1024;
/**
 * Uma assinatura por pedido: o servidor tem cerca de 2 s de CPU por pedido e só abrir um PDF de
 * 20 MB leva 0,4 a 0,7 s. A tela assina um certificado de cada vez, em sequência.
 */
export const MAX_ASSINATURAS = 1;
export const BUCKET_CERTIFICADOS = "certificados-assinatura";
export const BUCKET_ARQUIVOS = "anexos-oportunidade";
/** A partir de quantos dias para vencer o cartão avisa. */
export const DIAS_AVISO = 30;

export function papelValido(p: unknown): p is string {
  return typeof p === "string" && Object.prototype.hasOwnProperty.call(PAPEIS, p);
}

/** Admin, dono ou super admin cadastram, mudam autorizados e removem. */
export function podeGerenciar(v: Vinculo | null, superAdmin: boolean): boolean {
  return superAdmin || v?.perfil === "Admin" || v?.is_owner === true;
}

/** Quem pode trocar o arquivo da aba Arquivos (a mesma regra do "Enviar assinado"). */
export function podeAssinarArquivos(v: Vinculo | null, superAdmin: boolean): boolean {
  return superAdmin || (!!v && temPermissaoServidor(v, "Oportunidades", "Arquivos", "criar"));
}

const minusculo = (s: unknown) =>
  String(s ?? "")
    .trim()
    .toLowerCase();

/**
 * Autorizados: e-mails em minúsculas, sem repetição, todos usuários ativos da empresa
 * (`permitidos`). Devolve { emails } ou { erro }.
 */
export function normalizarAutorizados(
  lista: unknown,
  permitidos: string[]
): { emails: string[] } | { erro: string } {
  if (lista !== undefined && lista !== null && !Array.isArray(lista)) {
    return { erro: "Lista de autorizados inválida" };
  }
  const ok = new Set(permitidos.map(minusculo));
  const emails = [...new Set((lista ?? []).map(minusculo).filter(Boolean))];
  const fora = emails.filter((e) => !ok.has(e));
  if (fora.length) return { erro: `Não é usuário ativo desta empresa: ${fora.join(", ")}` };
  return { emails };
}

/** E-mail do titular (opcional): vazio vira null; se vier, tem de ser usuário ativo da empresa. */
export function normalizarTitularEmail(
  v: unknown,
  permitidos: string[]
): { email: string | null } | { erro: string } {
  const e = minusculo(v);
  if (!e) return { email: null };
  if (!permitidos.map(minusculo).includes(e)) {
    return { erro: `O titular não é usuário ativo desta empresa: ${e}` };
  }
  return { email: e };
}

export function formatarCpf(cpf: string | null | undefined): string | null {
  const d = String(cpf ?? "").replace(/\D/g, "");
  if (d.length !== 11) return null;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

/** "***.456.789-**" — o meio do CPF, como nos sites do governo. */
export function mascararCpf(cpf: string | null | undefined): string | null {
  const f = formatarCpf(cpf);
  return f ? `***.${f.slice(4, 11)}-**` : null;
}

/** Bytes do .pfx a partir do base64 do pedido (aceita "data:...;base64," na frente). */
export function bytesDoBase64(b64: unknown): Uint8Array | null {
  if (typeof b64 !== "string" || !b64) return null;
  const limpo = b64.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(limpo)) return null;
  try {
    const bin = atob(limpo);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export interface PedidoAssinatura {
  arquivo_id: string;
  /** SHA-256 (hex) do PDF que a pessoa abriu na janela: o servidor só assina esse mesmo arquivo. */
  sha256: string;
  assinaturas: { certificado_id: string; pagina: number | null; rect: Retangulo | null }[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Confere o pedido da ação "assinar": { pedido } ou { erro }. */
export function validarPedidoAssinatura(
  body: Record<string, unknown>
): { pedido: PedidoAssinatura } | { erro: string } {
  const arquivo = String(body.arquivo_id ?? "");
  if (!UUID.test(arquivo)) return { erro: "Arquivo inválido" };
  const sha = String(body.sha256 ?? "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha)) return { erro: "Abra o documento de novo para assinar" };
  const lista = body.assinaturas;
  if (!Array.isArray(lista) || lista.length === 0) return { erro: "Escolha quem assina" };
  if (lista.length > MAX_ASSINATURAS) {
    return {
      erro:
        MAX_ASSINATURAS === 1
          ? "Uma assinatura por vez"
          : `No máximo ${MAX_ASSINATURAS} assinaturas por vez`,
    };
  }
  const vistos = new Set<string>();
  const assinaturas: PedidoAssinatura["assinaturas"] = [];
  for (const item of lista) {
    const i = (item ?? {}) as Record<string, unknown>;
    const id = String(i.certificado_id ?? "");
    if (!UUID.test(id)) return { erro: "Certificado inválido" };
    if (vistos.has(id)) return { erro: "O mesmo certificado foi pedido duas vezes" };
    vistos.add(id);
    let pagina: number | null = null;
    if (i.pagina !== undefined && i.pagina !== null) {
      const p = Number(i.pagina);
      if (!Number.isInteger(p) || p < 1 || p > 10000) return { erro: "Página inválida" };
      pagina = p;
    }
    let rect: Retangulo | null = null;
    if (i.rect !== undefined && i.rect !== null) {
      const r = i.rect;
      if (
        !Array.isArray(r) ||
        r.length !== 4 ||
        !r.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 100000)
      ) {
        return { erro: "Posição da assinatura inválida" };
      }
      rect = [r[0], r[1], r[2], r[3]];
    }
    assinaturas.push({ certificado_id: id, pagina, rect });
  }
  return { pedido: { arquivo_id: arquivo, sha256: sha, assinaturas } };
}

/** O arquivo é PDF pelos primeiros bytes ("%PDF-" no primeiro 1 KB, como os leitores aceitam). */
export function pareceePdf(bytes: Uint8Array): boolean {
  const inicio = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  return inicio.includes("%PDF-");
}

/** Caminho do PDF assinado no bucket, no mesmo formato do UploadFile: <empresa>/<aaaa>/<mm>/<uuid>-<nome>. */
export function caminhoDoAssinado(
  empresaId: string,
  nome: string,
  agora: Date,
  uid: string
): string {
  const base =
    String(nome ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/\.pdf$/i, "")
      .replace(/[^A-Za-z0-9._-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^[._]+|[._]+$/g, "")
      .slice(0, 80) || "documento";
  const ano = agora.getUTCFullYear();
  const mes = String(agora.getUTCMonth() + 1).padStart(2, "0");
  return `${empresaId}/${ano}/${mes}/${uid}-${base}-assinado.pdf`;
}

export const nomeDoCampo = (certificadoId: string) => `SIGO_${certificadoId}`;

export type Situacao = "valido" | "vence_logo" | "vencido" | "ainda_nao_valido";

export function situacaoDoCertificado(
  c: { valido_de: string; valido_ate: string },
  agora: Date
): { situacao: Situacao; dias: number } {
  const ate = new Date(c.valido_ate).getTime();
  const de = new Date(c.valido_de).getTime();
  const dias = Math.floor((ate - agora.getTime()) / 86400000);
  if (agora.getTime() > ate) return { situacao: "vencido", dias };
  if (agora.getTime() < de) return { situacao: "ainda_nao_valido", dias };
  return { situacao: dias <= DIAS_AVISO ? "vence_logo" : "valido", dias };
}

export interface LinhaCertificado {
  id: string;
  papel: string;
  titular_nome: string;
  titular_cpf: string | null;
  tipo: string;
  nome_no_certificado: string;
  emissor: string;
  icp_brasil: boolean;
  valido_de: string;
  valido_ate: string;
  autorizados: string[] | null;
  titular_email: string | null;
}

/**
 * O que a tela recebe de cada certificado. CPF completo só para quem pode usar ou gerenciar (é o
 * que a tela usa para achar o bloco de assinatura); autorizados e e-mail do titular só para quem
 * gerencia.
 */
export function resumoDoCertificado(
  c: LinhaCertificado,
  o: { email: string; gerencia: boolean; agora: Date }
) {
  const possoUsar = (c.autorizados ?? []).map(minusculo).includes(minusculo(o.email));
  const { situacao, dias } = situacaoDoCertificado(c, o.agora);
  return {
    id: c.id,
    papel: c.papel,
    papel_rotulo: PAPEIS[c.papel] ?? c.papel,
    titular_nome: c.titular_nome,
    titular_cpf: possoUsar || o.gerencia ? formatarCpf(c.titular_cpf) : null,
    titular_cpf_mascarado: mascararCpf(c.titular_cpf),
    tipo: c.tipo,
    nome_no_certificado: c.nome_no_certificado,
    emissor: c.emissor,
    icp_brasil: c.icp_brasil,
    valido_ate: c.valido_ate,
    situacao,
    dias_para_vencer: dias,
    posso_usar: possoUsar,
    autorizados: o.gerencia ? (c.autorizados ?? []) : undefined,
    titular_email: o.gerencia ? c.titular_email : undefined,
  };
}

/** Aviso ao titular quando outra pessoa assinou com o certificado dele. */
export function avisoAoTitular(p: { quem: string; arquivo: string }): {
  titulo: string;
  mensagem: string;
} {
  return {
    titulo: "Documento assinado com o seu certificado",
    mensagem: `${p.quem} assinou "${p.arquivo}" com o seu certificado digital pelo SIGO.`,
  };
}
