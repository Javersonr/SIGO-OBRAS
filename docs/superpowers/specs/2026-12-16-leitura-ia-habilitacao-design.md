# IA lê os arquivos anexados e preenche os campos — etapa 1: Documentação de Habilitação

Pedido do Javerson (16/12/2026): "coloca a IA para ler os atestados que serão anexados como no documento
também, todos os arquivos e preencher os campos automáticos" e "todos os uploads que temos no sistema,
que temos que preencher manual, deve ser aplicado essa lógica". Respostas dele:

- **onde:** atestados (aba Documentos) **e** certidões (aba Documentos e certidões), inclusive no envio de vários;
- **gravar:** **ele confere antes**. A IA preenche a tela, mas nada é gravado sem clicar em Salvar/Gravar;
- **divisão em etapas** (aprovada, nesta ordem, cada uma com teste e OK próprio para publicar):
  1. **Documentação de Habilitação** (este documento);
  2. Segurança do Trabalho / RH: documentos da empresa (PGR, PCMSO, LTCAT…), Vencimentos e documentos do
     funcionário (ficha a partir de RG/CPF/CNH, reaproveitando a leitura da Contratação);
  3. Ferramental: laudo (nº e vencimento), CA do EPI, marca/modelo/nº de série;
  4. Financeiro e cadastros: comprovante no pagamento e no fechamento de caixa; certificado .pfx da
     Contabilidade (lido do próprio arquivo, sem IA); material pela foto ou nota.
- **regra das certidões:** "as certidões novas vão substituir as antigas, as antigas vão ficar salvas
  por data de substituição".

Já têm IA e ficam como estão: Financeiro (despesas e receitas), edital, Contratação e inspeção de campo.

## 1. Arquitetura: uma leitora única com "moldes"

Nova Edge Function **`ler-documento-ia`**, separada da `ia-processar`. A `ia-processar` em produção é a
versão da branch do Acervo Técnico da Obra (fora da master). Mexer nela obrigaria a publicar aquela
branch junto ou a derrubar as ações de atestado no timbrado.

- **Pedido:** `{ molde, file_ref }` → `{ success, molde, resultado, avisos[], fraco, modelo }`.
  - Nada é gravado.
  - `resultado` vem normalizado no servidor.
- **Molde** = um tipo de documento. Cada molde fica no seu próprio arquivo puro e tem:
  - o bucket aceito;
  - a permissão exigida;
  - o JSON schema e o prompt;
  - `normalizar`;
  - `fraco`.
    As etapas 2–4 só acrescentam moldes e ligam as telas.
- **Moldes da etapa 1:**

  | molde      | bucket         | permissão                      |
  | ---------- | -------------- | ------------------------------ |
  | `atestado` | `certificados` | Oportunidades → Lista → editar |
  | `certidao` | `habilitacao`  | Oportunidades → Lista → editar |

- **Segurança:**
  - O JWT do SIGO é conferido dentro da função (`usuarioDaRequisicao`), com `verify_jwt = false` no
    `config.toml`, como as demais.
  - A empresa é sempre a do token. O `file_ref` passa por `validarRef`, a empresa do caminho tem de ser a
    do token e o bucket tem de ser o do molde.
  - A permissão é conferida por `temPermissaoServidor`; Admin e dono passam sempre.
- **Arquivo:** PDF, JPG, JPEG, PNG ou WEBP. PDF escaneado também vale, porque o Gemini lê o PDF como
  imagem. Acima de 15 MB (limite de `baixarRef`), a resposta é 413 com a mensagem "Arquivo grande demais
  para a IA (máx. 15 MB) — preencha à mão.".
- **IA:**
  - `chamarIA` de `_shared/ia.ts`: Gemini padrão, OpenAI de reserva.
  - Primeiro o nível "padrao"; se o resultado vier fraco, o "forte".
  - 60 s por nível, como no "Ler documento" do Financeiro.
  - `maxOutputTokens`: 24 mil no atestado (tabelas longas de quantitativos) e 4 mil na certidão.
- **Cota:**
  - As ações `ler_documento_atestado` e `ler_documento_certidao` entram em `ACOES_GERAIS` e contam na
    cota geral diária da empresa (`ia_cota_geral_dia`, padrão 300). Cota estourada → 429 `COTA_IA`.
  - A `ia-processar` em produção só passa a contar essas leituras quando for republicada. É aceitável:
    a cota é proteção de custo, não regra de negócio.
- **Uso:** `registrarUso` grava a chamada, o modelo e o custo, como nas outras ações.

### Molde `atestado`

