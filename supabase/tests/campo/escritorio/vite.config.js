// A montagem da página de conferência do escritório. Quem roda é o montar.mjs, que antes entra em apps/web.
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";
import { defineConfig } from "vite";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(aqui, "../../../../apps/web");

export default defineConfig({
  root: aqui,
  base: "/escritorio/",
  logLevel: "error",
  plugins: [react()],
  resolve: {
    // vale a primeira que serve: só o sigoClient é de mentira, todo o resto é o do site
    alias: [
      { find: "@/api/sigoClient", replacement: path.join(aqui, "sigoClient.js") },
      { find: "@", replacement: path.join(site, "src") },
    ],
  },
  css: {
    postcss: {
      plugins: [tailwindcss({ config: path.join(site, "tailwind.config.js") }), autoprefixer()],
    },
  },
  build: { outDir: path.join(site, "dist/escritorio-teste"), emptyOutDir: true },
});
