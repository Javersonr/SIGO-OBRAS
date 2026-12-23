# Checklist do caminhão e vistoria das ferramentas: plano da primeira entrega

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o motorista, quem opera o munck, a turma e cada eletricista conferem o caminhão e as ferramentas pelo celular,
com foto, também sem internet, e o gestor decide no escritório o que está irregular.

**Architecture:** três peças. O banco (migração 0196) guarda e decide tudo, por funções `security definer`. A função
`portal-campo` é a porta do celular: a pessoa entra pelo link da equipe, com o nome, o CPF e a placa do caminhão, sem
senha. A página `/campo/` é pequena, separada do SIGO, e trabalha com o que está guardado no celular. O escritório é a
aba "Caminhões" da Segurança do Trabalho.

**Tech Stack:** PostgreSQL (Supabase), Deno (edge function), React 18 com Vite e Tailwind, IndexedDB e service worker,
Vitest, `node:test` e PGlite.

**Especificação:** `docs/superpowers/specs/2026-12-23-campo-checklist-caminhao-design.md`.

## Global Constraints

- Quem usa a página do campo lê pouco: uma pergunta por tela, desenho grande, BOM e RUIM, sem som. Só a entrada pede para
  digitar (nome, CPF e placa), uma vez por dia e a cada troca de pessoa.
- A primeira vez de cada celular precisa de internet; depois tudo funciona sem ela.
- O CPF dos outros nunca vai para o celular, e CPF que não confere não trava a inspeção: avisa o escritório.
- A foto sai no mesmo toque da resposta; só a do hodômetro fica para o fim.
- Nenhum comando fala com a produção. Commit, push, migração e função no ar só com o OK do dono.
- Tabela `cam_` nunca é lida pela API: só funções `cam_`, com empresa e permissão conferidas no banco.
- Só o gestor e o substituto cadastrados decidem. Nem Admin nem super admin decidem sem estar nesse cadastro.
- Anexo é gravado como `"bucket/caminho"`, nunca como URL assinada.
- Textos em português do Brasil, frases curtas, sem travessão. "Munck", e não "muck".
- JavaScript, Prettier do repositório (aspas duplas, 100 colunas), LF. Regra em módulo puro com teste ao lado.
- Repositório público: nenhum nome, telefone, placa, CPF, UUID ou segredo real em código, teste ou documento.
- Um teste pesado de cada vez neste computador; cada comando em até um minuto.

## Prazo

| Parte                                                                                 | Situação em 23/12                  |
| ------------------------------------------------------------------------------------- | ---------------------------------- |
| Banco e testes                                                                        | feito                              |
| Função e página do campo, com a entrada, a vistoria das ferramentas e o abastecimento | feito                              |
| Escritório                                                                            | feito, falta a conferência na tela |
| Revisão, ajustes e testes finais                                                      | hoje                               |
| Publicar para teste, só na empresa de teste                                           | depois do OK do dono               |
| Ligar para as equipes                                                                 | depois do teste dele               |
| Guias da Cemig (entrega 2)                                                            | cerca de 3 horas                   |
| Ferramentas, fatias 0 a 4 da Fase 1                                                   | 12 a 15 horas                      |
| IA que confere a ferramenta pela foto e o número de série                             | cerca de 3 horas                   |

O piloto da Fase 1 começa a ser programado cerca de um dia depois do previsto. A data dele não muda por isso: ela
depende das etiquetas, do equipamento e dos nomes que o dono ainda vai definir.

## Mapa dos arquivos

| Arquivo                                                 | O que faz                                                                               |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `supabase/migrations/0196_campo_checklist_caminhao.sql` | 25 tabelas, as regras, o que o celular e o escritório pedem                             |
| `supabase/functions/portal-campo/`                      | entrar, base, enviar, situação do caminhão, arquivo, ler KM e litros, fotos cadastradas |
| `apps/web/src/campo/nucleo/`                            | regra pura da página: quem é a pessoa, a placa, roteiro, telas, envio, o que impede     |
| `apps/web/src/campo/dados/`                             | IndexedDB, envio, estado, câmera, áudio                                                 |
| `apps/web/src/campo/{desenhos,pecas,telas}/`            | desenhos em SVG, peças de tela e as telas                                               |
| `apps/web/campo/`, `apps/web/*.campo.config.js`         | entrada, ícones e segunda montagem (`dist/campo`)                                       |
| `apps/web/src/lib/caminhoes/`                           | escritório: porta do banco e regra pura                                                 |
| `apps/web/src/components/caminhoes/`                    | escritório: as quatro partes da aba                                                     |
| `supabase/tests/campo/`                                 | testes do banco, dos três juntos e o servidor de mentira                                |

---

### Task 1: Banco (feito)

