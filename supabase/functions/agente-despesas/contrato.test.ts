// node --test supabase/functions/agente-despesas/contrato.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hashGrupo,
  hashMensagem,
  respostaErro,
  respostaOk,
  statusDoCodigo,
  validarEntrada,
} from "./contrato.ts";

const AGORA = new Date("2026-12-01T13:10:00Z");
const LOTE_ID = "123e4567-e89b-12d3-a456-426614174000";
const HEX = "a".repeat(64);

function lote(extra: Record<string, unknown> = {}) {
  return {
    chave: HEX,
    grupo: "120363000000000001@g.us",
    remetente: { chave: HEX, nome: "Pessoa Exemplo" },
    mensagens: [
      {
        id: "3EB0000000000000000A",
        enviada_em: "2026-12-01T13:05:10Z",
        tipo: "texto",
        texto: "PIX R$ 150,00",
        arquivo: null,
        recusa: null,
      },
    ],
    ...extra,
  };
}
const abrir = (l: unknown) => ({ versao: 1, acao: "abrir_lote", lote: l });
const msg = (extra: Record<string, unknown>) => ({
  id: "m1",
  enviada_em: "2026-12-01T13:05:10Z",
  tipo: "texto",
  texto: "oi",
  arquivo: null,
  recusa: null,
  ...extra,
});

test("hashes iguais aos vetores do Anexo A", async () => {
  assert.equal(
    await hashGrupo("120363000000000001@g.us"),
    "b03352f6673a87dee969fb6bb1dd943fc684e5e061cd0a11feca8328a336df26"
  );
  assert.equal(
    await hashGrupo("  120363000000000001@G.US "),
    "b03352f6673a87dee969fb6bb1dd943fc684e5e061cd0a11feca8328a336df26"
  );
  assert.equal(
    await hashMensagem("120363000000000001@g.us", "3EB0000000000000000A"),
    "111a1da426d94b5e2187a0cc884b6f1f991918fdc92864c835e307b3f8054b2e"
  );
});

test("entrada mínima de cada ação é aceita", () => {
  for (const acao of ["estado", "documentos_aguardando", "limpeza"]) {
    const r = validarEntrada(acao as never, { versao: 1, acao }, AGORA);
    assert.ok(r.ok, acao);
  }
  assert.ok(validarEntrada("abrir_lote", abrir(lote()), AGORA).ok);
  assert.ok(
    validarEntrada("ler_item", { versao: 1, acao: "ler_item", lote_id: LOTE_ID, indice: 0 }, AGORA)
      .ok
  );
  const c = validarEntrada(
    "concluir_lote",
    { versao: 1, acao: "concluir_lote", lote_id: LOTE_ID },
    AGORA
  );
  assert.ok(c.ok);
  assert.equal(c.entrada.forcar, false);
  const p = validarEntrada("pendencias", { versao: 1, acao: "pendencias" }, AGORA);
  assert.ok(p.ok);
  assert.equal(p.entrada.limite_por_lista, 500);
  assert.ok(
    validarEntrada(
      "registrar_edicao",
      {
        versao: 1,
        acao: "registrar_edicao",
        grupo: "120363000000000001@g.us",
        mensagem_id: "3EB0000000000000000A",
        evento: "editada",
        em: "2026-12-01T13:20:00Z",
      },
      AGORA
    ).ok
  );
  assert.ok(
    validarEntrada(
      "ligar_documento",
      { versao: 1, acao: "ligar_documento", documento_id: LOTE_ID, transacao_id: LOTE_ID },
      AGORA
    ).ok
  );
  assert.ok(
    validarEntrada(
      "descartar_documento",
      { versao: 1, acao: "descartar_documento", documento_id: LOTE_ID, motivo: "Não é despesa" },
      AGORA
    ).ok
  );
});

