// node --test supabase/functions/_shared/financeiro/pix-boleto.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  crc16Pix,
  extrairChavesPix,
  lerLinhaDigitavel,
  lerPixCopiaECola,
  normalizarChavePix,
  validarCnpj,
  vencimentoDoFator,
} from "./pix-boleto.ts";
import {
  formatarCnpjTeste,
  formatarCpfTeste,
  gerarCnpj,
  gerarCpf,
  LINHA_ARRECADACAO,
  LINHA_BANCARIA,
  PIX_EXEMPLO,
} from "./teste-ajudantes.ts";

const CPF = gerarCpf("123456789");
const CNPJ = gerarCnpj("112223330001");

test("crc16Pix: valor de verificação do CRC-16/CCITT-FALSE", () => {
  assert.equal(crc16Pix("123456789"), "29B1");
});

test("copia e cola inventado: chave, valor, nome, cidade, txid", () => {
  const texto = `pague: ${PIX_EXEMPLO} obrigado`;
  const r = lerPixCopiaECola(texto);
  assert.ok(r && r.ok);
  assert.equal(r.chave, "pix@exemplo.com.br");
  assert.equal(r.tipoChave, "email");
  assert.equal(r.valor, 1250);
  assert.equal(r.nome, "FORNECEDOR EXEMPLO");
  assert.equal(r.cidade, "CIDADE");
  assert.equal(r.txid, "***");
  assert.equal(r.bruto, PIX_EXEMPLO);
  assert.equal(texto.slice(r.inicio, r.fim), PIX_EXEMPLO);
});

test("copia e cola: trocar um caractere antes do 6304 dá ok:false (CRC)", () => {
  const ruim = PIX_EXEMPLO.replace("FORNECEDOR", "FORNECEDQR");
  const r = lerPixCopiaECola(ruim);
  assert.ok(r && !r.ok);
  assert.match(r.erro, /crc/i);
});

test("copia e cola: sem br.gov.bcb.pix é ignorado; sem ocorrência é null", () => {
  assert.equal(lerPixCopiaECola("numero 000201 qualquer"), null);
  assert.equal(lerPixCopiaECola("nada aqui"), null);
});

test("copia e cola: CRC minúsculo vale; uma ocorrência ok vence a ruim", () => {
  const minusc = PIX_EXEMPLO.slice(0, -4) + "7e78";
  assert.ok(lerPixCopiaECola(minusc)?.ok);
  const ruim = PIX_EXEMPLO.replace("FORNECEDOR", "FORNECEDQR");
  const r = lerPixCopiaECola(`${ruim}\n${PIX_EXEMPLO}`);
  assert.ok(r && r.ok);
});

test("linha bancária inventada fecha: valor, vencimento, dígitos", () => {
  const r = lerLinhaDigitavel(`boleto ${LINHA_BANCARIA} 1.250`);
  assert.ok(r && r.ok);
  assert.equal(r.tipo, "bancario");
  assert.equal(r.valor, 1250);
  assert.equal(r.vencimento, "2026-12-10");
  assert.equal(r.digitos, "00190000090123456789701234567897516560000125000");
  assert.equal(r.bruto, LINHA_BANCARIA);
});

test("linha de arrecadação inventada fecha: valor 359,90 e sem vencimento", () => {
  const r = lerLinhaDigitavel(LINHA_ARRECADACAO);
  assert.ok(r && r.ok);
  assert.equal(r.tipo, "arrecadacao");
  assert.equal(r.valor, 359.9);
  assert.equal(r.vencimento, null);
});

test("DV trocado dá ok:false; 44 dígitos não é linha digitável", () => {
  const r = lerLinhaDigitavel("00190.00009 01234.567897 01234.567898 5 16560000125000");
  assert.ok(r && !r.ok);
  const r2 = lerLinhaDigitavel("00190.00009 01234.567897 01234.567897 6 16560000125000");
  assert.ok(r2 && !r2.ok);
  assert.equal(lerLinhaDigitavel("12345678901234567890123456789012345678901234"), null);
  assert.equal(lerLinhaDigitavel("sem codigo"), null);
});

test("fator de vencimento: 0000 e inválidos são null; ciclo novo", () => {
  assert.equal(vencimentoDoFator("0000"), null);
  assert.equal(vencimentoDoFator("0999"), null);
  assert.equal(vencimentoDoFator("abcd"), null);
  assert.equal(vencimentoDoFator("1000"), "2025-02-22");
  assert.equal(vencimentoDoFator("1656"), "2026-12-10");
  assert.equal(vencimentoDoFator("9999"), "2049-10-13");
});