**Files:** `supabase/migrations/0196_campo_checklist_caminhao.sql`,
`supabase/tests/campo/{banco,t0196-campo,t0196-gestor,t0196-ferramentas}.mjs`

- [x] Entrada: `cam_config.link` (um por empresa), `cam_link_trocar`, `cam_aparelho_liberar(p_dados)`,
      `_cam_identificar` (troca nome e CPF digitados por id, nome e confere), `cpf_confere` no checklist e na vistoria,
      `equipe[].confere`.
- [x] Aviso das 8h com uma linha por caminhão, também com o munck, as ferramentas e os eletricistas que faltam.
- [x] Defeito que chega atrasado não para o caminhão (`bom_em`); "é o mesmo" não solta; até 8 mensagens por hora de cada
      caminhão em cada telefone; quem saiu da empresa não recebe (`_cam_vale`).
- [x] `cam_checklist_ver` devolve também as fotos e a voz do defeito achado naquele checklist.
- Conferir: `node --test supabase/tests/campo/t0196-campo.mjs`, `t0196-gestor.mjs` e `t0196-ferramentas.mjs`, um por
  vez.

### Task 2: Função `portal-campo` (feito)

**Files:** `supabase/functions/portal-campo/{index,nucleo,leitura}.ts` e os testes ao lado

- [x] `entrar` leva `link, nome, cpf, sou_eu, descricao`; a recusa é 403 `ENTRADA`, com o motivo.
- Conferir: `node --test supabase/functions/portal-campo/*.test.ts`.

### Task 3: Página do campo (feito; falta a revisão)

**Files:** `apps/web/src/campo/`, `apps/web/campo/`, `apps/web/vite.campo.config.js`,
`apps/web/tailwind.campo.config.js`

- [x] Entrada pelo nome, CPF e placa (`nucleo/{entrada,pessoa}.js`, `telas/{Entrada,Quem}.jsx`, `pecas/teclado.jsx`).
- [x] Vistoria das ferramentas (`nucleo/vistoria.js`, `nucleo/telas-vistoria.js`, `dados/referencias.js`,
      `pecas/exemplo.jsx`, `desenhos/ferramentas.jsx`) e abastecimento (`nucleo/{abastecimento,leitura}.js`).
- [x] "Tem mais alguma coisa estragada?" no fim; a foto do toque de RUIM segue com o defeito; RUIM largado no meio avisa
      o gestor (`nucleo/{checklist,defeito,aviso}.js`).
- Conferir: `npx vitest run src/campo` em `apps/web`, e
  `SEMENTES=1,2,3 node --test supabase/tests/campo/t0196-juntos.mjs`.
- Ver no navegador: montar com `VITE_SUPABASE_URL=http://localhost:4180 VITE_SUPABASE_ANON_KEY=teste`, subir
  `node supabase/tests/campo/servidor.mjs` e abrir `http://localhost:4180/teste`.

### Task 4: Escritório, Hoje e Irregular (feito; falta a conferência na tela)

**Files:**

- `apps/web/src/components/caminhoes/Caminhoes.jsx`, `Hoje.jsx`, `ChecklistDetalhe.jsx`, `VistoriaDetalhe.jsx`,
  `Abastecimento.jsx`, `Irregular.jsx`, `Problema.jsx`, `Conserto.jsx`, `comum.jsx`
- `apps/web/src/lib/caminhoes/dados.js`, `semaforo.js`, `decisao.js`
- Test: `apps/web/src/lib/caminhoes/semaforo.test.js`, `decisao.test.js`,
  `apps/web/src/components/caminhoes/telas-gestor.test.jsx`

**Interfaces:**

- `lib/caminhoes/dados.js`: `lerPainel`, `lerIrregular`, `verChecklist`, `verVistoria`, `verProblema`, `decidir`,
  `registrarConserto`, `decidirEnvio`, `resolverFerramenta`, `acertarAbastecimento`.
- `components/caminhoes/comum.jsx`: `useDados`, `useAcao`, `Faixa`, `Carregando`, `Vazio`, `Selo`, `CpfNaoConfere`,
  `Arquivos`, `BotaoGrande`, `Folha`, `Opcao`, `Gravar`.
- `Hoje({ empresaId, painel, irregular, irPara })`; `Irregular({ painel, irregular, recarregar })`;
  `ChecklistDetalhe({ id, painel, aoAcertar, aoFechar })`.
- `semaforo(caminhao, trabalha, problemas) → cor`; `botoesDe(problema, { euDecido, meuEmail, hoje }) → string[]`;
  `conferirDecisao(tipo, dados, problema, hoje)` e `conferirConserto(dados, problema, hoje) → string | null`.

