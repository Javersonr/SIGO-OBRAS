// node --test supabase/functions/_shared/habilitacao/selecao-documentos.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { copiaEstaEmDia, selecionarDocumentos } from "./selecao-documentos.ts";

const HOJE = "2026-12-21";
const doc = (id: string, tipo: string, validade: string | null = null) => ({
  id,
  tipo,
  nome: id,
  arquivo_ref: "x",
  numero: null,
  validade,
});
const ids = (l: readonly { id: string }[]) => l.map((d) => d.id);
const selecionar = (p: Partial<Parameters<typeof selecionarDocumentos>[0]>) =>
  selecionarDocumentos({
    documentos: [],
    hojeISO: HOJE,
    tipos: null,
    documentoIds: null,
    exigidos: new Set(),
    comCopia: new Set(),
    ...p,
  });

test("padrão: só os exigidos no edital e os essenciais; 'outro' e os demais tipos ficam de fora", () => {
  const r = selecionar({
    documentos: [
      doc("fgts", "crf_fgts"),
      doc("alvara", "alvara"),
      doc("balanco", "balanco_dre"),
      doc("casamento", "outro"),
      doc("cat", "certidao_crea_pf"),
    ],
    exigidos: new Set(["alvara", "outro"]),
  });
  assert.deepEqual(ids(r.copiar), ["fgts", "alvara"]);
  assert.deepEqual(r.escolher, []);
  // falta o que está no escopo e não tem documento; nunca "outro"
  assert.ok(r.faltam.includes("cnd_federal"));
  assert.ok(!r.faltam.includes("alvara") && !r.faltam.includes("outro"));
  assert.ok(!r.faltam.includes("balanco_dre"), "o edital não pediu balanço");
});

test("padrão: tipo com dois em vigor não é copiado, volta para escolher; o vencido não conta", () => {
  const r = selecionar({
    documentos: [
      doc("a1", "crf_fgts"),
      doc("a2", "crf_fgts"),
      doc("b1", "cnd_federal"),
      doc("b2", "cnd_federal", "2026-01-01"),
    ],
  });
  assert.deepEqual(ids(r.copiar), ["b1"]);
  assert.deepEqual(ids(r.vencidos), ["b2"]);
  assert.deepEqual(
    r.escolher.map((e) => [e.tipo, ids(e.documentos)]),
    [["crf_fgts", ["a1", "a2"]]]
  );
});

test("padrão: tipo em que o usuário já escolheu está resolvido: segue só o escolhido", () => {
  const r = selecionar({
    documentos: [doc("a1", "crf_fgts"), doc("a2", "crf_fgts")],
    comCopia: new Set(["a2"]),
  });
  assert.deepEqual(ids(r.copiar), ["a2"]);
  assert.deepEqual(r.escolher, []);
});

test("tipos: todos os em vigor de cada tipo pedido; 'outro' nunca, nem com cópia na pasta", () => {
  const r = selecionar({
    documentos: [
      doc("a1", "crf_fgts"),
      doc("a2", "crf_fgts"),
      doc("o1", "outro"),
      doc("o2", "outro"),
    ],
    tipos: ["procuracao", "outro", "crf_fgts"],
    comCopia: new Set(["o1"]),
  });
  assert.deepEqual(ids(r.copiar), ["a1", "a2"]);
  assert.deepEqual(
    r.escolher.map((e) => [e.tipo, ids(e.documentos)]),
    [["outro", ["o1", "o2"]]]
  );
  assert.deepEqual(r.faltam, ["procuracao"]);
  // "outro" pedido e sem nenhum documento: não há o que escolher, falta
  assert.deepEqual(selecionar({ tipos: ["outro"] }).faltam, ["outro"]);
});

test("documento_ids: exatamente esses, de qualquer tipo; vencido e fora da biblioteca saem à parte", () => {
  const r = selecionar({
    documentos: [
      doc("a1", "crf_fgts"),
      doc("o1", "outro"),
      doc("v1", "alvara", "2026-01-01"),
      doc("a2", "crf_fgts"),
    ],
    documentoIds: ["o1", "sumiu", "a1", "v1"],
  });
  assert.deepEqual(ids(r.copiar), ["a1", "o1"]);
  assert.deepEqual(ids(r.vencidos), ["v1"]);
  assert.deepEqual(r.foraDaBiblioteca, ["sumiu"]);
  assert.deepEqual([r.faltam, r.escolher], [[], []]);
});

test("copiaEstaEmDia: só com folga de 5 minutos depois da última mudança do documento", () => {
  const doc = "2026-12-01T10:00:00.000Z";
  assert.equal(copiaEstaEmDia("2026-12-01T10:05:00+00:00", doc), true);
  assert.equal(copiaEstaEmDia("2026-12-01T10:04:59+00:00", doc), false, "mudou durante a cópia?");
  assert.equal(copiaEstaEmDia("2026-11-30T10:00:00+00:00", doc), false, "trocado depois da cópia");
  // na dúvida, não está em dia: copia de novo
  for (const [a, b] of [
    [null, doc],
    [doc, undefined],
    ["ontem", doc],
    [doc, 5],
  ]) {
    assert.equal(copiaEstaEmDia(a, b), false);
  }
});

test("escolha já feita que vence antes da sessão, com outro documento que vale nela: o usuário escolhe de novo", () => {
  const documentos = [
    doc("a", "cnd_municipal", "2026-12-30"),
    doc("b", "cnd_municipal", "2027-03-01"),
  ];
  const base = { documentos, exigidos: new Set(["cnd_municipal"]), comCopia: new Set(["a"]) };
  const r = selecionar({ ...base, sessaoISO: "2027-01-10" });
  assert.deepEqual(ids(r.copiar), []);
  assert.deepEqual(
    r.escolher.map((e) => [e.tipo, ids(e.documentos)]),
    [["cnd_municipal", ["a", "b"]]]
  );
  // a escolha vale na sessão (ou não há sessão): continua resolvida
  assert.deepEqual(ids(selecionar({ ...base, sessaoISO: "2026-12-28" }).copiar), ["a"]);
  assert.deepEqual(ids(selecionar(base).copiar), ["a"]);
  // nenhum outro vale na sessão: a escolha fica (o aviso de renovar é da ferramenta)
  const soVencendo = [
    doc("a", "cnd_municipal", "2026-12-30"),
    doc("c", "cnd_municipal", "2027-01-02"),
  ];
  assert.deepEqual(
    ids(selecionar({ ...base, documentos: soVencendo, sessaoISO: "2027-01-10" }).copiar),
    ["a"]
  );
});

test("o tipo 'outro' em vigor é só listado no padrão; com tipos ou documento_ids, não", () => {
  const documentos = [
    doc("licenca", "outro"),
    doc("velha", "outro", "2026-01-01"),
    doc("fgts", "crf_fgts"),
  ];
  assert.deepEqual(ids(selecionar({ documentos }).outros), ["licenca"]);
  assert.deepEqual(selecionar({ documentos, tipos: ["crf_fgts"] }).outros, []);
  assert.deepEqual(selecionar({ documentos, documentoIds: ["licenca"] }).outros, []);
  assert.deepEqual(ids(selecionar({ documentos, documentoIds: ["licenca"] }).copiar), ["licenca"]);
});