test("validarCnpj", () => {
  assert.equal(validarCnpj(CNPJ), true);
  assert.equal(validarCnpj(formatarCnpjTeste(CNPJ)), true);
  assert.equal(validarCnpj(CNPJ.slice(0, 13) + (Number(CNPJ[13]) ? "0" : "1")), false);
  assert.equal(validarCnpj("11111111111111"), false);
});

test("chaves: e-mail e aleatória em qualquer lugar; pontuação final fora; sem repetir", () => {
  const uuid = "123e4567-e89b-12d3-a456-426614174000";
  const r = extrairChavesPix(
    `manda p/ Pix@Exemplo.com.br, ou ${uuid}. De novo pix@exemplo.com.br;`
  );
  assert.deepEqual(
    r.map((c) => [c.tipo, c.chave, c.normalizada]),
    [
      ["email", "Pix@Exemplo.com.br", "pix@exemplo.com.br"],
      ["aleatoria", uuid, uuid],
    ]
  );
  assert.equal(extrairChavesPix("123e4567e89b12d3a456426614174000").length, 0);
});

test("chaves numéricas: com rótulo valem; sem rótulo não (CPF documento, telefone de contato)", () => {
  assert.deepEqual(
    extrairChavesPix(`PIX: ${formatarCpfTeste(CPF)}`).map((c) => [c.tipo, c.normalizada]),
    [["cpf", CPF]]
  );
  assert.equal(extrairChavesPix(`chave pix cpf ${CPF}`)[0].tipo, "cpf");
  assert.equal(extrairChavesPix(`Pix (CNPJ): ${formatarCnpjTeste(CNPJ)}`)[0].tipo, "cnpj");
  const tel = extrairChavesPix("chave celular (11) 98765-4321");
  assert.deepEqual([tel[0].tipo, tel[0].normalizada], ["telefone", "+5511987654321"]);
  assert.equal(
    extrairChavesPix(
      `Favorecido: Fornecedor Exemplo, CPF ${formatarCpfTeste(CPF)}, PIX pix@exemplo.com.br`
    ).length,
    1
  );
  assert.equal(extrairChavesPix("Contato (11) 98765-4321").length, 0);
  assert.equal(extrairChavesPix("Contato (11) 98765-4321 para duvidas").length, 0);
});

test("chaves numéricas sozinhas na linha, só sem outras chaves", () => {
  assert.equal(extrairChavesPix(`150 reais\n${formatarCnpjTeste(CNPJ)}`)[0].tipo, "cnpj");
  assert.equal(extrairChavesPix(`${CPF}.`)[0].tipo, "cpf");
  assert.equal(extrairChavesPix(`${CPF}\npix@exemplo.com.br`).length, 1);
  assert.equal(extrairChavesPix(`(11) 98765-4321`)[0].tipo, "telefone");
});

test("CPF x telefone: 11 dígitos sem formatação", () => {
  const cpf = extrairChavesPix(`PIX ${CPF}`)[0];
  assert.equal(cpf.tipo, "cpf");
  assert.ok(cpf.avisos.length > 0);
  const tel = extrairChavesPix("PIX 11987654321");
  assert.equal(tel[0]?.tipo, "telefone");
  assert.equal(tel[0].normalizada, "+5511987654321");
  assert.equal(extrairChavesPix("PIX 11187654321").length, 0);
  assert.equal(extrairChavesPix("PIX (01) 98765-4321").length, 0);
  assert.equal(extrairChavesPix("PIX 1198765432").length, 1);
  assert.equal(extrairChavesPix("PIX 119876543").length, 0);
});

test("copia e cola e linha digitável não são relidos como chave", () => {
  assert.equal(extrairChavesPix(`${PIX_EXEMPLO}\n${LINHA_BANCARIA}`).length, 0);
});

test("normalizarChavePix", () => {
  assert.equal(normalizarChavePix("email", "A@B.com"), "a@b.com");
  assert.equal(normalizarChavePix("cpf", formatarCpfTeste(CPF)), CPF);
  assert.equal(normalizarChavePix("telefone", "5511987654321"), "+5511987654321");
  assert.equal(normalizarChavePix("telefone", "(11) 98765-4321"), "+5511987654321");
  assert.equal(
    normalizarChavePix("aleatoria", "123E4567-E89B-12D3-A456-426614174000"),
    "123e4567-e89b-12d3-a456-426614174000"
  );
});