- [ ] Conferir:
      `npx vitest run src/lib/caminhoes/semaforo.test.js src/lib/caminhoes/decisao.test.js src/components/caminhoes/telas-gestor.test.jsx`,
      ESLint e Prettier dos arquivos.
- [ ] Conferir na tela: o selo "CPF não confere" e o detalhe do checklist com as fotos e a voz do defeito.

### Task 5: Escritório, Cadastro e Mês (feito; falta a conferência na tela)

**Files:**

- `apps/web/src/components/caminhoes/Cadastro.jsx`, `Ficha.jsx`, `Pessoas.jsx`, `Ferramentas.jsx`, `Celulares.jsx`,
  `Ligar.jsx`, `Mes.jsx`
- `apps/web/src/lib/caminhoes/cadastro.js`, `ferramentas.js`, `ferramentas-nomes.js`, `etiqueta.js`,
  `apps/web/src/lib/qr-png.js`
- `apps/web/src/lib/certificado-ead.js` (usa a função do QR de `lib/qr-png.js`)
- Test: `apps/web/src/lib/caminhoes/cadastro.test.js`, `ferramentas.test.js`, `etiqueta.test.js`,
  `apps/web/src/components/caminhoes/telas-cadastro.test.jsx`

**Interfaces:**

- `lib/caminhoes/dados.js`: `lerCadastro`, `salvarFicha`, `salvarPessoas`, `salvarGestores`, `ligar`, `marcarDia`,
  `trocarLink`, `cancelarAparelho`, `testarAviso`, `lerFerramentas`, `salvarFerramentas`, `salvarRegraDaFoto`,
  `lerFerramentasDoSigo`, `lerMes`.
- `Cadastro({ empresaAtiva, user, versao, aoMudar, onNovo, onEditar, aoDesativar })`;
  `Celulares({ empresaId, cadastro, recarregar })`: o link da equipe (código, copiar, trocar) e os celulares que já
  entraram; `Mes({ empresaId, hoje })`.
- `fichaParaSalvar(ficha) → objeto completo de cam_salvar_ficha`; `pessoasParaSalvar(mapa) → array`;
  `etiqueta({ id, apelido, placa }, { gerarQr }) → Promise<jsPDF>`; `qrPng(texto, { size, level, marginSize })`.

- [ ] Conferir: `npx vitest run` dos arquivos acima e de `src/lib/certificado-ead*.test.js`, ESLint e Prettier.

### Task 6: Ligar a aba ao SIGO

**Files:**

- Modify: `apps/web/src/pages/SegurancaTrabalho.jsx`, `apps/web/src/Layout.jsx`, `apps/web/src/App.jsx`,
  `apps/web/src/pages.config.js`, `apps/web/src/components/ferramental/datasDasEntregas.test.jsx`
- Delete: `pages/{InspecaoFerramenta,InspecaoDetalhes,HistoricoInspecoes,DashboardInspecoes}.jsx`,
  `components/ferramental/{InspecaoDetalheHistoricoModal,InspecaoCaminhaoCampoModal}.jsx`,
  `components/seguranca/CaminhoesTab.jsx`

- [x] O rótulo é "Caminhões"; `value`, chave da permissão e endereço são os de sempre.
- [x] `loadData` não lê `InspecaoCaminhao`; o formulário do caminhão manda vazio como nulo e só manda a KM que a pessoa
      mudou.
- [x] O link do aviso abre "Irregular" também depois do login (`?voltar=`) e escolhe a empresa do aviso (`&empresa=`).
- [x] Os quatro endereços antigos levam à aba, com a faixa que explica.

### Task 7: Montagem, servidor e CI

**Files:** Modify `apps/web/package.json`, `apps/web/public/.htaccess`, `apps/web/eslint.config.js`,
`apps/web/tailwind.config.js`, `AGENTS.md`

- [x] `build` monta as duas páginas; `/campo/` responde 404 para arquivo que não existe; microfone liberado para o
      próprio site; ESLint cobre `src/campo`; o Tailwind do SIGO não lê `src/campo`.
- [ ] Conferir: `npm run build` em `apps/web` e a lista de `dist/campo`.

### Task 8: Revisão

- [ ] Revisores separados: segurança e permissão; regra do gestor contra o banco; celular do gestor e texto; página do
      campo com pessoa que lê pouco; entrada sem internet e troca de pessoa; função e fotos.
- [ ] Corrigir o que for confirmado e repetir os testes ligados a cada correção.

### Task 9: Publicar para teste (só com o OK do dono)

- [ ] Migração 0196, função `portal-campo` com `--no-verify-jwt`, site. Tudo nasce desligado.
- [ ] Ligar só na empresa de teste, sem avisos; mandar o link da equipe a um Android e a um iPhone; entrar com nome, CPF
      e placa; testar em modo avião; ligar os avisos.