- **Campos do schema:**
  - `tipo` (cat, atestado, cao, cat_profissional), `numero`, `conselho`, `art_numero`;
  - `contratante`, `contratante_cnpj`, `contrato`, `valor`, `data_inicio`, `data_fim`;
  - `objeto`, `cidade`, `uf`, `situacao`, `com_execucao`, `atividades[]`;
  - `profissional_nome`, `profissional_registro`, `empresa_executora`;
  - `codigos_crea[]` (codigo, descricao, quantidade, unidade);
  - `quantitativos[]` (categoria, descricao, quantidade, unidade, especificacao, na_atividade_tecnica).
- **Normalização** pelas mesmas regras do `cadastrar_atestado` do conector
  (`_shared/edital/acervo-cadastro.ts` e `acervo-categorias.ts`):
  - datas AAAA-MM-DD reais e UF válida;
  - listas fechadas de tipo, atividade e categoria (fora da lista → "outro" com aviso);
  - `marcarSinteses`: uma síntese por categoria;
  - CNPJ só com dígitos;
  - valor como número;
  - no máximo 200 quantitativos (`MAX_QUANTITATIVOS`).
- **Fraco:** sem contratante, sem objeto, ou CAT sem número.

### Molde `certidao`

- **Campos:** `tipo` (a lista fechada de `TIPOS_DOCUMENTO`, espelho de
  `_shared/habilitacao/documentos-regras.ts`), `nome` (rótulo curto), `numero`, `orgao_emissor`,
  `uf`, `municipio`, `emissao`, `validade`.
- **Normalização:**
  - Tipo fora da lista vira "outro".
  - Datas reais. Emissão depois da validade → a emissão é descartada, com aviso.
- **Fraco:** tipo "outro", ou certidão sem validade.

## 2. Telas — aba Documentos (CATs, atestados, CAO)

- **Formulário (`DocumentoSheet`):**
  - Ao enviar o PDF de um documento novo, a leitura começa sozinha, com o aviso "Lendo com IA…" e o botão
    Salvar desabilitado enquanto lê.
  - A IA preenche os campos vazios e a tabela de quantitativos.
  - O profissional é ligado ao Quadro técnico pelo nome ou registro, só se houver exatamente um
    candidato. Se não, vai para o nome livre.
  - Avisos em amarelo: o que não achou, categoria trocada para "outro", e "CAT nº X já está no acervo".
- **Documento já cadastrado:** botão "Ler com IA".
  - Preenche só os campos vazios.
  - Se já houver quantitativos, pergunta: "Substituir os N quantitativos pelos M lidos?".
- **"Enviar vários" (novo nesta aba), até 20 arquivos:**
  - Cada arquivo sobe para o bucket `certificados` e é lido, um de cada vez.
  - A lista mostra tipo, nº, contratante, objeto, quantos quantitativos foram lidos, avisos e situação
    (lendo / pronto / erro).
  - "Conferir" abre o formulário completo já preenchido.
  - "Gravar marcados" grava atestado e quantitativos pela mesma rotina do formulário, que passa a ficar
    numa função de `lib` usada pelos dois.
  - Arquivo com erro de leitura fica na lista, desmarcado e com o aviso: em "Conferir" a pessoa preenche
    à mão e grava (o formulário pede ao menos nº, contratante ou objeto, como hoje).
  - O que a pessoa corrigiu em "Conferir" e fechou sem gravar fica guardado na linha.

## 3. Telas — aba Documentos e certidões

- **"Enviar vários" (`EnvioEmLoteSheet`):**
  - Continua com a leitura instantânea de hoje (nome do arquivo + texto do PDF).
  - Logo em seguida cada arquivo sobe e é lido pela IA, que passa a valer para tipo, nome, número, órgão
    emissor e datas. A origem aparece como "lido pela IA".
  - Se a IA falhar ou a cota acabar, fica a leitura de hoje, com aviso.
  - O arquivo passa a subir na leitura, não na gravação. Uma linha descartada deixa o arquivo sem uso no
    bucket, como já acontece no formulário. Desde a 0190 o usuário não apaga arquivo do Storage.
- **"Novo documento" (`DocumentoHabilitacaoSheet`):** ao anexar, a leitura começa sozinha e preenche os
  campos vazios.

### Substituição das certidões (regra do dono, 16/12)

A certidão nova substitui a antiga, e a antiga fica no histórico com a data em que foi substituída. Usa
a cadeia de versões que já existe (`substitui_id` + trigger `acervo_documento_versao` da 0159). **Não
há migração.**

- **Tipos únicos** (CND Federal, FGTS, CNDT, Falência, Junta, Cartão CNPJ, inscrições, Alvará): substitui
  o único em vigor do tipo, como hoje.
