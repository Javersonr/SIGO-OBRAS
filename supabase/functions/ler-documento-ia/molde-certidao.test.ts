import { test } from "node:test";
import assert from "node:assert/strict";
import {
  faltasCertidao,
  normalizarCertidao,
  promptCertidao,
  SCHEMA_CERTIDAO,
} from "./molde-certidao.ts";

test("normaliza a certidão lida", () => {
  const { resultado: c, avisos } = normalizarCertidao({
    tipo: "cnd_municipal",
    nome: "CND Municipal de Exemplo",
    numero: "2025/000123",
    orgao_emissor: "Prefeitura Municipal de Exemplo",
    uf: "mg",
    municipio: "Exemplo",
    emissao: "01/12/2026",
    validade: "2027-01-30",
    avisos: [],
  });
  assert.deepEqual(c, {
    tipo: "cnd_municipal",
    nome: "CND Municipal de Exemplo",
    numero: "2025/000123",
    orgao_emissor: "Prefeitura Municipal de Exemplo",
    uf: "MG",
    municipio: "Exemplo",
    emissao: "2026-12-01",
    validade: "2027-01-30",
  });
  assert.deepEqual(avisos, []);
  assert.deepEqual(faltasCertidao(c), []);
});

test("tipo fora da lista vira outro; nome cai no rótulo; emissão depois da validade sai", () => {
  const { resultado: c, avisos } = normalizarCertidao({
    tipo: "certidão de casamento",
    nome: null,
    emissao: "2027-02-01",
    validade: "2027-01-01",
  });
  assert.equal(c.tipo, "outro");
  assert.equal(c.nome, "Documento");
  assert.equal(c.emissao, null);
  assert.equal(c.validade, "2027-01-01");
  assert.ok(avisos.some((x) => x.includes("emissão")));
  assert.deepEqual(faltasCertidao(c), ["o tipo do documento"]);

  const fgts = normalizarCertidao({ tipo: "crf_fgts" }).resultado;
  assert.equal(fgts.nome, "CRF do FGTS");
  // certidão sem validade é fraca; documento (contrato social) sem validade não
  assert.deepEqual(faltasCertidao(fgts), ["a validade"]);
  assert.deepEqual(faltasCertidao(normalizarCertidao({ tipo: "contrato_social" }).resultado), []);
});

test("schema estrito e prompt com a lista de tipos", () => {
  const s = SCHEMA_CERTIDAO as { required: string[]; properties: Record<string, unknown> };
  assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
  assert.ok(promptCertidao().includes("cndt_trabalhista"));
});
