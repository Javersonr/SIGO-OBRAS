import globals from "globals";
import pluginJs from "@eslint/js";
import pluginReact from "eslint-plugin-react";
import pluginReactHooks from "eslint-plugin-react-hooks";
import pluginUnusedImports from "eslint-plugin-unused-imports";

export default [
  {
    files: [
      "src/components/**/*.{js,mjs,cjs,jsx}",
      "src/pages/**/*.{js,mjs,cjs,jsx}",
      "src/campo/**/*.{js,jsx}",
      "src/Layout.jsx",
    ],
    ignores: ["src/lib/**/*", "src/components/ui/**/*"],
    ...pluginJs.configs.recommended,
    ...pluginReact.configs.flat.recommended,
    languageOptions: {
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: "module",
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    settings: {
      react: {
        version: "detect",
      },
    },
    plugins: {
      react: pluginReact,
      "react-hooks": pluginReactHooks,
      "unused-imports": pluginUnusedImports,
    },
    rules: {
      // variável inexistente quebra só em tempo de execução (ReferenceError); o bloco `rules`
      // sobrescreve o `recommended`, então a regra precisa ser ligada aqui de forma explícita.
      // `src/lib` fica fora desta config (sem os globais do navegador); quem cobre ali é o teste.
      "no-undef": "error",
      "no-unused-vars": "off",
      "react/jsx-uses-vars": "error",
      "react/jsx-uses-react": "error",
      "unused-imports/no-unused-imports": "error",
      "unused-imports/no-unused-vars": [
        "warn",
        {
          vars: "all",
          varsIgnorePattern: "^_",
          args: "after-used",
          argsIgnorePattern: "^_",
        },
      ],
      "react/prop-types": "off",
      "react/react-in-jsx-scope": "off",
      "react/no-unknown-property": ["error", { ignore: ["cmdk-input-wrapper", "toast-close"] }],
      "react-hooks/rules-of-hooks": "error",
      // pega dependências faltando em useEffect/useCallback (stale closures).
      // "warn" pra não quebrar o CI; vira "error" depois de limpar os casos.
      "react-hooks/exhaustive-deps": "warn",
      // desencoraja console.log/info/debug (o build já remove em prod);
      // warn/error continuam liberados pra rastrear bugs.
      "no-console": ["warn", { allow: ["warn", "error"] }],
    },
  },
  {
    // os nomes que o vite.campo.config.js troca na montagem
    files: ["src/campo/**/*.{js,jsx}"],
    languageOptions: {
      globals: {
        __VERSAO__: "readonly",
        __ARQUIVOS__: "readonly",
        __FUNCAO__: "readonly",
        __CHAVE__: "readonly",
      },
    },
  },
];
