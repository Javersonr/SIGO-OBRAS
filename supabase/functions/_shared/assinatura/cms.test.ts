import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { abrirPfx, paraBinario } from "./certificado.ts";
import { montarCms, OID } from "./cms.ts";
import { forge, pfxECpf } from "./testes/certificados-teste.ts";

const asn1 = forge.asn1;
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

function montar() {
  const { bytes, senha } = pfxECpf();
  const c = abrirPfx(bytes, senha, forge);
  const hash = new Uint8Array(sha256("conteúdo do pdf"));
  const der = montarCms({
    forge,
    hash,
    certificadoDer: c.certificadoDer,
    cadeiaDer: c.cadeiaDer,
    chavePrivada: c.chavePrivada,
  });
  const raiz = asn1.fromDer(paraBinario(der), { decodeBitStrings: false });
  return { c, hash, der, raiz };
}

const oidDe = (n: { value: string }) => asn1.derToOid(n.value);

test("ContentInfo signedData com SignedData versão 1, SHA-256 e conteúdo destacado", () => {
  const { raiz } = montar();
  assert.equal(oidDe(raiz.value[0]), OID.signedData);
  const sd = raiz.value[1].value[0];
  assert.equal(asn1.derToInteger(sd.value[0].value), 1);
  assert.equal(oidDe(sd.value[1].value[0].value[0]), OID.sha256);
  const encap = sd.value[2];
  assert.equal(encap.value.length, 1, "sem eContent: destacado");
  assert.equal(oidDe(encap.value[0]), OID.data);
});

test("certificados: o do titular primeiro e a cadeia, bytes idênticos", () => {
  const { raiz, c } = montar();
  const certs = raiz.value[1].value[0].value[3].value;
  assert.equal(certs.length, 2);
  assert.equal(asn1.toDer(certs[0]).getBytes(), paraBinario(c.certificadoDer));
  assert.equal(asn1.toDer(certs[1]).getBytes(), paraBinario(c.cadeiaDer[0]));
});

test("atributos assinados: messageDigest = hash, signingCertificateV2 = SHA-256 do certificado, ordem DER", () => {
  const { raiz, c, hash } = montar();
  const si = raiz.value[1].value[0].value[4].value[0];
  const attrs = si.value[3].value;
  const porOid = Object.fromEntries(
    attrs.map((a: { value: { value: string }[] }) => [oidDe(a.value[0]), a.value[1].value[0]])
  );
  assert.equal(oidDe(porOid[OID.contentType]), OID.data);
  assert.equal(porOid[OID.messageDigest].value, paraBinario(hash));
  const essCertId = porOid[OID.signingCertificateV2].value[0].value[0];
  assert.equal(essCertId.value[0].value, paraBinario(new Uint8Array(sha256(c.certificadoDer))));
  const codificados = attrs.map((a: unknown) => asn1.toDer(a).getBytes());
  assert.deepEqual([...codificados].sort(), codificados, "SET OF em ordem DER");
});

test("issuerAndSerialNumber do signerInfo é o do certificado", () => {
  const { raiz } = montar();
  const sd = raiz.value[1].value[0];
  const tbs = sd.value[3].value[0].value[0];
  const si = sd.value[4].value[0];
  assert.equal(asn1.toDer(si.value[1].value[0]).getBytes(), asn1.toDer(tbs.value[3]).getBytes());
  assert.equal(si.value[1].value[1].value, tbs.value[1].value);
});

test("a assinatura RSA confere com a chave pública sobre os atributos em SET", () => {
  const { raiz, c } = montar();
  const si = raiz.value[1].value[0].value[4].value[0];
  assert.equal(oidDe(si.value[4].value[0]), OID.sha256ComRsa);
  const comoSet = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, si.value[3].value);
  const md = forge.md.sha256.create();
  md.update(asn1.toDer(comoSet).getBytes());
  const cert = forge.pki.certificateFromAsn1(asn1.fromDer(paraBinario(c.certificadoDer)));
  assert.equal(cert.publicKey.verify(md.digest().getBytes(), si.value[5].value), true);
});

test("cabe na reserva de 16 KB do /Contents", () => {
  const { der } = montar();
  assert.ok(der.length < 16384, `CMS com ${der.length} bytes`);
});
