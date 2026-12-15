# Envio de vários documentos de uma vez — plano de implementação

> Execução inline nesta sessão (superpowers:executing-plans), com TDD na parte pura. Desenho:
> `docs/superpowers/specs/2026-12-15-habilitacao-envio-em-lote-design.md`.

**Objetivo:** botão "Enviar vários" em Documentação de Habilitação → Documentos e certidões, que lê tipo, emissão e
validade de cada arquivo (nome e texto do PDF), mostra uma lista para conferir e grava um por um.

**Arquitetura:** regra pura em `lib/habilitacao-lote.js` (testada); leitura do PDF em `lib/habilitacao-lote-pdf.js`
(pdf.js já usado pelo site, injetável no teste); tela nova `components/acervo/EnvioEmLoteSheet.jsx`; botão em
`DocumentosHabilitacao.jsx`. Gravação pelo mesmo caminho do "Novo documento" (`UploadFile` no bucket `habilitacao` +
`AcervoDocumento.create`). Sem banco, sem função.

**Stack:** React 18 + Vite (JavaScript), Vitest (ambiente node), pdf.js (`@/lib/pdfjs`).

## Restrições globais

- Até 60 arquivos por vez; PDF, JPG ou PNG; até 50 MB cada (bucket `habilitacao`).
- Tipos de documento = `TIPOS_DOCUMENTO` de `lib/habilitacao-documentos.js` (mesma lista do CHECK da 0159).
- Nova versão automática = `substituidoPadrao(tipo, docs)` (tipo único com exatamente 1 ativo), só no primeiro arquivo
  de cada tipo único do lote; o usuário pode desmarcar.
- Testes só com dados sintéticos (repositório público).
- Não rodar `npm run dev` (usa produção). Conferência: Vitest, lint, `no-undef`, build, prettier.

## Tarefas

### 1. Regra pura `lib/habilitacao-lote.js` (TDD)

Produz: `LIMITE_ARQUIVOS_LOTE = 60`, `TIPOS_ACEITOS_LOTE`, `LIMITE_BYTES_LOTE`, `tipoPeloTexto(texto) → id|null`,
`datasDoTexto(texto) → {emissao, validade}`, `datasDoNome(nome) → {emissao, validade}`,
`sugestaoDoArquivo({nomeArquivo, texto}) → {nome, tipo, tipoDe, emissao, validade}`,
`alvoDaNovaVersao(linha, linhas, docs) → id|null`, `avisosDaLinha(linha, linhas, docs, hojeISO) → string[]`,
`errosDaLinha(linha) → string[]`, `filtrarArquivosDoLote(arquivos, jaNaLista) → {aceitos, recusados}`.

Casos de teste: tipo pelo nome (CND Federal, CR FGTS, CND Trabalhista, falência, Junta, CREA, SICAF, alteração
contratual, Cartão CNPJ, inscrição estadual, alvará, balanço/SPED, procuração, CNH) e pelo texto quando o nome não
decide; "Comprovante de Inscrição Estadual" não vira CND estadual; sem regra → "outro"; validade "Validade:", "Válida
até", intervalo "a" (vale a última), "Vencimento do Cadastro"; emissão "Emitida em", "Emitida às hh:mm:ss do dia",
"Expedição:"; nome com "VAL dd-mm-aaaa", "Validade dd.mm.aaaa", "Val dd-mm-aa"; data inválida ignorada; emissão depois
da validade descartada; nova versão (único com 1 ativo; único com 2 ativos → nada; não único → nada; segundo do mesmo
tipo no lote → nada); avisos (Outro, certidão sem validade, vencido, nome repetido, tipo único repetido); limite de 60,
tipo e tamanho na escolha.

### 2. Leitura do PDF `lib/habilitacao-lote-pdf.js` (TDD)

Produz: `PAGINAS_LIDAS_LOTE = 2`, `textoDoPdf(file, {pdfjs}) → Promise<string>` (só PDF; até 2 páginas; erro → "").
Testes com pdf.js falso injetado: lê só as 2 primeiras, junta o texto, não-PDF → "", erro ao abrir → "", destrói o
documento.

### 3. Tela `components/acervo/EnvioEmLoteSheet.jsx` + botão em `DocumentosHabilitacao.jsx`

Gaveta larga: escolha múltipla (`input type=file multiple`), leitura um por um com indicador, lista com tipo (select
nativo), nome, emissão, validade, "nova versão de …" (checkbox), avisos e situação; remover linha; "Gravar todos" um por
um com progresso, pulando o gravado e as linhas com erro de preenchimento; erro do banco pelas mensagens de
`mensagemDeErroAoSalvar`; não fecha durante leitura ou gravação; ao terminar chama `onGravado` (recarrega a aba).

### 4. Conferência e commit

`cd apps/web && npx vitest run src/lib/habilitacao-lote.test.js src/lib/habilitacao-lote-pdf.test.js`,
`npm test --workspace=apps/web`, `npm run lint`, `cd apps/web && npx eslint --rule "no-undef: error"
src/components/acervo/EnvioEmLoteSheet.jsx src/components/acervo/DocumentosHabilitacao.jsx`, `npm run build`,
`npx prettier --check` nos arquivos. Publicação (push em master) só com o OK do Javerson.
