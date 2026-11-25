// node --test supabase/functions/_shared/conector/origem.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { origemPermitida } from "./origem.ts";

test("origemPermitida: sem Origin passa (servidor a servidor)", () => {
  assert.equal(origemPermitida(null), true);
  assert.equal(origemPermitida(""), true);
});

test("origemPermitida: SIGO, Claude, ChatGPT e programa local", () => {
  for (const o of [
    "https://www.sigoobras.com.br",
    "https://sigoobras.com.br",
    "https://claude.ai",
    "https://claude.com",
    "https://chatgpt.com",
    "http://localhost:6274",
    "http://127.0.0.1",
    "http://[::1]:9000",
  ]) {
    assert.equal(origemPermitida(o), true, o);
  }
});

test("origemPermitida: parecidos e outros sites são recusados", () => {
  for (const o of [
    "https://chatgpt.com.evil.example",
    "https://evil-chatgpt.com",
    "http://chatgpt.com",
    "https://chatgpt.com:8443",
    "https://chat.openai.com",
    "https://claude.ai.evil.example",
    "https://evil.example",
    "https://localhost",
    "null",
  ]) {
    assert.equal(origemPermitida(o), false, o);
  }
});
