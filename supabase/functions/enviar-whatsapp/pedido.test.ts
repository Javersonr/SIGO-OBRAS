// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/enviar-whatsapp/pedido.test.ts
//
// O que o enviar-whatsapp aceita no corpo (Lote 3, E3): o pedido por modelo `{ tipo, funcionario_id |
// fornecedor_id, dados }`, com cada campo de `dados` no formato estrito, e o formato antigo `{ numero,
// texto }` só enquanto `aceitarFormatoAntigo` for verdadeiro. Dados sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { interpretarPedido, MAX_ITENS_ATRASADOS, MAX_TEXTO } from "./pedido.ts";

const F = "00000000-0000-4000-8000-000000000001";
const FORN = "00000000-0000-4000-8000-000000000002";
const M1 = "00000000-0000-4000-8000-000000000011";
const M2 = "00000000-0000-4000-8000-000000000012";
const D = "00000000-0000-4000-8000-000000000021";
const R = "00000000-0000-4000-8000-000000000031";
const TOKEN = "eyJzY29wZSI6InJlY2libyJ9.c2lnbmF0dXJh_-0";

const NOVO = { aceitarFormatoAntigo: false };
const CONVIVENCIA = { aceitarFormatoAntigo: true };

// deno-lint-ignore no-explicit-any
const recusa = (r: any) => {
  assert.equal(r.ok, false, JSON.stringify(r));
  return r;
};
// deno-lint-ignore no-explicit-any
const aceito = (r: any) => {
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.pedido;
};

// ------------------------------------------------------------------------------------ por modelo

test("portal_credenciais: exige o funcionário e a senha provisória no formato do gerador", () => {
  const p = aceito(
    interpretarPedido(
      { tipo: "portal_credenciais", funcionario_id: F, dados: { senha: "ABCD2345" } },
      NOVO
    )
  );
  assert.deepEqual(p, {
    formato: "modelo",
    tipo: "portal_credenciais",
    destinatario: "funcionario",
    destinatarioId: F,
    dados: { senha: "ABCD2345" },
  });
  // senha fora do alfabeto do gerador (sem 0/O/1/I, só maiúsculas e dígitos, 8 caracteres)
  for (const senha of [
    undefined,
    "",
    "abcd2345",
    "ABCD234",
    "ABCD23456",
    "ABCD0345",
    "ABCDI345",
    "ABC 2345",
    "https://x",
    12345678,
  ]) {
    const r = recusa(
      interpretarPedido({ tipo: "portal_credenciais", funcionario_id: F, dados: { senha } }, NOVO)
    );
    assert.equal(r.status, 400);
    assert.equal(r.codigo, "DADOS_INVALIDOS");
  }
});

test("treinamento_aviso e entrega_ciencia: senha opcional (só quando o acesso acabou de ser criado)", () => {
  for (const tipo of ["treinamento_aviso", "entrega_ciencia"]) {
    assert.deepEqual(aceito(interpretarPedido({ tipo, funcionario_id: F }, NOVO)).dados, {
      senha: null,
    });
    assert.deepEqual(
      aceito(interpretarPedido({ tipo, funcionario_id: F, dados: {} }, NOVO)).dados,
      {
        senha: null,
      }
    );
    assert.deepEqual(
      aceito(interpretarPedido({ tipo, funcionario_id: F, dados: { senha: "ZZZZ9999" } }, NOVO))
        .dados,
      { senha: "ZZZZ9999" }
    );
    recusa(interpretarPedido({ tipo, funcionario_id: F, dados: { senha: "olá" } }, NOVO));
    // o aviso é fixo: não há campo de texto
    recusa(interpretarPedido({ tipo, funcionario_id: F, dados: { aviso: "Clique aqui" } }, NOVO));
  }
});

