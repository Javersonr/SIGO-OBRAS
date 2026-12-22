// node --test supabase/functions/mcp/catalogo.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { catalogoDaPorta } from "./catalogo.ts";
import { FERRAMENTAS } from "./ferramentas.ts";
import { exigenciaDaFerramenta, NEGAR } from "../_shared/conector/permissoes-ferramentas.ts";
import { montarDeps, OP, sc } from "./testes/deps-habilitacao.ts";
import { gravaEmOportunidade } from "./trava-obra.ts";

const nomes = (porta: "direta" | "diretorio", envio: boolean) =>
  catalogoDaPorta(porta, envio).ferramentas.map((f) => f.def.name);

test("porta direta: o catálogo de sempre, com ou sem o envio direto ligado", () => {
  assert.deepEqual(
    nomes("direta", false),
    FERRAMENTAS.map((f) => f.def.name)
  );
  assert.deepEqual(nomes("direta", true), nomes("direta", false));
});

test("porta do diretório: sem o base64; enviar_arquivo só para quem está liberado", () => {
  assert.equal(nomes("diretorio", false).includes("anexar_arquivo_do_chat"), false);
  assert.equal(nomes("diretorio", false).includes("enviar_arquivo"), false);
  assert.equal(nomes("diretorio", false).length, 23);
  const com = nomes("diretorio", true);
  assert.equal(com.length, 24);
  assert.equal(com.includes("enviar_arquivo"), true);
  assert.equal(com.includes("anexar_arquivo_do_chat"), false);
  assert.notDeepEqual(exigenciaDaFerramenta("enviar_arquivo", {}), NEGAR);
});

test("porta do diretório: tudo que grava em oportunidade recusa a que já virou obra, inclusive o envio direto", async () => {
  const { ferramentas } = catalogoDaPorta("diretorio", true);
  for (const f of ferramentas.filter(gravaEmOportunidade)) {
    const props = f.def.inputSchema.properties as Record<string, unknown>;
    assert.ok("confirmar_ganha" in props, f.def.name);
  }
  const enviar = ferramentas.find((f) => f.def.name === "enviar_arquivo")!;
  const arquivo = {
    id: "file-1",
    name: "Edital.pdf",
    mimeType: "application/pdf",
    size: 10,
    digest: { algorithm: "sha-256", value: "A".repeat(43) },
  };
  const m = montarDeps((c) =>
    c.tabela === "projeto"
      ? { data: [{ id: OP, nome: "Obra Teste", status_nome: "Em andamento" }] }
      : undefined
  );
  // nas duas chamadas do envio: antes de pedir o arquivo e antes de registrar
  for (const requestState of [null, OP]) {
    const deps = { ...m.deps, chamada: { enviaArquivo: true, requestState } };
    const r = await enviar.executar({ oportunidade_id: OP, arquivo }, deps);
    assert.equal(sc(r).motivo, "ja_virou_obra");
    assert.equal(r.resultado.pedidoDeEnvio, undefined);
  }
  assert.equal(
    m.fake.chamadas.some((c) => c.tabela !== "projeto"),
    false,
    "nem o link de envio é criado"
  );
});

test("regras do diretório: título, anotações, nome curto e texto que não manda contornar nada", () => {
  // a especificação MCP reserva destructiveHint:false para quem só acrescenta
  const soAcrescenta = [
    "gerar_link_envio",
    "adicionar_nota",
    "cadastrar_atestado",
    "registrar_proposta",
  ];
  for (const envio of [false, true]) {
    const c = catalogoDaPorta("diretorio", envio);
    for (const { def } of c.ferramentas) {
      assert.ok(def.title, def.name);
      assert.ok(def.name.length <= 64, def.name);
      if (def.annotations.readOnlyHint) continue;
      assert.equal(def.annotations.destructiveHint, !soAcrescenta.includes(def.name), def.name);
    }
    const tudo = JSON.stringify([
      c.instrucoes,
      c.ferramentas.map((f) => f.def),
      c.prompts.map((p) => [p.description, p.montar({})]),
    ]);
    // nada sobre bloqueio de rede, nem sobre outras ferramentas e conectores; nem o nome da ferramenta ausente
    assert.doesNotMatch(tudo, /anexar_arquivo_do_chat|base64|\bcurl\b|\b403\b|bloquei|sandbox/i);
    assert.doesNotMatch(tudo, /outr[ao]s? (ferramenta|conector)/i);
    assert.equal(/enviar_arquivo/.test(tudo), envio);
  }
});

test("instruções: cada porta fala só das ferramentas que tem, dentro do teto", () => {
  for (const [porta, envio] of [
    ["direta", false],
    ["diretorio", false],
    ["diretorio", true],
  ] as const) {
    const c = catalogoDaPorta(porta, envio);
    const tem = new Set(c.ferramentas.map((f) => f.def.name));
    const citadas =
      c.instrucoes.match(
        /\b(?:anexar|gerar|enviar|registrar|importar|ler|status|cadastrar)_[a-z_]+/g
      ) ?? [];
    for (const n of citadas) assert.ok(tem.has(n), `${porta}: ${n}`);
    assert.ok(c.instrucoes.length <= 4400, `${porta}: ${c.instrucoes.length}`);
  }
});

test("página pública do conector: cita todas as ferramentas do diretório e nenhuma a mais", () => {
  const html = readFileSync(
    new URL("../../../apps/web/public/conector/index.html", import.meta.url),
    "utf8"
  );
  const citadas = [...html.matchAll(/<code>([a-z_]+)<\/code>/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(citadas)].sort(), nomes("diretorio", true).sort());
});