test("campo desconhecido, inclusive empresa_id e texto em registrar_edicao", () => {
  let r = validarEntrada("estado", { versao: 1, acao: "estado", empresa_id: LOTE_ID }, AGORA);
  assert.ok(!r.ok);
  assert.deepEqual([r.codigo, r.campo], ["campo_desconhecido", "empresa_id"]);
  r = validarEntrada(
    "registrar_edicao",
    {
      versao: 1,
      acao: "registrar_edicao",
      grupo: "120363000000000001@g.us",
      mensagem_id: "x",
      evento: "apagada",
      em: "2026-12-01T13:20:00Z",
      texto: "novo texto",
    },
    AGORA
  );
  assert.ok(!r.ok);
  assert.deepEqual([r.codigo, r.campo], ["campo_desconhecido", "texto"]);
  r = validarEntrada("abrir_lote", abrir(lote({ extra: 1 })), AGORA);
  assert.ok(!r.ok);
  assert.equal(r.codigo, "campo_desconhecido");
  assert.equal(r.campo, "lote.extra");
  r = validarEntrada(
    "abrir_lote",
    abrir(lote({ mensagens: [msg({ empresa_id: LOTE_ID })] })),
    AGORA
  );
  assert.ok(!r.ok);
  assert.equal(r.campo, "lote.mensagens[0].empresa_id");
});

test("limites: texto, mensagens, data, grupo, hash, mime, tamanho", () => {
  const falha = (l: unknown, campo: string) => {
    const r = validarEntrada("abrir_lote", abrir(l), AGORA);
    assert.ok(!r.ok, campo);
    assert.equal(r.codigo, "entrada_invalida", campo);
    assert.equal(r.campo, campo);
  };
  falha(lote({ mensagens: [msg({ texto: "x".repeat(10001) })] }), "lote.mensagens[0].texto");
  assert.ok(
    validarEntrada(
      "abrir_lote",
      abrir(lote({ mensagens: [msg({ texto: "x".repeat(10000) })] })),
      AGORA
    ).ok
  );
  falha(lote({ mensagens: [] }), "lote.mensagens");
  falha(
    lote({ mensagens: Array.from({ length: 11 }, (_, i) => msg({ id: "m" + i })) }),
    "lote.mensagens"
  );
  assert.ok(
    validarEntrada(
      "abrir_lote",
      abrir(lote({ mensagens: Array.from({ length: 10 }, (_, i) => msg({ id: "m" + i })) })),
      AGORA
    ).ok
  );
  falha(
    lote({ mensagens: [msg({ enviada_em: "2026-11-23T13:00:00Z" })] }),
    "lote.mensagens[0].enviada_em"
  );
  falha(
    lote({ mensagens: [msg({ enviada_em: "2026-12-01T13:21:00Z" })] }),
    "lote.mensagens[0].enviada_em"
  );
  falha(lote({ mensagens: [msg({ enviada_em: "ontem" })] }), "lote.mensagens[0].enviada_em");
  falha(lote({ grupo: "120363000000000001" }), "lote.grupo");
  falha(lote({ chave: "abc" }), "lote.chave");
  falha(lote({ remetente: { chave: "xyz", nome: "A" } }), "lote.remetente.chave");
  falha(lote({ mensagens: [msg({ id: "a b" }), msg({ id: "x" })] }), "lote.mensagens[0].id");
  falha(lote({ mensagens: [msg({ id: "m1" }), msg({ id: "m1" })] }), "lote.mensagens[1].id");
  falha(lote({ mensagens: [msg({ tipo: "video" })] }), "lote.mensagens[0].tipo");
  falha(lote({ mensagens: [msg({ recusa: "outro" })] }), "lote.mensagens[0].recusa");
  const arq = (extra: Record<string, unknown>) =>
    msg({
      tipo: "documento",
      texto: null,
      arquivo: {
        nome: "boleto.pdf",
        mime: "application/pdf",
        tamanho: 1000,
        sha256: HEX,
        ...extra,
      },
    });
  assert.ok(validarEntrada("abrir_lote", abrir(lote({ mensagens: [arq({})] })), AGORA).ok);
  falha(lote({ mensagens: [arq({ mime: "image/heic" })] }), "lote.mensagens[0].arquivo.mime");
  falha(lote({ mensagens: [arq({ sha256: "123" })] }), "lote.mensagens[0].arquivo.sha256");
  falha(lote({ mensagens: [arq({ sha256: null })] }), "lote.mensagens[0].arquivo.sha256");
  falha(lote({ mensagens: [arq({ tamanho: -1 })] }), "lote.mensagens[0].arquivo.tamanho");
  falha(
    lote({
      mensagens: [
        { ...msg({}), arquivo: { nome: "a", mime: "application/pdf", tamanho: 1, sha256: HEX } },
      ],
    }),
    "lote.mensagens[0].arquivo"
  );
  // recusa preenchida: sha256 pode ser nulo e o mime pode ser qualquer um bem formado
  const recusado = msg({
    tipo: "imagem",
    texto: null,
    recusa: "formato",
    arquivo: { nome: "foto.heic", mime: "image/heic", tamanho: 1000, sha256: null },
  });
  assert.ok(validarEntrada("abrir_lote", abrir(lote({ mensagens: [recusado] })), AGORA).ok);
});

