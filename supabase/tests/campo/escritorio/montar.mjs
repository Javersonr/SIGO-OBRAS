// Monta a página de conferência do escritório em apps/web/dist/escritorio-teste. De qualquer pasta:
//   node supabase/tests/campo/escritorio/montar.mjs [outra pasta]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const outDir = process.argv[2] && path.resolve(process.argv[2]);
// o Tailwind procura as telas do site a partir da pasta de onde se roda
process.chdir(fileURLToPath(new URL("../../../../apps/web", import.meta.url)));
await build({
  configFile: fileURLToPath(new URL("vite.config.js", import.meta.url)),
  build: outDir ? { outDir } : {},
});