- **Tipos com vários em vigor** (CND Estadual, CND Municipal, CREA PJ, SICAF): substitui o documento em
  vigor do mesmo tipo e do **mesmo órgão emissor**.
  - "Mesmo órgão" = o mesmo município (CND Municipal) ou a mesma UF (CND Estadual), comparados sem acento
    e sem maiúsculas, a partir de `municipio`/`uf` lidos pela IA contra o `orgao_emissor` e o `nome` do
    documento antigo.
  - Só o nome inteiro conta: "Campos" não casa com "Campos Altos", "Mato Grosso" não casa com "Mato
    Grosso do Sul", e documento que cita duas UFs não casa. O Pará só conta pela sigla ("para" é palavra
    comum).
  - Nenhum igual → entra como documento novo; a linha mostra os outros em vigor do tipo para a pessoa
    escolher, se quiser, qual esta substitui (nada escolhido de saída).
  - Mais de um igual → a linha pede para escolher qual substitui.
  - Sem órgão para comparar (o documento antigo não diz o município/UF) e nos demais tipos (CNH,
    procuração, contrato, "outro"…): vale o **mesmo nome sem as datas** — "9- CND Municipal -28-09-2026"
    e "9- CND Municipal - 04-12-2026" são o mesmo documento; "Procuração Ana - Validade 2024" → "2025".
    Anos soltos contam ("Balanço 2024" não substitui "Balanço 2025"). O nome do arquivo também vale.
- **O nome do arquivo que já diz o que é fica** ("9- CND Municipal - 04-12-2026"): a IA só troca nome
  vazio ou genérico ("scan001", "WhatsApp Image…", "documento (2)").
- **O mesmo arquivo enviado de novo** (mesmo tipo, nome e validade de um em vigor): a linha sai
  desmarcada com o aviso "Já está na biblioteca… fica desmarcada para não duplicar". A carga inicial
  (`carga-inicial.ts`) também pula o que já está na biblioteca. (Em 16/12 o mesmo lote foi enviado duas
  vezes e a biblioteca ficou com 28 cópias; a limpeza foi feita no banco com o OK do dono.)
- **Arquivo mais velho que o atual** (validade menor que a do documento em vigor): não substitui. A linha
  sai desmarcada, com o aviso "mais antiga que a atual"; no "Novo documento", o campo "Substitui" fica
  em "Nenhum" e a pessoa escolhe, se quiser.
- Antes de gravar, a linha mostra: "Vai substituir: CND Municipal de Araxá, válida até 10/01/2027 (fica
  no histórico)".
- **Histórico em cada documento** (botão "Histórico (N)" no próprio documento): cada versão antiga
  mostra "substituída em DD/MM/AAAA", que é o `created_at` da versão que a substituiu, e a lista vai
  da mais recente para a mais antiga.
- **Só fica à vista o que está dentro da validade** (dono 17/12): a lista mostra os documentos sem
  validade ou ainda válidos; o topo avisa só o que vence em 30 dias. Os vencidos sem versão nova vão
  para a seção "Vencidos — histórico" (fechada, no fim da aba), cada um com "Nova versão". O Resumo
  também deixa de listar os vencidos da biblioteca. Nada muda no banco: é só a tela.

## 4. Erros

| Situação                    | O que a pessoa vê                                                             |
| --------------------------- | ----------------------------------------------------------------------------- |
| cota do dia (429 `COTA_IA`) | "Limite diário de leituras por IA atingido — preencha à mão ou tente amanhã." |
| IA lenta ou fora do ar      | "A IA não conseguiu ler agora — preencha à mão ou tente de novo."             |
| arquivo > 15 MB (413)       | "Arquivo grande demais para a IA (máx. 15 MB) — preencha à mão."              |
| sem permissão (403)         | "Sem permissão para ler documentos da habilitação."                           |
| leitura fraca               | campos preenchidos com aviso amarelo "Leitura incompleta: confira."           |

Nenhum erro de leitura impede gravar à mão.

## 5. Testes

- **Servidor** (`node --test`):
  - normalização e "fraco" de cada molde;
  - registro de moldes (bucket e permissão);
  - recusa de ref de outra empresa ou de outro bucket;
  - formato e tamanho;
  - cota com as ações novas.
- **Site** (Vitest):
  - regra "preencher só os vazios";
  - ligação ao Quadro técnico;
  - CAT repetida;
  - escolha da certidão a substituir (único, mesmo órgão, nenhum, vários, mais velha);
  - ordem e data do histórico;
  - estado da lista do envio de vários.
- **Antes de publicar:** suíte COMPLETA de `node --test "supabase/functions/**/*.test.ts"`, Vitest
  completo e `vite build`. Lição de 15/12: o guarda `trilha-imutavel` só aparece na suíte completa.
- **Teste real**, com a função publicada: uma CAT escaneada, uma CAT em PDF de texto e um lote de
  certidões, conferindo campo a campo.

## 6. Publicação (cada passo com OK do dono)

1. Função `ler-documento-ia` (nova, `--no-verify-jwt`).
2. Site (push na master; o deploy espera o CI verde).

Não há migração. A `ia-processar` não é tocada.
