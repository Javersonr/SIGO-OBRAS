/**
 * Certificado A1 (.pfx/.p12) para a assinatura digital dos PDFs (spec 2026-12-15 §1).
 *
 * `abrirPfx` abre o arquivo com a senha e devolve a chave privada, o certificado do titular (DER),
 * os demais certificados do arquivo (a cadeia) e os dados do titular lidos do certificado:
 *   - e-CPF: CN "NOME:CPF"; o CPF também vem no otherName 2.16.76.1.3.1 (8 dígitos da data de
 *     nascimento + 11 do CPF);
 *   - e-CNPJ: CN "RAZÃO SOCIAL:CNPJ"; o responsável vem no otherName 2.16.76.1.3.2 (nome) e
 *     2.16.76.1.3.4 (data de nascimento + CPF); o CNPJ no 2.16.76.1.3.3.
 * O titular de um e-CNPJ é o RESPONSÁVEL (é o nome dele que está no bloco de assinatura).
 *
 * node-forge injetado (npm:node-forge no Deno; o do node_modules nos testes). Sem I/O.
 */

// deno-lint-ignore no-explicit-any
export type Forge = any;

export type TipoCertificado = "e-CPF" | "e-CNPJ" | "outro";

export interface DadosTitular {
  /** Nome da pessoa que assina (no e-CNPJ, o responsável). */
  nome: string;
  /** CPF da pessoa (11 dígitos) ou null. */
  cpf: string | null;
  tipo: TipoCertificado;
  /** CN do certificado sem o sufixo ":número". */
  nomeNoCertificado: string;
  /** CPF ou CNPJ do sufixo do CN (só dígitos) ou null. */
  documento: string | null;
  /** CN (ou O) de quem emitiu. */
  emissor: string;
  icpBrasil: boolean;
  /** Número de série em hexadecimal minúsculo. */
  numeroSerie: string;
  validoDe: Date;
  validoAte: Date;
}

export interface CertificadoAberto {
  // deno-lint-ignore no-explicit-any
  chavePrivada: any;
  certificadoDer: Uint8Array;
  /** Os outros certificados do arquivo (normalmente as ACs da cadeia). */
  cadeiaDer: Uint8Array[];
  titular: DadosTitular;
}

export type CodigoErroCertificado = "SENHA_ERRADA" | "ARQUIVO_INVALIDO" | "SEM_CHAVE";

export class ErroCertificado extends Error {
  codigo: CodigoErroCertificado;
  constructor(codigo: CodigoErroCertificado, mensagem: string) {
    super(mensagem);
    this.name = "ErroCertificado";
    this.codigo = codigo;
  }
}

const OID_SAN = "2.5.29.17";
const OID_PF_DADOS = "2.16.76.1.3.1";
const OID_PJ_RESPONSAVEL_NOME = "2.16.76.1.3.2";
const OID_PJ_CNPJ = "2.16.76.1.3.3";
const OID_PJ_RESPONSAVEL_DADOS = "2.16.76.1.3.4";

/** Uint8Array → "binary string" do forge (1 caractere por byte). */
export function paraBinario(bytes: Uint8Array): string {
  let s = "";
  const PASSO = 0x8000;
  for (let i = 0; i < bytes.length; i += PASSO) {
    s += String.fromCharCode(...bytes.subarray(i, i + PASSO));
  }
  return s;
}

/** "binary string" do forge → Uint8Array. */
export function deBinario(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

const soDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");

/** 11 dígitos que não sejam todos zero; senão null. */
function cpfValido(v: string): string | null {
  const d = soDigitos(v);
  return d.length === 11 && !/^0+$/.test(d) ? d : null;
}

const UTF8_STRING = 12;

/** O forge devolve o UTF8String em bytes (1 caractere por byte): decodifica; se não for UTF-8, fica como veio. */
function textoDoAtributo(valor: string, tipo: unknown): string {
  if (tipo !== UTF8_STRING) return valor;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(deBinario(valor));
  } catch {
    return valor;
  }
}

