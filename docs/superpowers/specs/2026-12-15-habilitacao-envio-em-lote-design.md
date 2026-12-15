# Envio de vários documentos de uma vez — Documentação de Habilitação → Documentos e certidões

Desenho aprovado pelo Javerson em 15/12/2026 (opção A: envio com conferência).

## Problema

Na aba Documentos e certidões (página `/AcervoTecnico`, botão "Documentação de Habilitação" do menu de Oportunidades),
cada certidão é cadastrada sozinha: abrir "Novo documento", anexar, escolher o tipo, digitar emissão e validade, salvar.
A renovação mensal tem 8 a 15 arquivos; a carga inicial teve 62 e precisou de script. O usuário quer escolher todos os
arquivos de uma vez.

## O que muda

1. **Botão "Enviar vários"** ao lado de "Novo documento", para quem pode cadastrar documento (a mesma permissão de hoje:
   Oportunidades → Lista → editar). Até **60 arquivos por vez**; PDF, JPG ou PNG; até 50 MB cada (limites do bucket
   `habilitacao`).
2. **Leitura automática**, no navegador, para cada arquivo:
   - **tipo**: primeiro pelo nome do arquivo; se o nome não decidir, pelo texto das 2 primeiras páginas do PDF; senão,
     "Outro";
   - **validade**: no texto ("Validade: dd/mm/aaaa", "Válida até dd/mm/aaaa", "Validade: dd/mm/aaaa a dd/mm/aaaa" → a
     última; SICAF: "Vencimento do Cadastro"); se o texto não tiver, no nome ("Validade 31-03-2027", "VAL 27-10-2026",
     "Val 31-12-26");
   - **emissão**: no texto ("Emitida em…", "Data de emissão…", "Emitido em…"); senão, a data do nome que não é a
     validade;
   - JPG/PNG: só pelo nome. PDF que não abre ou sem texto: só pelo nome, sem travar o lote.
3. **Lista para conferir** (uma linha por arquivo): tipo (lista), nome, emissão, validade, "nova versão de…" e a
   situação. Destaque nas linhas com: tipo "Outro"; certidão sem validade; validade já vencida; nome igual a um
   documento ativo da biblioteca; dois arquivos do mesmo tipo único no lote. O usuário corrige e pode tirar a linha.
4. **Nova versão automática**: arquivo de tipo único (CND Federal, CRF do FGTS, CNDT, falência, Junta, Cartão CNPJ,
   inscrição estadual, inscrição municipal, alvará) com exatamente um documento ativo do mesmo tipo entra marcado como
   nova versão dele (a mesma regra do botão "Nova versão": `substituidoPadrao`). Só o primeiro arquivo de cada tipo único
   do lote recebe a marca. O usuário pode desmarcar.
5. **"Gravar todos"**: um arquivo por vez, com barra de progresso: envia o arquivo ao bucket `habilitacao` e grava a
   linha em `acervo_documento` pelo mesmo caminho do "Novo documento" (`UploadFile` + `AcervoDocumento.create`, com
   `substitui_id` quando marcado). Falha de um não para os outros; a linha que falhou fica com o motivo (as mensagens de
   `mensagemDeErroAoSalvar`) e "Tentar de novo". Linha gravada não é enviada de novo. Ao fechar com tudo gravado, a lista
   da aba recarrega.

## Fora do escopo

- Nenhuma mudança no banco nem nas funções do servidor (sem migração, sem deploy de função).
- Não lê imagem por OCR; não interpreta validade "em dias" ("válida por 90 dias").
- Não apaga nem move arquivo antigo: a versão anterior sai de vigor pela regra que já existe no banco (0159).

## Peças

- `apps/web/src/lib/habilitacao-lote.js` (puro, com teste): `tipoPeloNome`, `tipoPeloTexto`, `datasDoTexto`,
  `datasDoNome`, `sugestaoDoArquivo`, `planejarLote`, `avisosDaLinha`, `LIMITE_ARQUIVOS_LOTE`.
- `apps/web/src/lib/habilitacao-lote-pdf.js`: lê o texto das 2 primeiras páginas com o pdf.js já usado pelo site
  (`carregarPdfjs`, `textoDaPaginaPdf`); falha vira texto vazio.
- `apps/web/src/components/acervo/EnvioEmLoteSheet.jsx`: a escolha dos arquivos, a lista de conferência e a gravação.
- `apps/web/src/components/acervo/DocumentosHabilitacao.jsx`: o botão "Enviar vários".

## Testes

Vitest da lib com nomes e textos SINTÉTICOS no padrão das certidões reais (sem CNPJ, CPF ou nome de pessoa reais):
tipo pelo nome e pelo texto, as três formas de validade, emissão, ano com 2 dígitos, data inválida (31/02), a regra da
nova versão (único com 1 ativo; único repetido no lote; tipo não único), os avisos e o limite de 60. A tela não é
conferida rodando (o ambiente de desenvolvimento usa o banco de produção): lint, `no-undef`, build e o teste da lib.
