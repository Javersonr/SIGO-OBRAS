/**
 * CMS SignedData destacado (RFC 5652) para PAdES (spec 2026-12-15 §5): o que vai dentro do
 * /Contents do dicionário /Sig. SHA-256 + RSA PKCS#1 v1.5; atributos assinados contentType,
 * messageDigest e signingCertificateV2 (ESS, RFC 5035 — exigido pelo SubFilter ETSI.CAdES.detached),
 * em ordem DER; certificados: o do titular e a cadeia que veio no .pfx. Sem signing-time (no PAdES a
 * hora vai no /M do dicionário). node-forge injetado. Sem I/O.
 */
import { deBinario, paraBinario, type Forge } from "./certificado.ts";

export const OID = {
  data: "1.2.840.113549.1.7.1",
  signedData: "1.2.840.113549.1.7.2",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingCertificateV2: "1.2.840.113549.1.9.16.2.47",
  sha256: "2.16.840.1.101.3.4.2.1",
  sha256ComRsa: "1.2.840.113549.1.1.11",
} as const;

export interface EntradaCms {
  forge: Forge;
  /** SHA-256 dos trechos do PDF cobertos pelo /ByteRange. */
  hash: Uint8Array;
  certificadoDer: Uint8Array;
  cadeiaDer?: Uint8Array[];
  // deno-lint-ignore no-explicit-any
  chavePrivada: any;
}

/** Comparação DER de SET OF: bytes em ordem, o mais curto completado com zeros. */
function compararDer(a: string, b: string): number {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = i < a.length ? a.charCodeAt(i) : 0;
    const y = i < b.length ? b.charCodeAt(i) : 0;
    if (x !== y) return x - y;
  }
  return a.length - b.length;
}

export function montarCms(e: EntradaCms): Uint8Array {
  const { forge } = e;
  const asn1 = forge.asn1;
  const U = asn1.Class.UNIVERSAL;
  const T = asn1.Type;
  // deno-lint-ignore no-explicit-any
  const no = (tipo: number, construido: boolean, valor: any) =>
    asn1.create(U, tipo, construido, valor);
  // deno-lint-ignore no-explicit-any
  const seq = (...v: any[]) => no(T.SEQUENCE, true, v);
  // deno-lint-ignore no-explicit-any
  const set = (...v: any[]) => no(T.SET, true, v);
  const oid = (o: string) => no(T.OID, false, asn1.oidToDer(o).getBytes());
  const octetos = (bin: string) => no(T.OCTETSTRING, false, bin);
  const inteiro = (n: number) => no(T.INTEGER, false, asn1.integerToDer(n).getBytes());
  const nulo = () => no(T.NULL, false, "");
  // deno-lint-ignore no-explicit-any
  const ctx = (n: number, v: any[]) => asn1.create(asn1.Class.CONTEXT_SPECIFIC, n, true, v);
  // deno-lint-ignore no-explicit-any
  const der = (n: any): string => asn1.toDer(n).getBytes();
  const lerDer = (bytes: Uint8Array) =>
    asn1.fromDer(paraBinario(bytes), { decodeBitStrings: false });

  const certBin = paraBinario(e.certificadoDer);
  const cert = lerDer(e.certificadoDer);
  const tbs = cert.value[0];
  // tbsCertificate: [0] versão (opcional), série, algoritmo, emissor, ...
  const comVersao = tbs.value[0].tagClass === asn1.Class.CONTEXT_SPECIFIC;
  const serie = tbs.value[comVersao ? 1 : 0];
  const emissor = tbs.value[comVersao ? 3 : 2];

  const sha256 = () => seq(oid(OID.sha256));
  const md = forge.md.sha256.create();
  md.update(certBin);
  const hashDoCertificado = md.digest().getBytes();

  const atributo = (tipo: string, valor: unknown) => seq(oid(tipo), set(valor));
  const atributos = [
    atributo(OID.contentType, oid(OID.data)),
    atributo(OID.messageDigest, octetos(paraBinario(e.hash))),
    // SigningCertificateV2 ::= SEQUENCE { certs SEQUENCE OF ESSCertIDv2 }
    // ESSCertIDv2 ::= SEQUENCE { (hashAlgorithm = sha256, omitido), certHash, issuerSerial }
    atributo(
      OID.signingCertificateV2,
      seq(seq(seq(octetos(hashDoCertificado), seq(seq(ctx(4, [emissor])), serie))))
    ),
  ]
    .map((a) => ({ a, bin: der(a) }))
    .sort((x, y) => compararDer(x.bin, y.bin))
    .map((x) => x.a);

  // a assinatura cobre os atributos codificados como SET (tag 0x31), não como [0]
  const mdAtributos = forge.md.sha256.create();
  mdAtributos.update(der(set(...atributos)));
  const assinatura: string = e.chavePrivada.sign(mdAtributos);

  const signerInfo = seq(
    inteiro(1),
    seq(emissor, serie),
    sha256(),
    ctx(0, atributos),
    seq(oid(OID.sha256ComRsa), nulo()),
    octetos(assinatura)
  );
  const certificados = [cert, ...(e.cadeiaDer ?? []).map(lerDer)];
  const signedData = seq(
    inteiro(1),
    set(sha256()),
    seq(oid(OID.data)),
    ctx(0, certificados),
    set(signerInfo)
  );
  return deBinario(der(seq(oid(OID.signedData), ctx(0, [signedData]))));
}
