import { test } from "node:test";
import assert from "node:assert/strict";
import {
  abrirPfx,
  dadosDoTitular,
  deBinario,
  ErroCertificado,
  paraBinario,
  situacaoDaValidade,
} from "./certificado.ts";
import {
  CNPJ_TESTE,
  CPF_RESPONSAVEL_TESTE,
  CPF_TESTE,
  forge,
  NOME_TESTE,
  pfxDeTeste,
  pfxECnpj,
  pfxECpf,
  pfxSenhaUtf8,
  RESPONSAVEL_TESTE,
} from "./testes/certificados-teste.ts";

test("paraBinario/deBinario fazem ida e volta, inclusive arquivo grande", () => {
  const bytes = new Uint8Array(70000).map((_, i) => (i * 7) % 256);
  assert.deepEqual(deBinario(paraBinario(bytes)), bytes);
});

test("e-CPF: nome, CPF, tipo, emissor, ICP-Brasil, série e validade", () => {
  const { bytes, senha } = pfxECpf({ serie: "00ff11" });
  const c = abrirPfx(bytes, senha, forge);
  assert.equal(c.titular.nome, NOME_TESTE);
  assert.equal(c.titular.cpf, CPF_TESTE);
  assert.equal(c.titular.tipo, "e-CPF");
  assert.equal(c.titular.documento, CPF_TESTE);
  assert.equal(c.titular.nomeNoCertificado, NOME_TESTE);
  assert.equal(c.titular.emissor, "AC TESTE SIGO");
  assert.equal(c.titular.icpBrasil, true);
  assert.equal(c.titular.numeroSerie, "00ff11");
  assert.ok(c.titular.validoAte.getTime() > Date.now());
  assert.equal(c.cadeiaDer.length, 1, "a AC vem como cadeia");
});

test("o DER do certificado é o mesmo que foi emitido (ida e volta exata)", () => {
  const { bytes, senha, cert } = pfxECpf();
  const c = abrirPfx(bytes, senha, forge);
  const original = deBinario(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes());
  assert.deepEqual(c.certificadoDer, original);
});

test("a chave privada assina e a chave pública do certificado confere", () => {
  const { bytes, senha } = pfxECpf();
  const c = abrirPfx(bytes, senha, forge);
  const md = forge.md.sha256.create();
  md.update("teste");
  const assinatura = c.chavePrivada.sign(md);
  const cert = forge.pki.certificateFromAsn1(forge.asn1.fromDer(paraBinario(c.certificadoDer)));
  assert.equal(cert.publicKey.verify(md.digest().getBytes(), assinatura), true);
});

test("e-CNPJ: o titular é o responsável (nome e CPF dos otherNames)", () => {
  const { bytes, senha } = pfxECnpj();
  const c = abrirPfx(bytes, senha, forge);
  assert.equal(c.titular.tipo, "e-CNPJ");
  assert.equal(c.titular.nome, RESPONSAVEL_TESTE);
  assert.equal(c.titular.cpf, CPF_RESPONSAVEL_TESTE);
  assert.equal(c.titular.documento, CNPJ_TESTE);
  assert.equal(c.titular.nomeNoCertificado, "EMPRESA DE TESTE LTDA");
});

test("sem otherNames: tipo e CPF pelo sufixo do CN; sem O=ICP-Brasil não é ICP", () => {
  const { bytes, senha } = pfxDeTeste({ cn: `JOSE SEM SAN:${CPF_TESTE}`, icp: false });
  const c = abrirPfx(bytes, senha, forge);
  assert.equal(c.titular.tipo, "e-CPF");
  assert.equal(c.titular.cpf, CPF_TESTE);
  assert.equal(c.titular.icpBrasil, false);
});

test("CN sem número: tipo outro, sem CPF, nome = CN", () => {
  const { bytes, senha } = pfxDeTeste({ cn: "Certificado Qualquer" });
  const c = abrirPfx(bytes, senha, forge);
  assert.equal(c.titular.tipo, "outro");
  assert.equal(c.titular.cpf, null);
  assert.equal(c.titular.nome, "Certificado Qualquer");
});

test("nome com acento no CN (UTF-8) chega certo", () => {
  const { bytes, senha } = pfxDeTeste({ cn: `JOÃO DA CONCEIÇÃO:${CPF_TESTE}` });
  assert.equal(abrirPfx(bytes, senha, forge).titular.nome, "JOÃO DA CONCEIÇÃO");
});

test("pfx cifrado com AES-256 (padrão novo do OpenSSL) também abre", () => {
  const { bytes, senha } = pfxECpf({ algoritmo: "aes256" });
  assert.equal(abrirPfx(bytes, senha, forge).titular.cpf, CPF_TESTE);
});

test("senha errada: SENHA_ERRADA", () => {
  const { bytes } = pfxECpf();
  assert.throws(
    () => abrirPfx(bytes, "outra", forge),
    (e: unknown) => e instanceof ErroCertificado && e.codigo === "SENHA_ERRADA"
  );
});

test("arquivo que não é PKCS#12: ARQUIVO_INVALIDO", () => {
  assert.throws(
    () => abrirPfx(new TextEncoder().encode("isto não é um pfx"), "x", forge),
    (e: unknown) => e instanceof ErroCertificado && e.codigo === "ARQUIVO_INVALIDO"
  );
});

test("pfx sem a chave privada: SEM_CHAVE", () => {
  const { bytes, senha } = pfxDeTeste({ cn: `SEM CHAVE:${CPF_TESTE}`, semChave: true });
  assert.throws(
    () => abrirPfx(bytes, senha, forge),
    (e: unknown) => e instanceof ErroCertificado && e.codigo === "SEM_CHAVE"
  );
});

test("CPF só de zeros no otherName não vale: usa o do CN", () => {
  const { cert } = pfxDeTeste({
    cn: `ZERADO:${CPF_TESTE}`,
    otherNames: [["2.16.76.1.3.1", "0".repeat(30)]],
  });
  assert.equal(dadosDoTitular(cert, forge).cpf, CPF_TESTE);
});

test("situacaoDaValidade", () => {
  const t = { validoDe: new Date("2026-01-01"), validoAte: new Date("2027-01-01") };
  assert.equal(situacaoDaValidade(t, new Date("2026-06-01")), "valido");
  assert.equal(situacaoDaValidade(t, new Date("2027-02-01")), "vencido");
  assert.equal(situacaoDaValidade(t, new Date("2025-12-01")), "ainda_nao_valido");
});

test("senha com acento (chave em UTF-8, como o OpenSSL 3 e o Windows gravam) abre", () => {
  for (const comMac of [true, false]) {
    const { bytes, senha } = pfxSenhaUtf8("Sinergia@ção1", comMac);
    const c = abrirPfx(bytes, senha, forge);
    assert.equal(c.titular.nome, "SENHA ACENTUADA TESTE", `comMac=${comMac}`);
  }
});

test("senha com acento errada continua SENHA_ERRADA", () => {
  for (const comMac of [true, false]) {
    const { bytes } = pfxSenhaUtf8("Sinergia@ção1", comMac);
    assert.throws(
      () => abrirPfx(bytes, "Sinergia@çao1", forge),
      (e: unknown) => e instanceof ErroCertificado && e.codigo === "SENHA_ERRADA",
      `comMac=${comMac}`
    );
  }
});
