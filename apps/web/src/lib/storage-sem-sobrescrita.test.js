import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative, sep } from "node:path";
import { describe, it, expect } from "vitest";

/**
 * Desde a migração 0190, o usuário do app só LÊ e ENVIA arquivo novo no Storage: trocar
 * (UPDATE, upsert) e apagar (DELETE) ficam com o servidor (service role). O banco recusa o
 * resto, e a tela falharia só em produção. Este teste lê o código do site e do SDK e acusa
 * antes: chamada que troca, move ou apaga arquivo do Storage pelo navegador. (Copiar para um
 * caminho novo, sem upsert, só precisa de envio e continua valendo.)
 *
 * Única exceção: Segurança do Trabalho → Contratação renomeia os anexos do candidato com
 * storage.move() no bucket contratacao, que manteve UPDATE e DELETE na 0190. Precisa de outra?
 * Faça pelo servidor (edge function com service role) ou crie a policy do bucket numa migração
 * e acrescente aqui, explicando o porquê.
 */
const raiz = (caminho) => fileURLToPath(new URL(caminho, import.meta.url));
const PASTAS = [raiz("../"), raiz("../../../../shared/sdk/src/")];
const REPO = raiz("../../../../");

const PERMITIDOS = new Set(["apps/web/src/components/seguranca/ContratacaoTab.jsx:move"]);

// storage.from(x).remove( / .move( / .update(  — também com quebra de linha no meio
const CHAMADA_STORAGE = /storage\s*\.from\([^)]*\)\s*\.(remove|move|update)\s*\(/g;
const UPSERT = /\bupsert\s*:\s*true\b/g;

function arquivosDeCodigo(pasta) {
  return readdirSync(pasta, { recursive: true })
    .map(String)
    .filter((nome) => /\.(js|jsx|ts|tsx)$/.test(nome) && !/\.test\./.test(nome))
    .filter((nome) => !nome.split(/[\\/]/).includes("node_modules"))
    .map((nome) => join(pasta, nome));
}

const ARQUIVOS = PASTAS.flatMap(arquivosDeCodigo).map((caminho) => ({
  nome: relative(REPO, caminho).split(sep).join("/"),
  texto: readFileSync(caminho, "utf8"),
}));

const linhaDe = (texto, indice) => texto.slice(0, indice).split("\n").length;

describe("Storage pelo navegador só lê e envia arquivo novo (0190)", () => {
  it("lê o código do site e do SDK", () => {
    expect(ARQUIVOS.some((a) => a.nome === "shared/sdk/src/integrations.js")).toBe(true);
    expect(ARQUIVOS.some((a) => a.nome.startsWith("apps/web/src/pages/"))).toBe(true);
  });

  it("nenhuma tela troca, move ou apaga arquivo do Storage (fora a exceção da Contratação)", () => {
    const achados = ARQUIVOS.flatMap(({ nome, texto }) =>
      [...texto.matchAll(CHAMADA_STORAGE)]
        .filter((m) => !PERMITIDOS.has(`${nome}:${m[1]}`))
        .map((m) => `${nome}:${linhaDe(texto, m.index)} → .${m[1]}()`)
    );
    expect(achados).toEqual([]);
  });

  it("nenhum envio pede upsert (sobrescrever arquivo que já existe)", () => {
    const achados = ARQUIVOS.flatMap(({ nome, texto }) =>
      [...texto.matchAll(UPSERT)].map((m) => `${nome}:${linhaDe(texto, m.index)}`)
    );
    expect(achados).toEqual([]);
  });

  it("a exceção da Contratação continua existindo (senão, tirar da lista e da 0190)", () => {
    const contratacao = ARQUIVOS.find(
      (a) => a.nome === "apps/web/src/components/seguranca/ContratacaoTab.jsx"
    );
    expect([...contratacao.texto.matchAll(CHAMADA_STORAGE)].map((m) => m[1])).toEqual(["move"]);
  });

  it("a regra acha as chamadas proibidas, também quebradas em várias linhas", () => {
    const exemplo = [
      "await supabase.storage.from('anexos-oportunidade').remove([caminho]);",
      "await supabase.storage",
      "  .from(bucket)",
      "  .update(caminho, arquivo);",
      "await sigo.storage.from(b).upload(c, f, { upsert: true });",
    ].join("\n");
    expect([...exemplo.matchAll(CHAMADA_STORAGE)].map((m) => m[1])).toEqual(["remove", "update"]);
    expect([...exemplo.matchAll(UPSERT)]).toHaveLength(1);
    // enviar e gerar link não são barrados
    expect([..."storage.from(b).upload(c, f, { upsert: false })".matchAll(UPSERT)]).toHaveLength(0);
    expect([..."storage.from(b).createSignedUrl(c, 60)".matchAll(CHAMADA_STORAGE)]).toHaveLength(0);
  });
});
