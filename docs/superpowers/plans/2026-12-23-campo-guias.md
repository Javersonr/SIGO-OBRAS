# Guias da concessionária (Anexos 10 e 16): plano de construção

> **Para quem executa:** siga `superpowers:subagent-driven-development`. Cada tarefa tem dono, arquivos, contrato e prova.

**Goal:** guia do mês do caminhão e do munck no celular, laudos e datas no escritório, problema visto pelo Sistema e a folha impressa igual à da concessionária.

**Architecture:** a migração 0199 só acrescenta à 0196 e recria as funções que precisam conhecer o guia. O celular ganha uma tarefa nova na página que já existe, com a regra em módulo puro. O escritório ganha a parte Guias na aba Caminhões e o PDF feito no navegador.

**Tech Stack:** Postgres (Supabase), PGlite nos testes; React 18 e Vite; IndexedDB; jsPDF e jspdf-autotable; vitest e `node --test`.

**Especificação:** `docs/superpowers/specs/2026-12-23-campo-guias-design.md`. Ela manda; este plano divide o trabalho. A da 1ª entrega (`2026-12-23-campo-checklist-caminhao-design.md`) explica o que já existe.

## Global Constraints

- Quem usa a página do celular lê pouco: uma pergunta por tela, desenho grande, BOM e RUIM, sem som, nada para digitar.
- Com os guias desligados, tudo responde como hoje: nenhum campo, tela ou aviso muda de comportamento.
- Funciona sem internet depois da primeira vez.
- Nenhum comando fala com a produção. **Commit, push, migração e função no ar só com o OK do dono.** Ninguém faz commit.
- Tabela `cam_` nunca é lida pela API: só funções `cam_`, com empresa e permissão conferidas no banco. Só o gestor e o substituto cadastrados decidem.
- Anexo gravado como `"bucket/caminho"`, nunca URL assinada.
- Textos em português do Brasil, frases curtas, sem travessão, "munck" com ck. Não usar "estorno", "inapta", "descartado", "a definir".
- JavaScript (não TypeScript) no site; Prettier do repositório (aspas duplas, 100 colunas), LF. SQL no estilo da 0196 (minúsculas, até 125 colunas, comentário só onde o porquê não é óbvio).
- Regra em módulo puro, com teste ao lado. Nada de abstração para um uso só, nada de código sem uso.
- Repositório público: nenhum nome, telefone, placa, CPF, UUID de empresa ou segredo real em código, teste ou documento. Nos documentos, "concessionária".
- O computador é fraco: um teste pesado por vez, comando que termina em cerca de um minuto; nunca a suíte inteira do site (quem coordena roda no fim).
- `node_modules` e `apps/web/node_modules` são atalhos para outra pasta: **nunca** `npm install`, `npm ci`, `npm i`, nem apagar essas pastas.
- Cada um mexe só nos arquivos da sua tarefa. Achou erro no arquivo de outro: diz no relatório.

## Mapa dos arquivos

| Tarefa                 | Arquivos                                                                                                                |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1 Banco                | `supabase/migrations/0199_campo_guias.sql`, `supabase/tests/campo/banco.mjs`, `t0199-guias.mjs`, `t0199-escritorio.mjs` |
| 2 Celular              | `apps/web/src/campo/**`                                                                                                 |
| 3a Telas do escritório | `apps/web/src/components/caminhoes/**`; em `apps/web/src/lib/caminhoes/`: `dados.js`, `guias.js`, `decisao.js` e testes |
| 3b Folha impressa      | `apps/web/src/lib/caminhoes/guia-folha.js`, `guia-pdf.js` e testes                                                      |
| 4 Demonstração         | `supabase/tests/campo/servidor.mjs`, `supabase/tests/campo/escritorio/**`                                               |

## Tarefa 1: banco

**Consome:** o modelo já gravado em `0199_campo_guias.sql` (seção 3, gerado por programa: não reescrever os itens) e `supabase/tests/campo/guias-oficiais.json` (os 103 textos dos PDFs).

**Produz:** tudo da seção 7 da especificação, com as formas exatas de JSON que estão lá.

