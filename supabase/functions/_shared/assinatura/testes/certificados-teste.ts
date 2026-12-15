/**
 * Certificados A1 DE TESTE, gerados na hora com o node-forge (só para os testes; nada real).
 * Imitam a estrutura dos certificados ICP-Brasil: CN "NOME:CPF" (e-CPF) ou "RAZÃO:CNPJ" (e-CNPJ),
 * otherNames 2.16.76.1.3.x no subjectAltName e O=ICP-Brasil, emitidos por uma AC de teste.
 */
import forge from "node-forge";

export { forge };

const asn1 = forge.asn1;
const chaves = new Map<string, forge.pki.rsa.KeyPair>();

function parDeChaves(nome: string): forge.pki.rsa.KeyPair {
  let par = chaves.get(nome);
  if (!par) {
    par = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
    chaves.set(nome, par);
  }
  return par;
}

function otherName(oid: string, conteudo: string) {
  return asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(oid).getBytes()),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [
      asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, conteudo),
    ]),
  ]);
}

interface OpcoesCert {
  cn: string;
  otherNames?: [string, string][];
  icp?: boolean;
  /** dias de validade a partir de hoje (negativo = já vencido) */
  validadeDias?: number;
  serie?: string;
}

const AC_NOME = "AC TESTE SIGO";

function ac(icp: boolean) {
  const par = parDeChaves("ac");
  const cert = forge.pki.createCertificate();
  cert.publicKey = par.publicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 86400e3 * 365);
  cert.validity.notAfter = new Date(Date.now() + 86400e3 * 3650);
  const attrs = [
    { shortName: "C", value: "BR" },
    { shortName: "O", value: icp ? "ICP-Brasil" : "Teste" },
    { shortName: "CN", value: AC_NOME },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([{ name: "basicConstraints", cA: true }]);
  cert.sign(par.privateKey, forge.md.sha256.create());
  return { cert, par };
}

/** Certificado do titular emitido pela AC de teste, com a chave e a AC. */
export function certificadoDeTeste(o: OpcoesCert) {
  const icp = o.icp !== false;
  const raiz = ac(icp);
  const par = parDeChaves(o.cn);
  const cert = forge.pki.createCertificate();
  cert.publicKey = par.publicKey;
  cert.serialNumber = o.serie ?? "0a1b2c";
  const dias = o.validadeDias ?? 365;
  cert.validity.notBefore = new Date(Date.now() - 86400e3 * (dias < 0 ? 400 : 1));
  cert.validity.notAfter = new Date(Date.now() + 86400e3 * dias);
  cert.setSubject([
    { shortName: "C", value: "BR" },
    { shortName: "O", value: icp ? "ICP-Brasil" : "Teste" },
    { shortName: "CN", value: o.cn, valueTagClass: asn1.Type.UTF8 },
  ]);
  cert.setIssuer(raiz.cert.subject.attributes);
  const exts: unknown[] = [{ name: "keyUsage", digitalSignature: true, nonRepudiation: true }];
  if (o.otherNames?.length) {
    exts.push({
      id: "2.5.29.17",
      value: asn1.create(
        asn1.Class.UNIVERSAL,
        asn1.Type.SEQUENCE,
        true,
        o.otherNames.map(([oid, v]) => otherName(oid, v))
      ),
    });
  }
  cert.setExtensions(exts);
  cert.sign(raiz.par.privateKey, forge.md.sha256.create());
  return { cert, chave: par.privateKey, ac: raiz.cert };
}

/** .pfx (bytes) com a chave, o certificado e a AC; `algoritmo` do forge ("3des" ou "aes256"). */
export function pfxDeTeste(
  o: OpcoesCert & { senha?: string; algoritmo?: "3des" | "aes256"; semChave?: boolean }
): { bytes: Uint8Array; senha: string; cert: forge.pki.Certificate; ac: forge.pki.Certificate } {
  const { cert, chave, ac: raiz } = certificadoDeTeste(o);
  const senha = o.senha ?? "senha-de-teste";
  const p12 = forge.pkcs12.toPkcs12Asn1(o.semChave ? null : chave, [cert, raiz], senha, {
    algorithm: o.algoritmo ?? "3des",
  });
  const bin = asn1.toDer(p12).getBytes();
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, senha, cert, ac: raiz };
}

/**
 * .pfx como o OpenSSL 3 e o Windows gravam com senha acentuada: chave em AES-256 com a senha em
 * UTF-8 e MAC com a senha em UCS-2 (o que o PKCS#12 manda). `comMac: false` grava sem MAC.
 */
export function pfxSenhaUtf8(senha: string, comMac = true) {
  const { cert, chave, ac: raiz } = certificadoDeTeste({ cn: "SENHA ACENTUADA TESTE:12345678909" });
  const semMac = forge.pkcs12.toPkcs12Asn1(chave, [cert, raiz], forge.util.encodeUtf8(senha), {
    algorithm: "aes256",
    useMac: false,
  });
  // relê do DER: o forge deixa um item vazio no lugar do MAC
  const pfx = asn1.fromDer(asn1.toDer(semMac).getBytes());
  if (comMac) {
    const safeDer = pfx.value[1].value[1].value[0].value as string;
    const sal = forge.random.getBytesSync(8);
    const voltas = 2048;
    const sha1 = forge.md.sha1.create();
    const chaveMac = forge.pkcs12.generateKey(senha, new forge.util.ByteBuffer(sal), 3, voltas, 20);
    const hmac = forge.hmac.create();
    hmac.start(sha1, chaveMac);
    hmac.update(safeDer);
    const U = asn1.Class.UNIVERSAL;
    const T = asn1.Type;
    pfx.value.push(
      asn1.create(U, T.SEQUENCE, true, [
        asn1.create(U, T.SEQUENCE, true, [
          asn1.create(U, T.SEQUENCE, true, [
            asn1.create(U, T.OID, false, asn1.oidToDer(forge.pki.oids.sha1).getBytes()),
            asn1.create(U, T.NULL, false, ""),
          ]),
          asn1.create(U, T.OCTETSTRING, false, hmac.digest().getBytes()),
        ]),
        asn1.create(U, T.OCTETSTRING, false, sal),
        asn1.create(U, T.INTEGER, false, asn1.integerToDer(voltas).getBytes()),
      ])
    );
  }
  const bin = asn1.toDer(pfx).getBytes();
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, senha };
}

/** e-CPF de teste: CPF fictício válido em formato (não é de ninguém). */
export const CPF_TESTE = "12345678909";
export const NOME_TESTE = "FULANA DE TAL TESTE";

export function pfxECpf(
  extra: Partial<OpcoesCert> & { senha?: string; algoritmo?: "3des" | "aes256" } = {}
) {
  return pfxDeTeste({
    cn: `${NOME_TESTE}:${CPF_TESTE}`,
    otherNames: [["2.16.76.1.3.1", `01011980${CPF_TESTE}${"0".repeat(11)}`]],
    ...extra,
  });
}

export const CNPJ_TESTE = "11222333000181";
export const RESPONSAVEL_TESTE = "BELTRANO RESPONSAVEL TESTE";
export const CPF_RESPONSAVEL_TESTE = "98765432100";

export function pfxECnpj() {
  return pfxDeTeste({
    cn: `EMPRESA DE TESTE LTDA:${CNPJ_TESTE}`,
    otherNames: [
      ["2.16.76.1.3.4", `02021975${CPF_RESPONSAVEL_TESTE}${"0".repeat(11)}`],
      ["2.16.76.1.3.2", RESPONSAVEL_TESTE],
      ["2.16.76.1.3.3", CNPJ_TESTE],
    ],
  });
}
