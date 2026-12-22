# Plano: correções do conector do primeiro teste real

Spec: `docs/superpowers/specs/2026-12-21-conector-correcoes-do-teste-real-design.md`. Branch
`fix/conector-teste-real`. Cada tarefa: teste que falha → código → testes da parte → commit.

- [x] **1. Classificação das exigências** — `_shared/edital/edital-schemas.ts` (`schemaEdital({ conector })`),
      `_shared/edital/edital-regras.ts` (`sanearEdital`), `_shared/habilitacao/checklist.ts`
      (`exigenciasDoEdital`, cobertura do modelo do edital, `no_portal`, econômica `outro`).
- [x] **2. `anexar_habilitacao`** — escopo pelo edital, `escolher`, `documento_ids`, `ja_anexados`, continuação.
- [x] **3. Desconto pelo lance** — `_shared/orcamento/lance.ts` (`descontoParaLance`) e `aplicar_desconto`.
- [x] **4. Versões da proposta** — `registrar_proposta` e `ler_orcamento`.
- [x] **5. Assinante** — `_shared/documentos/` (item, bloco de assinatura) e `gerar_declaracoes`.
- [x] **6. Trava da obra** — `obraDaOportunidade` na camada, `mcp/trava-obra.ts`, `obter_oportunidade`.
- [x] **7. Roteiros e instruções** — prompts, `registrar_atende`, teto de 4.250 caracteres das instruções.
- [x] **8. Conferência** — `node --test` e Vitest inteiros, lint, revisão independente do diff.
- [x] **9. Correções da revisão** — a marcação soma às palavras no checklist (nunca esconde exigência), trava no
      envio por link, escolha que vence antes da sessão, lance com vírgula de milhar, RT sem representante.

**Junção com outras branches:** `feat/conector-diretorio` muda anotações e textos nas mesmas ferramentas e cria
`enviar_arquivo`, que também precisa da trava da tarefa 6. Quem publicar por último junta as duas.

**Publicação (só com OK):** função `mcp`, com `--no-verify-jwt`; depois reabrir a conexão no Claude e no ChatGPT.
