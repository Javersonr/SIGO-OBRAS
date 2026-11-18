// node --test supabase/functions/_shared/conector/conteudo-chat.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CARACTERES_POR_PARTE,
  decodificarBase64,
  LIMITE_BYTES_CHAT,
  MAX_CARACTERES_BASE64,
  MAX_NOME_CHAT,
  MAX_PARTES,
  nomeDaParte,
  RECOMENDADO_BYTES_CHAT,
  origemDoChat,
  parteAlinhada,
  pastaDasPartes,
  sha256Hex,
  validarPedidoChat,
} from "./conteudo-chat.ts";

const OP = "00000000-0000-4000-8000-000000000010";
const SHA = "a".repeat(64);
const texto = (b: Uint8Array) => new TextDecoder().decode(b);

const pedido = (extra: Record<string, unknown> = {}) => ({
  oportunidade_id: OP,
  nome: "Declaração de Não Vistoria.pdf",
  conteudo_base64: "JVBERi0xLjcK",
  sha256: SHA,
  ...extra,
});

test("decodificarBase64: base64 comum vira os bytes", () => {
  assert.equal(texto(decodificarBase64("JVBERi0xLjcK")!), "%PDF-1.7\n");
});

test("decodificarBase64: aceita prefixo data:, quebras de linha, espaços e base64url sem '='", () => {
  assert.equal(texto(decodificarBase64("data:application/pdf;base64,JVBERi0xLjcK")!), "%PDF-1.7\n");
  assert.equal(texto(decodificarBase64("JVBE\nRi0x\r\n LjcK\t")!), "%PDF-1.7\n");
  // "?>?" em base64 é "Pz4/" (com / ) e em base64url "Pz4_"
  assert.equal(texto(decodificarBase64("Pz4_")!), "?>?");
  assert.equal(texto(decodificarBase64("Pz4/")!), "?>?");
  // "ab" = "YWI=": sem o "=" final também vale
  assert.equal(texto(decodificarBase64("YWI")!), "ab");
  assert.equal(texto(decodificarBase64("YWI=")!), "ab");
});

test("decodificarBase64: vazio vira zero bytes (quem chama diz que está vazio)", () => {
  assert.equal(decodificarBase64("")!.length, 0);
  assert.equal(decodificarBase64("  \n ")!.length, 0);
});

test("decodificarBase64: o que não é base64 vira null", () => {
  for (const ruim of [
    null,
    undefined,
    42,
    {},
    "isto não é base64!",
    "YWJj*ZGVm",
    "YW=Jj", // "=" no meio
    "Y", // sobra de 1 caractere: não existe em base64
    "YWJjZ", // idem (5 = 4 + 1)
    "YWI==", // "=" demais
  ]) {
    assert.equal(decodificarBase64(ruim), null, String(ruim));
  }
});

test("sha256Hex: vetor conhecido de 'abc' e de vazio", async () => {
  assert.equal(
    await sha256Hex(new TextEncoder().encode("abc")),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  );
  assert.equal(
    await sha256Hex(new Uint8Array(0)),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  );
});

test("validarPedidoChat: pedido certo devolve os campos limpos", () => {
  const v = validarPedidoChat(
    pedido({
      oportunidade_id: OP.toUpperCase(),
      sha256: SHA.toUpperCase(),
      pasta: "  Envelope 02   – Habilitação ",
      categoria: null,
    })
  );
  assert.equal(v.ok, true);
  if (!v.ok) return;
  assert.equal(v.oportunidadeId, OP);
  assert.equal(v.nome, "Declaração de Não Vistoria.pdf");
  assert.equal(v.extensao, "pdf");
  assert.equal(v.sha256, SHA);
  assert.equal(v.pasta, "Envelope 02 – Habilitação");
  assert.equal(v.categoria, null);
  assert.equal(v.base64, "JVBERi0xLjcK");
});

test('validarPedidoChat: .xlsx e .docx valem, em qualquer caixa; o nome perde / \\ : * ? " < > |', () => {
  const x = validarPedidoChat(pedido({ nome: "Planilha Orçamentária.XLSX" }));
  assert.equal(x.ok && x.extensao, "xlsx");
  const d = validarPedidoChat(pedido({ nome: "Declarações.docx" }));
  assert.equal(d.ok && d.extensao, "docx");
  const n = validarPedidoChat(pedido({ nome: "Anexo IV/V: declarações?.pdf" }));
  assert.equal(n.ok && n.nome, "Anexo IV-V- declarações-.pdf");
});

test("validarPedidoChat: categoria do edital vale; outra coisa não", () => {
  const ok = validarPedidoChat(pedido({ categoria: "termo_referencia" }));
  assert.equal(ok.ok && ok.categoria, "termo_referencia");
  const ruim = validarPedidoChat(pedido({ categoria: "proposta" }));
  assert.equal(ruim.ok, false);
  if (!ruim.ok) assert.match(ruim.erros.join(" "), /categoria/);
});

test("validarPedidoChat: junta todos os erros de uma vez", () => {
  const v = validarPedidoChat({
    oportunidade_id: "abc",
    nome: "foto.jpg",
    conteudo_base64: 123,
    sha256: "123",
    pasta: "x".repeat(121),
  });
  assert.equal(v.ok, false);
  if (v.ok) return;
  const tudo = v.erros.join(" | ");
  assert.match(tudo, /oportunidade_id/);
  assert.match(tudo, /nome/);
  assert.match(tudo, /conteudo_base64/);
  assert.match(tudo, /sha256/);
  assert.match(tudo, /pasta/);
});

test("validarPedidoChat: nome ou pasta com quebra de linha não passam", () => {
  assert.equal(validarPedidoChat(pedido({ nome: "Decl\naracao.pdf" })).ok, false);
  assert.equal(validarPedidoChat(pedido({ pasta: "Envelope\n01" })).ok, false);
});

