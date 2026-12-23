// node --test supabase/functions/_shared/conector/envio-direto.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  envioDiretoLigado,
  impressaoDoPedido,
  lerPedidoEnvioDireto,
  marcaDoEnvioDireto,
  sha256Base64url,
} from "./envio-direto.ts";

const OP = "00000000-0000-4000-8000-000000000010";
const AT = "00000000-0000-4000-8000-000000000020";
const SHA = "uU0nuZNNPgilLlLX2n2r-sSE7-N6U4D6ZVe-_rYh2sU";
const arquivo = (extra: Record<string, unknown> = {}) => ({
  id: "file-1",
  name: "Edital PE 12.pdf",
  mimeType: "application/pdf",
  size: 1000,
  digest: { algorithm: "sha-256", value: SHA },
  ...extra,
});
const erros = (args: Record<string, unknown>) => {
  const r = lerPedidoEnvioDireto(args);
  return r.ok ? [] : r.erros;
};

test("lerPedidoEnvioDireto: oportunidade com pasta e categoria; atestado sem", () => {
  const r = lerPedidoEnvioDireto({ oportunidade_id: OP, arquivo: arquivo(), categoria: "edital" });
  assert.deepEqual(r, {
    ok: true,
    pedido: {
      alvo: "oportunidade",
      alvoId: OP,
      arquivo: { nome: "Edital PE 12.pdf", categoria: "edital", pasta: null, tipo: "pdf" },
      fileId: "file-1",
      tamanho: 1000,
      sha256: SHA,
    },
  });
  const a = lerPedidoEnvioDireto({ atestado_id: AT, arquivo: arquivo() });
  assert.equal(a.ok && a.pedido.alvo, "atestado");
});

test("lerPedidoEnvioDireto: tipo desconhecido do app passa; tipo que contradiz o nome, não", () => {
  assert.deepEqual(
    erros({ oportunidade_id: OP, arquivo: arquivo({ mimeType: "application/octet-stream" }) }),
    []
  );
  assert.match(
    erros({ oportunidade_id: OP, arquivo: arquivo({ mimeType: "image/png" }) }).join(),
    /não combina/
  );
});

test("lerPedidoEnvioDireto: recusas com frase para o usuário", () => {
  const casos: [Record<string, unknown>, RegExp][] = [
    [{ arquivo: arquivo() }, /oportunidade_id ou atestado_id/],
    [{ oportunidade_id: OP, atestado_id: AT, arquivo: arquivo() }, /só um dos dois/],
    [{ oportunidade_id: "x", arquivo: arquivo() }, /oportunidade_id é obrigatório/],
    [{ oportunidade_id: OP }, /anexe um PDF/],
    [{ oportunidade_id: OP, arquivo: arquivo({ size: 0 }) }, /vazio/],
    [{ oportunidade_id: OP, arquivo: arquivo({ size: 60 * 1048576 }) }, /60 MB.*até 50 MB/],
    [{ atestado_id: AT, arquivo: arquivo({ size: 30 * 1048576 }) }, /até 25 MB/],
    [{ oportunidade_id: OP, arquivo: arquivo({ name: "foto.png" }) }, /\.pdf ou \.xlsx/],
    [
      { oportunidade_id: OP, arquivo: arquivo({ digest: { algorithm: "md5", value: SHA } }) },
      /sha-256/,
    ],
    [{ oportunidade_id: OP, arquivo: arquivo({ data: "AAAA" }) }, /campos não aceitos: data/],
    [{ oportunidade_id: OP, arquivo: arquivo(), outro: 1 }, /Campos não aceitos: outro/],
    [{ atestado_id: AT, arquivo: arquivo(), pasta: "X" }, /atestado não leva/],
    [{ oportunidade_id: OP, arquivo: arquivo(), categoria: "x" }, /categoria/],
  ];
  for (const [args, re] of casos) assert.match(erros(args).join(" | "), re);
});

test("impressaoDoPedido: não depende da ordem das chaves; muda com qualquer valor", async () => {
  const a = await impressaoDoPedido("t", { x: 1, y: { b: 2, a: [1, { d: 1, c: 2 }] } });
  assert.equal(await impressaoDoPedido("t", { y: { a: [1, { c: 2, d: 1 }], b: 2 }, x: 1 }), a);
  assert.notEqual(await impressaoDoPedido("t", { x: 2, y: { b: 2, a: [1, { d: 1, c: 2 }] } }), a);
  assert.notEqual(
    await impressaoDoPedido("outra", { x: 1, y: { b: 2, a: [1, { d: 1, c: 2 }] } }),
    a
  );
});

test("sha256Base64url: base64url sem '='", async () => {
  const b = new TextEncoder().encode("arquivo");
  assert.equal(await sha256Base64url(b), createHash("sha256").update(b).digest("base64url"));
});

test("marcaDoEnvioDireto: link comum (sem marca) → null", () => {
  assert.equal(marcaDoEnvioDireto([{ indice: 1, nome: "a.pdf" }]), null);
  assert.equal(marcaDoEnvioDireto(null), null);
  const m = { pedido: "p", tamanho: 1, sha256: SHA };
  assert.deepEqual(marcaDoEnvioDireto([{ indice: 1, envio_direto: m }]), m);
});

test("envioDiretoLigado: desligado, só contas de teste, todos", () => {
  assert.deepEqual(envioDiretoLigado("", "a@x.test"), {
    anuncia: false,
    paraEstaConta: false,
    porConta: false,
  });
  assert.deepEqual(envioDiretoLigado(" A@x.test , b@x.test", "a@X.test"), {
    anuncia: true,
    paraEstaConta: true,
    porConta: true,
  });
  assert.equal(envioDiretoLigado("a@x.test", "c@x.test").paraEstaConta, false);
  assert.deepEqual(envioDiretoLigado("todos", "c@x.test"), {
    anuncia: true,
    paraEstaConta: true,
    porConta: false,
  });
});
