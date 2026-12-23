// A página do campo (/campo/), montada à parte: abre num celular simples sem baixar o SIGO inteiro.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import autoprefixer from "autoprefixer";
import { build as esbuild } from "esbuild";
import tailwindcss from "tailwindcss";
import { defineConfig, loadEnv } from "vite";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const FIXOS = path.join(aqui, "campo/public");
const MARCA = "@versao-do-campo@"; // vira o resumo do conteúdo: mesma página, mesma versão, nada para baixar de novo

/** Escreve o sw.js com a lista dos arquivos desta versão, para a página abrir sem internet. */
const trabalhador = (env) => ({
  name: "sw-do-campo",
  apply: "build",
  enforce: "post",
  async generateBundle(_, pacote) {
    const resumo = createHash("sha256");
    const fixos = readdirSync(FIXOS);
    for (const nome of fixos) resumo.update(nome).update(readFileSync(path.join(FIXOS, nome)));
    const feitos = Object.values(pacote).sort((a, b) => a.fileName.localeCompare(b.fileName));
    for (const f of feitos) resumo.update(f.fileName).update(f.code ?? f.source);
    const versao = resumo.digest("hex").slice(0, 10);
    for (const f of feitos) if (f.code) f.code = f.code.replaceAll(MARCA, versao);

    const arquivos = [...feitos.map((f) => f.fileName), ...fixos].map((nome) => `/campo/${nome}`);
    const { outputFiles } = await esbuild({
      entryPoints: [path.join(aqui, "src/campo/sw.js")],
      bundle: true,
      minify: true,
      write: false,
      target: "es2020",
      define: {
        __VERSAO__: JSON.stringify(versao),
        __ARQUIVOS__: JSON.stringify(arquivos),
        __FUNCAO__: JSON.stringify(`${env.VITE_SUPABASE_URL}/functions/v1/portal-campo`),
        __CHAVE__: JSON.stringify(env.VITE_SUPABASE_ANON_KEY ?? ""),
      },
    });
    this.emitFile({ type: "asset", fileName: "sw.js", source: outputFiles[0].text });
  },
});

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, aqui, "VITE_");
  return {
    root: path.join(aqui, "campo"),
    base: "/campo/",
    envDir: aqui,
    publicDir: FIXOS,
    logLevel: "error",
    plugins: [react(), trabalhador(env)],
    define: { __VERSAO__: JSON.stringify(MARCA) },
    css: {
      postcss: {
        plugins: [
          tailwindcss({ config: path.join(aqui, "tailwind.campo.config.js") }),
          autoprefixer(),
        ],
      },
    },
    build: {
      outDir: path.join(aqui, "dist/campo"),
      emptyOutDir: true,
      modulePreload: { polyfill: false },
      // nada embutido no HTML ou no CSS: a política de segurança do site não aceita
      assetsInlineLimit: 0,
    },
  };
});
