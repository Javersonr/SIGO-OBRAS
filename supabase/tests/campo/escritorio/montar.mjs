// Monta a página de conferência do escritório em apps/web/dist/escritorio-teste. De qualquer pasta:
//   node supabase/tests/campo/escritorio/montar.mjs
import { fileURLToPath } from "node:url";
import { build } from "vite";

// o Tailwind procura as telas do site a partir da pasta de onde se roda
process.chdir(fileURLToPath(new URL("../../../../apps/web", import.meta.url)));
await build({ configFile: fileURLToPath(new URL("vite.config.js", import.meta.url)) });