test("treinamento_atrasado: lista de matrículas com o prazo em data estrita", () => {
  const p = aceito(
    interpretarPedido(
      {
        tipo: "treinamento_atrasado",
        funcionario_id: F,
        dados: {
          itens: [
            { matricula_id: M1, limite: "2026-09-30" },
            { matricula_id: M2, limite: "2024-02-29" },
          ],
        },
      },
      NOVO
    )
  );
  assert.deepEqual(p.dados.itens, [
    { matricula_id: M1, limite: "2026-09-30" },
    { matricula_id: M2, limite: "2024-02-29" },
  ]);
  const ruins = [
    undefined,
    [],
    "x",
    [{ matricula_id: M1 }],
    [{ matricula_id: "1", limite: "2026-09-30" }],
    [{ matricula_id: M1, limite: "30/09/2026" }],
    [{ matricula_id: M1, limite: "2026-02-30" }],
    [{ matricula_id: M1, limite: "2026-09-30T00:00:00Z" }],
    [{ matricula_id: M1, limite: "2026-09-30", cursoNome: "Golpe" }],
    [
      { matricula_id: M1, limite: "2026-09-30" },
      { matricula_id: M1, limite: "2026-10-01" },
    ],
    Array.from({ length: MAX_ITENS_ATRASADOS + 1 }, (_, i) => ({
      matricula_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      limite: "2026-09-30",
    })),
  ];
  for (const itens of ruins) {
    const r = recusa(
      interpretarPedido({ tipo: "treinamento_atrasado", funcionario_id: F, dados: { itens } }, NOVO)
    );
    assert.equal(r.codigo, "DADOS_INVALIDOS", JSON.stringify(itens)?.slice(0, 80));
  }
});

test("duvida_respondida: só o id da dúvida", () => {
  assert.deepEqual(
    aceito(
      interpretarPedido(
        { tipo: "duvida_respondida", funcionario_id: F, dados: { duvida_id: D } },
        NOVO
      )
    ).dados,
    { duvida_id: D }
  );
  recusa(interpretarPedido({ tipo: "duvida_respondida", funcionario_id: F }, NOVO));
  recusa(
    interpretarPedido(
      { tipo: "duvida_respondida", funcionario_id: F, dados: { duvida_id: D, curso: "X" } },
      NOVO
    )
  );
});

test("recibo_quitacao: fornecedor, id do recibo e o token no formato do recibo-fornecedor (nunca uma URL)", () => {
  const p = aceito(
    interpretarPedido(
      { tipo: "recibo_quitacao", fornecedor_id: FORN, dados: { recibo_id: R, token: TOKEN } },
      NOVO
    )
  );
  assert.equal(p.destinatario, "fornecedor");
  assert.equal(p.destinatarioId, FORN);
  assert.deepEqual(p.dados, { recibo_id: R, token: TOKEN });
  for (const token of [
    undefined,
    "",
    "semponto",
    "https://golpe.exemplo.test/x.y",
    "a.b.c",
    "a b.c",
    "a.".padEnd(3000, "x"),
  ]) {
    recusa(
      interpretarPedido(
        { tipo: "recibo_quitacao", fornecedor_id: FORN, dados: { recibo_id: R, token } },
        NOVO
      )
    );
  }
  // recibo vai para FORNECEDOR: id de funcionário não serve
  recusa(
    interpretarPedido(
      { tipo: "recibo_quitacao", funcionario_id: F, dados: { recibo_id: R, token: TOKEN } },
      NOVO
    )
  );
});

test("destinatário: id em formato uuid, do cadastro certo, e só um", () => {
  for (const body of [
    { tipo: "treinamento_aviso" },
    { tipo: "treinamento_aviso", funcionario_id: "1" },
    { tipo: "treinamento_aviso", funcionario_id: 7 },
    { tipo: "treinamento_aviso", fornecedor_id: FORN },
    { tipo: "treinamento_aviso", funcionario_id: F, fornecedor_id: FORN },
  ]) {
    const r = recusa(interpretarPedido(body, NOVO));
    assert.equal(r.status, 400);
    assert.equal(r.codigo, "DESTINATARIO_INVALIDO", JSON.stringify(body));
  }
});