test("nome do remetente: vazio vira Participante, corta em 80, sem caractere de controle", () => {
  const r = validarEntrada(
    "abrir_lote",
    abrir(lote({ remetente: { chave: HEX, nome: "  " } })),
    AGORA
  );
  assert.ok(r.ok);
  assert.equal(r.entrada.lote.remetente.nome, "Participante");
  const r2 = validarEntrada(
    "abrir_lote",
    abrir(lote({ remetente: { chave: HEX, nome: "A\u0000B" + "x".repeat(100) } })),
    AGORA
  );
  assert.ok(r2.ok);
  assert.equal(r2.entrada.lote.remetente.nome.length, 80);
  assert.ok(!r2.entrada.lote.remetente.nome.includes("\u0000"));
});

test("outras ações: tipos e tamanhos", () => {
  const e = (acao: string, extra: Record<string, unknown>) =>
    validarEntrada(acao as never, { versao: 1, acao, ...extra }, AGORA);
  assert.ok(!e("ler_item", { lote_id: "nao-uuid", indice: 0 }).ok);
  assert.ok(!e("ler_item", { lote_id: LOTE_ID, indice: -1 }).ok);
  assert.ok(!e("ler_item", { lote_id: LOTE_ID, indice: 1.5 }).ok);
  assert.ok(!e("concluir_lote", { lote_id: LOTE_ID, forcar: "sim" }).ok);
  assert.ok(!e("pendencias", { limite_por_lista: 0 }).ok);
  assert.ok(!e("pendencias", { limite_por_lista: 2001 }).ok);
  assert.ok(e("pendencias", { limite_por_lista: 2000 }).ok);
  assert.ok(!e("buscar_despesas", {}).ok);
  assert.ok(!e("buscar_despesas", { texto: null, valor: null }).ok);
  assert.ok(!e("buscar_despesas", { texto: "a", valor: null }).ok);
  assert.ok(!e("buscar_despesas", { texto: "x".repeat(61), valor: null }).ok);
  assert.ok(!e("buscar_despesas", { texto: null, valor: 0 }).ok);
  assert.ok(e("buscar_despesas", { texto: "pintura", valor: null }).ok);
  assert.ok(e("buscar_despesas", { valor: 300.5 }).ok);
  assert.ok(!e("descartar_documento", { documento_id: LOTE_ID, motivo: "ab" }).ok);
  assert.ok(!e("descartar_documento", { documento_id: LOTE_ID, motivo: "x".repeat(301) }).ok);
  assert.ok(
    !e("registrar_edicao", {
      grupo: "120363000000000001@g.us",
      mensagem_id: "x",
      evento: "outro",
      em: "2026-12-01T13:20:00Z",
    }).ok
  );
});

test("respostas: ok leva success, versão e modo; erro leva codigo e campo; status dos códigos", () => {
  assert.deepEqual(respostaOk("real", { a: 1 }), { success: true, versao: 1, modo: "real", a: 1 });
  assert.deepEqual(respostaErro("entrada_invalida", "campo ruim", "lote.grupo"), {
    success: false,
    error: "campo ruim",
    codigo: "entrada_invalida",
    campo: "lote.grupo",
  });
  assert.deepEqual(respostaErro("nao_autorizado", "x"), {
    success: false,
    error: "x",
    codigo: "nao_autorizado",
  });
  assert.equal(statusDoCodigo("nao_autorizado"), 401);
  assert.equal(statusDoCodigo("grupo_nao_cadastrado"), 403);
  assert.equal(statusDoCodigo("lote_nao_encontrado"), 404);
  assert.equal(statusDoCodigo("itens_pendentes"), 409);
  assert.equal(statusDoCodigo("modo_mudou"), 409);
  assert.equal(statusDoCodigo("corpo_grande"), 413);
  assert.equal(statusDoCodigo("limite"), 429);
  assert.equal(statusDoCodigo("indisponivel"), 503);
  assert.equal(statusDoCodigo("despesa_invalida"), 400);
});
