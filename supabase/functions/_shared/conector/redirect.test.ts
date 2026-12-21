// node --test supabase/functions/_shared/conector/redirect.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classificarRedirect,
  destinoDoRedirect,
  recursoCanonico,
  redirectConfere,
} from "./redirect.ts";

test("classificarRedirect: só os callbacks do Claude e loopback /callback", () => {
  assert.equal(classificarRedirect("https://claude.ai/api/mcp/auth_callback"), "claude");
  assert.equal(classificarRedirect("https://claude.com/api/mcp/auth_callback"), "claude");
  assert.equal(classificarRedirect("http://localhost:53682/callback"), "loopback");
  assert.equal(classificarRedirect("http://127.0.0.1/callback"), "loopback");
  assert.equal(classificarRedirect("http://[::1]:9000/callback"), "loopback");
  assert.equal(classificarRedirect("https://evil.example/api/mcp/auth_callback"), null);
  assert.equal(classificarRedirect("https://claude.ai/api/mcp/auth_callback?x=1"), null);
  assert.equal(classificarRedirect("http://localhost:1/outra"), null);
  assert.equal(classificarRedirect("https://localhost/callback"), null);
  assert.equal(classificarRedirect("http://localhost.evil.com/callback"), null);
  assert.equal(classificarRedirect("http://user:pw@localhost/callback"), null);
  assert.equal(classificarRedirect(42), null);
});

test("classificarRedirect: callbacks do ChatGPT (estável e por conexão)", () => {
  assert.equal(
    classificarRedirect("https://chatgpt.com/connector_platform_oauth_redirect"),
    "chatgpt"
  );
  assert.equal(classificarRedirect("https://chatgpt.com/connector/oauth/abc_123-XY"), "chatgpt");
  // fora do formato do ChatGPT: id vazio, subpasta, query, fragmento, http, porta, outro host
  assert.equal(classificarRedirect("https://chatgpt.com/connector/oauth/"), null);
  assert.equal(classificarRedirect("https://chatgpt.com/connector/oauth/a/b"), null);
  assert.equal(classificarRedirect("https://chatgpt.com/connector/oauth/%2e%2e"), null);
  assert.equal(classificarRedirect("https://chatgpt.com/connector/oauth/abc?x=1"), null);
  assert.equal(
    classificarRedirect("https://chatgpt.com/connector_platform_oauth_redirect#x"),
    null
  );
  assert.equal(classificarRedirect("http://chatgpt.com/connector_platform_oauth_redirect"), null);
  assert.equal(
    classificarRedirect("https://chatgpt.com:8443/connector_platform_oauth_redirect"),
    null
  );
  assert.equal(
    classificarRedirect("https://chatgpt.com.evil.example/connector_platform_oauth_redirect"),
    null
  );
  assert.equal(
    classificarRedirect("https://evil.example/https://chatgpt.com/connector/oauth/abc"),
    null
  );
  assert.equal(classificarRedirect("https://chatgpt.com/connector/oauth/" + "a".repeat(129)), null);
});

test("redirectConfere: ChatGPT é exato, como o Claude", () => {
  const est = ["https://chatgpt.com/connector_platform_oauth_redirect"];
  assert.equal(redirectConfere(est, "https://chatgpt.com/connector_platform_oauth_redirect"), true);
  assert.equal(redirectConfere(est, "https://chatgpt.com/connector/oauth/abc"), false);
  const con = ["https://chatgpt.com/connector/oauth/abc"];
  assert.equal(redirectConfere(con, "https://chatgpt.com/connector/oauth/abc"), true);
  assert.equal(redirectConfere(con, "https://chatgpt.com/connector/oauth/abd"), false);
});

test("redirectConfere: loopback ignora a porta; Claude é exato", () => {
  const loop = ["http://localhost:1111/callback"];
  assert.equal(redirectConfere(loop, "http://localhost:2222/callback"), true);
  assert.equal(redirectConfere(loop, "http://127.0.0.1:2222/callback"), false);
  const web = ["https://claude.ai/api/mcp/auth_callback"];
  assert.equal(redirectConfere(web, "https://claude.ai/api/mcp/auth_callback"), true);
  assert.equal(redirectConfere(web, "https://claude.com/api/mcp/auth_callback"), false);
  assert.equal(redirectConfere(web, "https://evil.example/cb"), false);
});

test("recursoCanonico: minúsculas, sem barra final, sem fragmento", () => {
  assert.equal(
    recursoCanonico("https://FPY.supabase.co/functions/v1/mcp/"),
    "https://fpy.supabase.co/functions/v1/mcp"
  );
  assert.equal(
    recursoCanonico("https://fpy.supabase.co:443/functions/v1/mcp#x"),
    "https://fpy.supabase.co/functions/v1/mcp"
  );
  assert.equal(recursoCanonico("ftp://x/y"), null);
  assert.equal(recursoCanonico("não é url"), null);
});

test("destinoDoRedirect: rótulo para a tela", () => {
  assert.equal(destinoDoRedirect("https://claude.ai/api/mcp/auth_callback"), "claude.ai");
  assert.equal(destinoDoRedirect("http://localhost:5/callback"), "Programa neste computador");
  assert.equal(
    destinoDoRedirect("https://chatgpt.com/connector_platform_oauth_redirect"),
    "chatgpt.com"
  );
});