// deno-lint-ignore no-explicit-any
function campo(nome: any, curto: string): string {
  const f = nome?.getField?.(curto);
  return f ? textoDoAtributo(String(f.value ?? ""), f.valueTagClass).trim() : "";
}

/** otherNames do subjectAltName: { oid → conteúdo (texto) }. */
// deno-lint-ignore no-explicit-any
export function otherNamesDoCertificado(cert: any, forge: Forge): Record<string, string> {
  const ext = (cert.extensions ?? []).find(
    // deno-lint-ignore no-explicit-any
    (e: any) => e.id === OID_SAN
  );
  if (!ext || typeof ext.value !== "string") return {};
  const asn1 = forge.asn1;
  const out: Record<string, string> = {};
  try {
    const seq = asn1.fromDer(ext.value, { decodeBitStrings: false });
    for (const gn of seq.value ?? []) {
      // otherName = [0] { type-id OID, [0] EXPLICIT valor }
      if (gn.tagClass !== asn1.Class.CONTEXT_SPECIFIC || gn.type !== 0 || !gn.constructed) continue;
      const [oidNo, valorNo] = gn.value ?? [];
      if (!oidNo || !valorNo) continue;
      const oid = asn1.derToOid(oidNo.value);
      const interno = Array.isArray(valorNo.value) ? valorNo.value[0] : valorNo;
      const bruto = typeof interno?.value === "string" ? interno.value : "";
      let texto = bruto;
      try {
        texto = forge.util.decodeUtf8(bruto);
      } catch {
        // não é UTF-8: fica o texto em bytes (Latin-1)
      }
      out[oid] = texto.trim();
    }
  } catch {
    return {};
  }
  return out;
}

/** Dados do titular a partir do certificado (objeto do forge) e da cadeia. */
export function dadosDoTitular(
  // deno-lint-ignore no-explicit-any
  cert: any,
  forge: Forge,
  // deno-lint-ignore no-explicit-any
  cadeia: any[] = []
): DadosTitular {
  const cn = campo(cert.subject, "CN");
  const m = cn.match(/^(.*?):\s*(\d{11}|\d{14})\s*$/);
  const nomeNoCertificado = (m ? m[1] : cn).trim();
  const documento = m ? m[2] : null;
  const outros = otherNamesDoCertificado(cert, forge);

  let tipo: TipoCertificado = "outro";
  if (outros[OID_PJ_CNPJ] !== undefined || outros[OID_PJ_RESPONSAVEL_NOME] !== undefined) {
    tipo = "e-CNPJ";
  } else if (outros[OID_PF_DADOS] !== undefined) {
    tipo = "e-CPF";
  } else if (documento?.length === 14) {
    tipo = "e-CNPJ";
  } else if (documento?.length === 11) {
    tipo = "e-CPF";
  }

  let nome = nomeNoCertificado;
  let cpf: string | null = null;
  if (tipo === "e-CNPJ") {
    nome = (outros[OID_PJ_RESPONSAVEL_NOME] || "").trim() || nomeNoCertificado;
    cpf = cpfValido(String(outros[OID_PJ_RESPONSAVEL_DADOS] ?? "").slice(8, 19));
  } else if (tipo === "e-CPF") {
    cpf =
      cpfValido(String(outros[OID_PF_DADOS] ?? "").slice(8, 19)) ??
      (documento && documento.length === 11 ? cpfValido(documento) : null);
  }

  const icp = [cert, ...cadeia].some(
    (c) => campo(c?.subject, "O") === "ICP-Brasil" || campo(c?.issuer, "O") === "ICP-Brasil"
  );

  return {
    nome: nome.replace(/\s+/g, " ").trim(),
    cpf,
    tipo,
    nomeNoCertificado,
    documento,
    emissor: campo(cert.issuer, "CN") || campo(cert.issuer, "O"),
    icpBrasil: icp,
    numeroSerie: String(cert.serialNumber ?? "").toLowerCase(),
    validoDe: new Date(cert.validity.notBefore),
    validoAte: new Date(cert.validity.notAfter),
  };
}