test("validarPedidoChat: nome vazio, só extensão ou longo demais não passam", () => {
  assert.equal(validarPedidoChat(pedido({ nome: "   " })).ok, false);
  assert.equal(validarPedidoChat(pedido({ nome: `${"a".repeat(200)}.pdf` })).ok, false);
});

test("validarPedidoChat: conteúdo acima do teto manda usar o link, sem decodificar nada", () => {
  const v = validarPedidoChat(pedido({ conteudo_base64: "A".repeat(MAX_CARACTERES_BASE64 + 4) }));
  assert.equal(v.ok, false);
  if (!v.ok) assert.match(v.erros.join(" "), /gerar_link_envio/);
  // o teto de caracteres cobre o limite de bytes com folga para quebras de linha
  assert.ok(MAX_CARACTERES_BASE64 >= Math.ceil(LIMITE_BYTES_CHAT / 3) * 4);
});

test("validarPedidoChat: parte e total_partes valem 1 sem nada; fora de 1..MAX_PARTES ou parte > total, não", () => {
  const um = validarPedidoChat(pedido());
  assert.equal(um.ok && `${um.parte}/${um.totalPartes}`, "1/1");
  assert.equal(um.ok && um.tamanho, null);
  assert.equal(um.ok && um.sha256Parte, null);
  const emPartes = { tamanho: 100_000, sha256_parte: "B".repeat(64) };
  const tres = validarPedidoChat(pedido({ parte: 2, total_partes: 3, ...emPartes }));
  assert.equal(tres.ok && `${tres.parte}/${tres.totalPartes}`, "2/3");
  assert.equal(tres.ok && tres.tamanho, 100_000);
  assert.equal(tres.ok && tres.sha256Parte, "b".repeat(64));
  for (const ruim of [
    { parte: 0 },
    { parte: 2 },
    { parte: 1.5, total_partes: 2 },
    { parte: 3, total_partes: 2 },
    { total_partes: MAX_PARTES + 1 },
    { parte: "1", total_partes: "2" },
  ]) {
    const v = validarPedidoChat(pedido({ ...emPartes, ...ruim }));
    assert.equal(v.ok, false, JSON.stringify(ruim));
    if (!v.ok)
      assert.ok(
        v.erros.every((e) => /^(parte|total_partes):/.test(e)),
        v.erros.join(" | ")
      );
  }
});

test("validarPedidoChat: em partes, tamanho e sha256_parte são obrigatórios; inválidos não passam", () => {
  const semNada = validarPedidoChat(pedido({ parte: 1, total_partes: 2 }));
  assert.equal(semNada.ok, false);
  if (!semNada.ok) {
    assert.match(semNada.erros.join(" "), /tamanho: obrigatório/);
    assert.match(semNada.erros.join(" "), /sha256_parte: obrigatório/);
  }
  for (const ruim of [{ tamanho: 0 }, { tamanho: 1.5 }, { tamanho: "10" }, { sha256_parte: "x" }]) {
    assert.equal(validarPedidoChat(pedido(ruim)).ok, false, JSON.stringify(ruim));
  }
  // numa chamada só os dois são opcionais, e o tamanho, quando vem, é conferido depois
  assert.equal(validarPedidoChat(pedido({ tamanho: 9 })).ok, true);
});

test("validarPedidoChat: nome até 150 (o corte do nomeParaExibir), para dois nomes longos não virarem um só", () => {
  assert.equal(MAX_NOME_CHAT, 150);
  assert.equal(validarPedidoChat(pedido({ nome: `${"a".repeat(146)}.pdf` })).ok, true);
  const longo = validarPedidoChat(pedido({ nome: `${"a".repeat(147)}.pdf` }));
  assert.equal(longo.ok, false);
  if (!longo.ok) assert.match(longo.erros.join(" "), /encurte o nome/);
});

test("limites: as partes cobrem o teto, e o recomendado fica bem abaixo dele", () => {
  assert.ok(MAX_PARTES * CARACTERES_POR_PARTE >= Math.ceil(LIMITE_BYTES_CHAT / 3) * 4);
  assert.ok(RECOMENDADO_BYTES_CHAT < LIMITE_BYTES_CHAT / 2);
});

test("parteAlinhada: pedaço do meio fecha em múltiplo de 4 e não tem '='", () => {
  assert.equal(parteAlinhada("JVBERi0x"), true);
  assert.equal(parteAlinhada("JVBE\nRi0x"), true); // quebra de linha não conta
  assert.equal(parteAlinhada("JVBERi0"), false);
  assert.equal(parteAlinhada("YWI="), false);
  assert.equal(CARACTERES_POR_PARTE % 4, 0);
});

test("pastaDasPartes: dentro da pasta da empresa, por autorização, SHA-256 e total de partes", () => {
  const E = "00000000-0000-4000-8000-000000000001";
  const A = "00000000-0000-4000-8000-0000000000a1";
  assert.equal(pastaDasPartes(E, A, SHA, 3), `${E}/conector-partes/${A}/${SHA}-3`);
  assert.equal(nomeDaParte(7), "parte-007");
});

test("origemDoChat: mesma pasta e mesmo nome (sem caixa) dão a mesma origem; outra pasta, outra", async () => {
  const a = await origemDoChat("Declaração.pdf", "Envelope 02 – Habilitação");
  const b = await origemDoChat("DECLARAÇÃO.PDF", "envelope 02 – habilitação");
  const c = await origemDoChat("Declaração.pdf", null);
  assert.match(a, /^chat:[0-9a-f]{24}$/);
  assert.equal(a, b);
  assert.notEqual(a, c);
});