- [ ] Ler a 0196 inteira. Escrever a 0199 com a mesma ordem de seções: colunas e checks; tabelas; modelo; travas; situação (`troca`); controles; entrada; baixa; escritório; avisos; rotina; permissões; `notify pgrst`; `commit`; conferência só de leitura; `select 'ok' as res;`. Idempotente: roda duas vezes.
- [ ] Função recriada = cópia do texto da 0196 com a mudança mínima. `create or replace` mantém assinatura e colunas de retorno.
- [ ] `banco.mjs`: `novoBanco()` aplica a 0196 e depois a 0199; `reaplicar` reaplica as duas; ajudantes `guia(...)`, `documento(...)`, `equipar(...)` para os testes.
- [ ] `t0199-guias.mjs`: os casos da seção 11 da especificação. Cada teste diz a regra que prova.
- [ ] Permissão: a mesma prova de conjunto que o teste da 0196 faz (nenhuma função `_cam_` nem de servidor para `authenticated`; nenhuma tabela aberta).

**Conferir:** `node --test --test-reporter=tap supabase/tests/campo/t0199-guias.mjs`; depois, um por vez, `t0196-campo.mjs`, `t0196-gestor.mjs`, `t0196-ferramentas.mjs`.

## Tarefa 2: celular

**Consome:** `base.guia` e os campos novos do caminhão (seção 7, "Baixa do celular"). O modelo para os testes sai da migração 0199 (texto entre `$json$` e `$lugares$`), só os itens com `lugar`.

**Produz:** os registros da seção 4.4.

- [ ] `nucleo/guia.js`: itens do caminhão por lugar, passo atual, agir, voltar, registro final, "não terminado"; `nucleo/telas-guia.js`: o que cada passo mostra.
- [ ] `modelo.js` (`vale` com `cabine` e `controle_remoto`; `itemDoModelo` acha `guia:`; nomes das áreas novas), `inicio.js` (cartão, `proxima`), `trabalho.js` (`guia` em começar, agir, fechar e no mês que passou), `situacao.js` (guia local marca o mês; `parado` com as áreas novas), `textos.js`, `defeito.js` (origem `guia`, `defeitos` do item do guia, `qual`), `telas.js`, `dados/loja.js` só onde a regra do mês pede.
- [ ] `telas/Lugares.jsx`: a lista de lugares e a de técnicos. `desenhos/guia.jsx`: os desenhos novos do modelo e `inicio:guia`; o munck com a parte perguntada em amarelo sai de uma função só.
- [ ] Testes ao lado: roteiro inteiro com e sem munck, com e sem cabine; `qual`; é o mesmo; parou; NÃO TEM; voltar; lugar reaberto; parar e continuar no dia seguinte; virada do mês; guias desligados igual a hoje; todo `desenho` do modelo existe; tamanho dos desenhos.

**Conferir:** de `apps/web`: `node ../../node_modules/vitest/vitest.mjs run src/campo` e `node ../../node_modules/eslint/bin/eslint.js src/campo`; da raiz, `node node_modules/prettier/bin/prettier.cjs --check "apps/web/src/campo/**/*.{js,jsx}"`.

## Tarefa 3: escritório e folha (dividida em duas, para andar em paralelo)

> **Recebeu a tarefa única "escritório e folha impressa", da primeira construção? Pare aqui e não escreva nada.** As duas metades já têm dono (3a e 3b). Devolva "já em andamento" e encerre.

**Não mudam** (decisão do dono, 23/12/2026): os relatórios dos caminhões (`Mes.jsx`, `RelatorioFerramental.jsx`, `ListaFerramentalCaminhao.jsx`) e as fichas de EPI e de ferramentas (`VisualizarEPIModal.jsx`, `VisualizarFerramentasModal.jsx`, `ImprimirFichaEntregaModal.jsx`, `ConfirmarEntregaModal.jsx`, `RelatorioFuncao.jsx`).

### 3a: telas do escritório

**Arquivos:** `apps/web/src/components/caminhoes/**` e, em `apps/web/src/lib/caminhoes/`, `dados.js`, `guias.js`, `decisao.js` e os testes deles.

**Consome:** as funções da seção 7 e, da 3b, só `baixarFolha(guia, anexo)` de `@/lib/caminhoes/guia-pdf`. **Produz:** a seção 8, menos o desenho do PDF.