/** "valido" | "vencido" | "ainda_nao_valido" na data `agora`. */
export function situacaoDaValidade(
  t: Pick<DadosTitular, "validoDe" | "validoAte">,
  agora: Date
): "valido" | "vencido" | "ainda_nao_valido" {
  if (agora.getTime() > t.validoAte.getTime()) return "vencido";
  if (agora.getTime() < t.validoDe.getTime()) return "ainda_nao_valido";
  return "valido";
}

// deno-lint-ignore no-explicit-any
function mesmaChave(cert: any, chave: any): boolean {
  const pub = cert?.publicKey;
  return !!pub?.n && !!chave?.n && pub.n.compareTo(chave.n) === 0 && pub.e.compareTo(chave.e) === 0;
}

/**
 * Abre o .pfx/.p12. Erros: ErroCertificado SENHA_ERRADA (o MAC não confere), ARQUIVO_INVALIDO
 * (não é PKCS#12 ou usa algo que o forge não lê) ou SEM_CHAVE (sem chave privada RSA com o
 * certificado correspondente).
 */
export function abrirPfx(bytes: Uint8Array, senha: string, forge: Forge): CertificadoAberto {
  const der = paraBinario(bytes);
  // deno-lint-ignore no-explicit-any
  let p12: any = null;
  let erro: unknown = null;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), false, senha);
  } catch (e) {
    erro = e;
  }
  // Senha com acento: o MAC (senha em UCS-2) conferiu, mas a chave ou os certificados não abriram.
  // O OpenSSL 3 e o Windows (AES-256) cifram com a senha em UTF-8; o forge usa um byte por
  // caractere. Tenta de novo com a senha em UTF-8, sem o MAC (que já conferiu com a senha certa).
  const msgErro = String((erro as Error)?.message ?? erro ?? "");
  if (!p12 && /[^\x00-\x7f]/.test(senha) && !/MAC/.test(msgErro)) {
    try {
      const asn1 = forge.asn1.fromDer(der);
      if (Array.isArray(asn1.value) && asn1.value.length > 2) asn1.value = asn1.value.slice(0, 2);
      p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, forge.util.encodeUtf8(senha));
    } catch {
      // fica o erro da primeira tentativa
    }
  }
  if (!p12) {
    const msg = msgErro;
    if (/password|MAC could not be verified/i.test(msg)) {
      throw new ErroCertificado("SENHA_ERRADA", "Senha do certificado errada");
    }
    throw new ErroCertificado(
      "ARQUIVO_INVALIDO",
      `Não consegui abrir o arquivo do certificado (${msg.slice(0, 120)})`
    );
  }

  const oids = forge.pki.oids;
  // deno-lint-ignore no-explicit-any
  const bagsDe = (tipo: string): any[] => p12.getBags({ bagType: tipo })[tipo] ?? [];
  const chaves = [...bagsDe(oids.pkcs8ShroudedKeyBag), ...bagsDe(oids.keyBag)]
    // deno-lint-ignore no-explicit-any
    .map((b: any) => b.key)
    .filter(Boolean);
  // deno-lint-ignore no-explicit-any
  const certs = bagsDe(oids.certBag)
    .map((b: any) => b.cert)
    .filter(Boolean);

  for (const chave of chaves) {
    const titular = certs.find((c) => mesmaChave(c, chave));
    if (!titular) continue;
    const resto = certs.filter((c) => c !== titular);
    // deno-lint-ignore no-explicit-any
    const der = (c: any) => deBinario(forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes());
    return {
      chavePrivada: chave,
      certificadoDer: der(titular),
      cadeiaDer: resto.map(der),
      titular: dadosDoTitular(titular, forge, resto),
    };
  }
  throw new ErroCertificado(
    "SEM_CHAVE",
    "O arquivo não tem a chave privada do certificado (exporte o .pfx com a chave)"
  );
}
