# IA lê atestados e certidões (etapa 1): plano de implementação

> **Para agentes:** execução inline nesta sessão (superpowers:executing-plans). Os passos usam caixas `- [ ]`.

**Objetivo:** ao anexar uma CAT/atestado ou uma certidão na Documentação de Habilitação, a IA lê o arquivo
e preenche os campos para a pessoa conferir e salvar.

**Arquitetura:**

- Edge Function nova `ler-documento-ia`, com um "molde" por tipo de documento: `atestado` e `certidao`.
  Ela não grava nada.
- O site chama a função logo depois do upload e mistura o resultado no formulário (só os campos vazios).
- A substituição das certidões usa a cadeia `substitui_id` que já existe (0159). Não há migração.

**Stack:**

- Deno Edge Functions (TS puro testado com `node --test`);
- React + Vitest;
- `chamarIA` (Gemini, OpenAI de reserva).

Spec: `docs/superpowers/specs/2026-12-16-leitura-ia-habilitacao-design.md`.

## Restrições globais

- **Nada grava sozinho:**
  - a função só lê;
  - a tela só preenche;
  - quem grava é o botão Salvar/Gravar.
- **Função:**
  - `verify_jwt = false` e JWT conferido dentro (`usuarioDaRequisicao`);
  - empresa sempre a do token;
  - permissão `Oportunidades → Lista → editar` (`temPermissaoServidor`; Admin e dono passam; super admin passa).
- **Moldes:**

  | molde      | bucket         | ação em `ia_uso`         |
  | ---------- | -------------- | ------------------------ |
  | `atestado` | `certificados` | `ler_documento_atestado` |
  | `certidao` | `habilitacao`  | `ler_documento_certidao` |

  As duas ações entram em `ACOES_GERAIS` (cota geral diária, padrão 300).

- **Arquivo:** pdf, jpg, jpeg, png ou webp; máx. 15 MB.
- **Respostas da função:**

  | situação                       | resposta                                                        |
  | ------------------------------ | --------------------------------------------------------------- |
  | sucesso                        | 200 `{success:true, molde, resultado, avisos[], fraco, modelo}` |
  | arquivo grande                 | 413                                                             |
  | formato                        | 400                                                             |
  | sem login                      | 401                                                             |
  | sem permissão ou outra empresa | 403                                                             |
  | cota                           | 429 `{codigo:"COTA_IA"}`                                        |
  | IA não configurada             | 503                                                             |
  | falha da IA                    | 502                                                             |

- **Leitura:**
  - nível "padrao" e, se fraco, "forte";
  - 60 s por nível;
  - `maxOutputTokens` 24 000 (atestado) e 4 000 (certidão).
- **Repositório público:** sem nomes, CNPJ ou UUID reais em testes.
- Nenhum `upsert`, `remove` ou `move` no Storage (guarda da 0190).
- Antes do push:
  - `node --test "supabase/functions/**/*.test.ts"` COMPLETO;
  - Vitest completo;
  - lint;
  - `vite build`.
- Commits com `git add <caminhos>`, sem `--amend`.

## Mapa de arquivos

| Arquivo                                                                | Responsabilidade                                                                                                  |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `supabase/functions/ler-documento-ia/molde-atestado.ts` (+ `.test.ts`) | schema, prompt, normalização e "fraco" do atestado                                                                |
| `supabase/functions/ler-documento-ia/molde-certidao.ts` (+ `.test.ts`) | o mesmo para a certidão                                                                                           |
| `supabase/functions/ler-documento-ia/regras.ts` (+ `.test.ts`)         | registro dos moldes, conferência do pedido (molde, ref, empresa, bucket, formato), permissão, laço padrão → forte |
| `supabase/functions/ler-documento-ia/index.ts`                         | Deno.serve: login, vínculo, tamanho, cota, leitura, `registrarUso`                                                |
| `supabase/functions/_shared/ia-cotas.ts` (+ teste)                     | as duas ações novas em `ACOES_GERAIS`                                                                             |
| `supabase/config.toml`                                                 | `[functions.ler-documento-ia] verify_jwt = false`                                                                 |
| `apps/web/src/api/sigoClient.js`                                       | `lerDocumentoIa: "ler-documento-ia"`                                                                              |
| `apps/web/src/lib/leitura-ia.js` (+ teste)                             | chamada da função e mensagens de falha; `LIMITE_IA_BYTES`                                                         |
| `apps/web/src/components/acervo/documento-form.js` (+ teste)           | helpers do formulário de atestado tirados do `DocumentoSheet` + `validarFormAcervo` + `gravarDocumentoAcervo`     |
| `apps/web/src/lib/acervo-leitura-ia.js` (+ teste)                      | leitura → formulário (só vazios), Quadro técnico, CAT repetida                                                    |
| `apps/web/src/components/acervo/DocumentoSheet.jsx`                    | lê ao anexar (documento novo), botão "Ler com IA", avisos, prop `inicial`                                         |
| `apps/web/src/components/acervo/EnvioAtestadosEmLoteSheet.jsx`         | "Enviar vários" da aba Documentos                                                                                 |
| `apps/web/src/components/acervo/DocumentosAcervo.jsx`                  | botão "Enviar vários" e `atestados` para o formulário                                                             |
| `apps/web/src/lib/habilitacao-leitura-ia.js` (+ teste)                 | leitura → linha/formulário, alvo da substituição (mesmo órgão), "mais antiga", data da substituição               |
| `apps/web/src/components/acervo/EnvioEmLoteSheet.jsx`                  | leitura por IA depois da leitura local; caixa "Gravar"; "Vai substituir…"                                         |
| `apps/web/src/components/acervo/DocumentoHabilitacaoSheet.jsx`         | lê ao anexar (novo e nova versão), avisos                                                                         |
| `apps/web/src/components/acervo/DocumentosHabilitacao.jsx`             | "substituída em DD/MM/AAAA" no histórico                                                                          |

