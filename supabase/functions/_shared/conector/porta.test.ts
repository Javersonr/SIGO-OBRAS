// node --test supabase/functions/_shared/conector/porta.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  IP_DO_REPASSE,
  ipDeQuemChamou,
  mesmoRecurso,
  naUrlPublica,
  portaDaRequisicao,
  RECURSO_DIRETORIO,
} from "./porta.ts";
import { ipDaRequisicao } from "../limite-tentativas.ts";

const DIRETO = "https://abc.supabase.co/functions/v1/mcp";

test("portaDaRequisicao: só o valor exato do repasse", () => {
  assert.equal(portaDaRequisicao(new Headers({ "x-sigo-porta": "diretorio" })), "diretorio");
  assert.equal(portaDaRequisicao(new Headers({ "x-sigo-porta": "outra" })), "direta");
  assert.equal(portaDaRequisicao(new Headers()), "direta");
});

test("mesmoRecurso: os dois endereços do conector; nenhum outro", () => {
  assert.equal(mesmoRecurso(DIRETO, DIRETO), true);
  assert.equal(mesmoRecurso(`${RECURSO_DIRETORIO}/`, DIRETO), true);
  assert.equal(
    mesmoRecurso("https://api.sigoobras.com.br.evil.test/functions/v1/mcp", DIRETO),
    false
  );
  assert.equal(mesmoRecurso("https://api.sigoobras.com.br/outra", DIRETO), false);
  assert.equal(mesmoRecurso(null, DIRETO), false);
});

test("ipDeQuemChamou: pelo repasse, a entrada antes da dele; de outro lugar, a regra de sempre", () => {
  const ip = (xff: string | null) => {
    const req = new Request("https://x.test/", { headers: xff ? { "x-forwarded-for": xff } : {} });
    return { visto: ipDeQuemChamou(req), padrao: ipDaRequisicao(req) };
  };
  assert.equal(ip(`203.0.113.7, ${IP_DO_REPASSE}`).visto, "203.0.113.7");
  assert.equal(ip(`198.51.100.1, 203.0.113.7, ${IP_DO_REPASSE}`).visto, "203.0.113.7");
  // quem fala direto e se diz o repasse no meio da lista não muda nada
  for (const xff of [
    "203.0.113.7",
    `${IP_DO_REPASSE}, 203.0.113.7`,
    `198.51.100.1, ${IP_DO_REPASSE}, 203.0.113.7`,
    IP_DO_REPASSE,
    null,
  ]) {
    const r = ip(xff);
    assert.equal(r.visto, r.padrao, String(xff));
  }
});

test("naUrlPublica: troca só a origem", () => {
  assert.equal(
    naUrlPublica("https://abc.supabase.co/storage/v1/object/upload/sign/b/a%20b.pdf?token=x.y"),
    "https://api.sigoobras.com.br/storage/v1/object/upload/sign/b/a%20b.pdf?token=x.y"
  );
});