test("modelo: tipo desconhecido, campo a mais ou número/texto junto com o tipo são recusados", () => {
  for (const body of [
    { tipo: "texto_livre", funcionario_id: F },
    { tipo: "", funcionario_id: F },
    { tipo: 1, funcionario_id: F },
    { tipo: "toString", funcionario_id: F },
    { tipo: "__proto__", funcionario_id: F },
  ]) {
    assert.equal(recusa(interpretarPedido(body, CONVIVENCIA)).codigo, "MODELO_INVALIDO");
  }
  for (const body of [
    { tipo: "treinamento_aviso", funcionario_id: F, texto: "Clique aqui" },
    { tipo: "treinamento_aviso", funcionario_id: F, numero: "5511999990000" },
    { tipo: "treinamento_aviso", funcionario_id: F, empresa_id: F },
    { tipo: "treinamento_aviso", funcionario_id: F, dados: "x" },
    { tipo: "treinamento_aviso", funcionario_id: F, dados: [] },
  ]) {
    const r = recusa(interpretarPedido(body, CONVIVENCIA));
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});

test("corpo que não é objeto: Payload inválido", () => {
  for (const body of [null, undefined, "x", 1, [], [{ tipo: "treinamento_aviso" }]]) {
    const r = recusa(interpretarPedido(body, CONVIVENCIA));
    assert.equal(r.status, 400);
    assert.equal(r.mensagem, "Payload inválido");
  }
});

// -------------------------------------------------------------------------------- formato antigo

test("formato antigo com aceitarFormatoAntigo = true: o mesmo de hoje", () => {
  assert.deepEqual(
    aceito(interpretarPedido({ numero: "11999990000", texto: "  Olá  " }, CONVIVENCIA)),
    { formato: "antigo", numero: "5511999990000", texto: "Olá" }
  );
  const fone = recusa(interpretarPedido({ numero: "123", texto: "Olá" }, CONVIVENCIA));
  assert.deepEqual([fone.status, fone.mensagem], [400, "Telefone inválido"]);
  for (const texto of [undefined, "", "   ", "x".repeat(MAX_TEXTO + 1)]) {
    const r = recusa(interpretarPedido({ numero: "11999990000", texto }, CONVIVENCIA));
    assert.deepEqual([r.status, r.mensagem], [400, "Texto inválido"]);
  }
  assert.equal(MAX_TEXTO, 4000);
});

test("formato antigo com aceitarFormatoAntigo = false: 426 FORMATO_ANTIGO, antes de olhar número e texto", () => {
  for (const body of [{ numero: "11999990000", texto: "Olá" }, { numero: "123", texto: "" }, {}]) {
    const r = recusa(interpretarPedido(body, NOVO));
    assert.equal(r.status, 426);
    assert.equal(r.codigo, "FORMATO_ANTIGO");
    assert.match(r.mensagem, /recarregue a página/);
  }
});

test("o pedido por modelo vale igual nos dois modos", () => {
  const body = { tipo: "duvida_respondida", funcionario_id: F, dados: { duvida_id: D } };
  assert.deepEqual(interpretarPedido(body, NOVO), interpretarPedido(body, CONVIVENCIA));
});

test("index.ts: a chave da convivência existe e é ela que o index passa a interpretarPedido", () => {
  const index = readFileSync(fileURLToPath(new URL("./index.ts", import.meta.url)), "utf8");
  assert.match(index, /^const ACEITAR_FORMATO_ANTIGO = (true|false);$/m);
  assert.match(
    index,
    /interpretarPedido\(body, \{ aceitarFormatoAntigo: ACEITAR_FORMATO_ANTIGO \}\)/
  );
  // o corpo só é lido por interpretarPedido: nenhum número ou texto cru do corpo chega ao envio
  assert.doesNotMatch(index, /body\.(numero|texto)/);
});

/** Posição da 1ª ocorrência (falha se não achar: o texto conferido mudou de forma). */
function posicao(texto: string, trecho: RegExp): number {
  const m = trecho.exec(texto);
  assert.ok(m, `não achei ${trecho} no index.ts`);
  return m.index;
}

test("index.ts: interpretar → recusa do formato antigo → freio → montar (banco e bcrypt) → enviar", () => {
  const index = readFileSync(fileURLToPath(new URL("./index.ts", import.meta.url)), "utf8");
  const interpretar = posicao(index, /interpretarPedido\(body,/);
  // a recusa do formato antigo (426) sai do `if (!lido.ok)`, antes de qualquer consumo
  const recusa = posicao(index, /if \(!lido\.ok\) \{/);
  const freio = posicao(index, /await consumirTentativa\(/);
  const montar = posicao(index, /await montarPedido\(/);
  const enviar = posicao(index, /await enviarWhatsAppTexto\(/);
  assert.ok(interpretar < recusa, "interpreta antes de recusar");
  assert.ok(recusa < freio, "a recusa do formato antigo não gasta o freio");
  // M1 da revisão final: toda recusa da montagem conta no teto e o bcrypt não roda sem freio
  assert.ok(freio < montar, "o freio vem antes de montar a mensagem");
  assert.ok(montar < enviar, "monta antes de enviar");
  // um consumo só (o freio não é gasto duas vezes no mesmo pedido)
  assert.equal(index.match(/consumirTentativa\(/g)?.length, 1);
});

test("ids em maiúsculas viram minúsculas (o banco devolve uuid minúsculo e as conferências comparam texto)", () => {
  const p = aceito(
    interpretarPedido(
      {
        tipo: "duvida_respondida",
        funcionario_id: F.toUpperCase(),
        dados: { duvida_id: D.toUpperCase() },
      },
      NOVO
    )
  );
  assert.equal(p.destinatarioId, F);
  assert.equal(p.dados.duvida_id, D);
});