## Tarefas

### Tarefa 1: moldes, regras e função no servidor

- [ ] Testes de `molde-atestado`:
  - normaliza datas, UF, CNPJ (14 dígitos), valor, listas fechadas, categoria fora da lista → "outro" com aviso;
  - descarta quantitativo sem descrição;
  - máximo de 200;
  - uma síntese por categoria;
  - `fraco` sem contratante/objeto/nº da CAT.
- [ ] Testes de `molde-certidao`:
  - tipo fora da lista → "outro";
  - emissão > validade descarta a emissão com aviso;
  - nome cai no rótulo do tipo;
  - `fraco` em "outro" ou em certidão sem validade.
- [ ] Testes de `regras`:
  - molde desconhecido → 400;
  - ref de outra empresa → 403 (super admin passa);
  - bucket errado → 403;
  - formato → 400;
  - permissão;
  - laço: o forte só roda se o padrão vier fraco ou der erro; `IA_NAO_CONFIGURADA` para na hora; aviso de leitura incompleta.
- [ ] Implementar e rodar `node --test supabase/functions/ler-documento-ia/*.test.ts`.
- [ ] `index.ts`, `ia-cotas` (+ teste), `config.toml`. Rodar `node --test supabase/functions/_shared/ia-cotas.test.ts`.
- [ ] Commit `feat(ler-documento-ia): função que lê atestado e certidão com IA`.

### Tarefa 2: cliente da função e formulário do atestado

- [ ] `leitura-ia.js` + teste:
  - sucesso;
  - `COTA_IA`;
  - 413;
  - 403;
  - erro genérico → mensagem do spec §4.
- [ ] `documento-form.js`:
  - mover `paraForm`, `payloadDoc`, `quantParaForm`, `quantPayload`, `quantVazia`, `diffCampos` e `emLotes` sem mudar o comportamento;
  - `validarFormAcervo(form, linhas)` → mensagem | null;
  - `gravarDocumentoAcervo(entities, {...})` → `{doc, erroQuantitativos}`;
  - teste com entities falsas.
- [ ] `acervo-leitura-ia.js` + teste:
  - `aplicarLeituraAtestado(form, linhas, resultado, profissionais)` → `{form, linhas, conflitoQuantitativos, preenchidos}`;
  - `profissionalDoQuadro`;
  - `catJaNoAcervo`.
- [ ] `DocumentoSheet.jsx`:
  - usa `documento-form`;
  - lê ao anexar em documento novo;
  - botão "Ler com IA";
  - quadro de avisos;
  - `inicial`;
  - `atestados`.
- [ ] Rodar Vitest dos arquivos novos. Commit.

### Tarefa 3: "Enviar vários" da aba Documentos

- [ ] `EnvioAtestadosEmLoteSheet.jsx`:
  - até 20 arquivos (pdf, jpg, png; até 25 MB, limite do bucket);
  - upload e leitura um por um;
  - lista com tipo, nº, contratante, objeto, nº de quantitativos e avisos (CAT repetida → desmarcada);
  - "Conferir" abre o `DocumentoSheet` com `inicial`;
  - "Gravar marcados".
- [ ] `DocumentosAcervo.jsx`: botão e props. Commit.

### Tarefa 4: certidões

- [ ] `habilitacao-leitura-ia.js` + teste:
  - `linhaComLeitura` (só a IA troca tipo/datas quando a pessoa não mexeu);
  - `alvoDaSubstituicao(linha, linhas, docs)`, com estes casos:

    | caso                                        | resultado     |
    | ------------------------------------------- | ------------- |
    | tipo único com 1 em vigor                   | substitui     |
    | vários do tipo, um do mesmo município ou UF | substitui     |
    | nenhum do mesmo órgão                       | `null`        |
    | dois do mesmo órgão                         | `candidatos`  |
    | dois arquivos no lote para o mesmo alvo     | só o primeiro |

  - `maisAntigaQueAtual`;
  - `substituidaEm`.

- [ ] `EnvioEmLoteSheet.jsx`:
  - depois da leitura local: upload + IA, linha a linha;
  - campos número/órgão;
  - caixa "Gravar";
  - "Vai substituir…" com escolha quando houver vários;
  - "mais antiga" desmarcada.
- [ ] `DocumentoHabilitacaoSheet.jsx`: lê ao anexar (novo e nova versão), preenche vazios, sugere a substituição, avisos.
- [ ] `DocumentosHabilitacao.jsx`: "substituída em" no histórico. Commit.

### Tarefa 5: verificação completa

- [ ] `node --test "supabase/functions/**/*.test.ts"` (todos).
- [ ] Vitest completo.
- [ ] `npm run lint` e `vite build` em `apps/web`.
- [ ] Prettier nos arquivos tocados.
- [ ] Revisão final do diff.
- [ ] Relatório ao dono. A publicação (função e site) só com OK.