- [ ] `lib/caminhoes/dados.js`: uma função por RPC. `lib/caminhoes/guias.js`: semáforo, textos, conferência dos formulários, validade sugerida (um ano).
- [ ] `components/caminhoes/Guias.jsx`, `GuiaVer.jsx`, `Laudos.jsx` (lançar, entregar, cópia, anular), `Equipamento.jsx`, `Equipe.jsx` (quem inspeciona, seção 13, aberta também pelo Cadastro); `Caminhoes.jsx` com a parte Guias; `Irregular.jsx`, `Problema.jsx` e `decisao.js` com o que a seção 8 diz.
- [ ] Arquivo do laudo: PDF, JPG ou PNG até 25 MB, balde `laudos`, pelo mesmo caminho de envio que `Conserto.jsx` usa; aberto por endereço que vence.
- [ ] Testes ao lado, no estilo de `telas-gestor.test.jsx` e `telas-cadastro.test.jsx`, com `baixarFolha` de mentira.

**Conferir:** `node ../../node_modules/vitest/vitest.mjs run src/components/caminhoes src/lib/caminhoes`, eslint e prettier nos arquivos da tarefa.

### 3b: folha impressa

**Arquivos (todos novos):** `apps/web/src/lib/caminhoes/guia-folha.js`, `guia-pdf.js` e os testes `guia-folha.test.js`, `guia-pdf.test.js`.

**Consome:** o JSON de `cam_guia_ver` (seção 7). **Produz:**

```js
// guia-folha.js (puro): o que a folha diz, na ordem da original
export function folhaDoGuia(guia, anexo) // -> { titulo, cabecalho, linhas: [{ item, coluna, observacao }], pe, arquivo }
// guia-pdf.js: desenha e baixa; jsPDF só entra aqui, por import dinâmico
export async function baixarFolha(guia, anexo) // anexo: 10 ou 16
```

- [ ] Os dois anexos em A4 em pé, ao lado das originais: mesma faixa verde, mesmos campos nos mesmos lugares, mesmas cinco colunas, itens na ordem com o texto oficial.
- [ ] Testes: coluna certa para cada resposta, observação com defeito, conserto e laudo, item sem resposta em branco, caminhão sem munck, campo vazio, textos compridos que quebram a linha, várias páginas.

**Conferir:** `node ../../node_modules/vitest/vitest.mjs run src/lib/caminhoes/guia-folha.test.js src/lib/caminhoes/guia-pdf.test.js`, eslint e prettier; os dois PDFs em imagem, olhados ao lado das folhas originais.

## Quem faz o quê (seção 13 da especificação)

Entrou em 23/12, às 20h, com a construção no meio. Cada dono faz a sua parte: banco (papéis, `cam_equipe_salvar`, `equipe` no caminhão, no cadastro e nos guias, `fora_da_lista`), celular (`tarefasDaPessoa`, `perguntaQuemOpera`, `fazOGuia`), escritório (`Equipe.jsx` no lugar de `Tecnicos.jsx`, botão no Cadastro). Com ninguém cadastrado, tudo aparece para todos, como hoje.

## Tarefa 4: demonstração

- [ ] `servidor.mjs` e `escritorio/`: a empresa de mentira com os guias ligados, técnico, equipamento, laudos em dia, um vencendo e um vencido, um guia feito e um caminhão que falta.

## Tarefa 5: revisão e conferência

- [ ] Relatórios dos caminhões iguais aos que estão no ar: a 0199 recria `cam_relatorio_mes` só para deixar de fora os avisos do Sistema (`p.origem <> 'documento'`), e `git diff` não mostra `Mes.jsx`, `RelatorioFerramental.jsx`, `RelatorioFerramentaisPorCaminhao.jsx`, `ListaFerramentalCaminhao.jsx` nem as fichas de ferramentas (`VisualizarFerramentasModal.jsx`, `RelatorioFuncao.jsx`).
- [ ] Ficha de EPI: só o texto da declaração mudou (correção pedida à parte em 23/12, publicada junto). Arquivos dela: `lib/declaracao-epi.js` e o teste, `VisualizarEPIModal.jsx`, `ConfirmarEntregaModal.jsx`, `ImprimirFichaEntregaModal.jsx`, `FuncaoModal.jsx`. Nada além da declaração muda neles.
- [ ] Revisão com olhar de quem quer quebrar: banco (regra e segurança), celular (simplicidade e sem internet), escritório e folha (igualdade com a original).
- [ ] Correções. Depois, uma por vez: testes do banco inteiros, testes do site inteiros, lint, formato, build, e os roteiros no navegador com dados de mentira.
- [ ] Mostrar ao dono e pedir o OK para publicar.
