# Conector de IA: correções do primeiro teste real de ponta a ponta

O roteiro "Montar a licitação completa" foi testado numa licitação real (24/11/2026). O dono pediu para
corrigir todos os defeitos encontrados e decidiu as quatro regras (25/11/2026); o desenho foi aprovado em
21/12/2026.

**Decisões do dono**

1. **Habilitação:** só o que o edital pede, mais as certidões essenciais. Tipo com vários documentos não é
   copiado: volta a lista para escolher. "Outro" só entra escolhido um a um.
2. **Desconto:** linear, pelo valor do lance: o SIGO acha o % que chega mais perto **sem passar** e mostra a
   diferença.
3. **Assinante:** por declaração. O representante legal é o padrão; o responsável técnico pode ser pedido.
4. **Oportunidade que já virou obra:** recusar e explicar; só gravar se o usuário confirmar.

**Limites:** as funções `mcp` e `mcp-oauth` (esta só pela trava do envio por link, §E) e os módulos `_shared`
que elas usam. Sem migração e sem mudança de tela.
Publicação só com o OK do dono. O que não muda: `anexar_acervo` continua copiando todas as CATs pedidas.

## A. `anexar_habilitacao`

| Pedido                          | O que copia                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| sem `tipos` nem `documento_ids` | tipos exigidos na análise do edital + `TIPOS_ESSENCIAIS`; tipo com 2+ documentos em vigor volta em `escolher` |
| `tipos`                         | todos os em vigor dos tipos pedidos (como hoje); `outro` nunca: volta em `escolher`                           |
| `documento_ids` (novo)          | exatamente esses (até 60); fora da biblioteca em vigor vai em `falhas`                                        |

- `tipos` e `documento_ids` juntos: erro de validação.
- Tipo com vários documentos em que ao menos um já está na oportunidade está resolvido: não volta em `escolher`.
  Exceção: a cópia que está lá vence antes da sessão e outro documento do tipo vale nela (volta em `escolher`).
- No padrão, os documentos em vigor do tipo `outro` voltam só listados em `outros_na_biblioteca`, com aviso.
- Sem análise do edital: só os essenciais, com aviso. Análise sem a lista de documentos (`outros_documentos`
  vazio): o mesmo aviso, e `exigido_no_edital` fica nulo no que ela não exige.
- `faltam` passa a cobrir o mesmo escopo (exigidos + essenciais).
- **Sem cópia repetida:** documento que já tem cópia na oportunidade e não mudou vai em `ja_anexados`.
  "Não mudou" = `arquivo_oportunidade.created_at` ≥ `acervo_documento.updated_at` + 5 min. Usa-se `created_at`
  e não `updated_at`: mover a cópia de pasta mexe no `updated_at` e faria uma certidão trocada na biblioteca
  passar por atual. A troca no lugar não mexe no `created_at`, então o documento trocado depois da primeira
  cópia é sempre copiado de novo: repete trabalho, nunca deixa versão velha.
- **Continuação por tempo:** o aviso manda repetir com `documento_ids` = os de `nao_processados` (antes eram os
  tipos, e por isso o começo do tipo era copiado outra vez).

## B. Análise do edital e checklist

Cada item de `habilitacao.outros_documentos` pode trazer, só pelo conector (o esquema da `ia-processar` não
muda; há teste que trava os prompts dela):

| Campo               | Significado                                                                       |
| ------------------- | --------------------------------------------------------------------------------- |
| `tipos_documento`   | tipos da biblioteca que comprovam a exigência (menos `outro`)                     |
| `declaracao_modelo` | chave do modelo da empresa que cobre a exigência                                  |
| `declaracao_titulo` | título da declaração do modelo do próprio edital (o mesmo do `gerar_declaracoes`) |
| `no_portal`         | a declaração é marcada no portal da licitação, sem arquivo                        |

- `sanearEdital` guarda só valor válido e só quando veio: análise antiga e a da IA da tela ficam iguais.
- A marcação **soma** ao reconhecimento por palavras: corrige o que as palavras não acham e nunca esconde outra
  exigência da mesma linha (revisão de 21/12). Na dúvida, a linha fica em `verificar`:
  - documentos: vale a lista marcada; se as palavras acham um documento que ela não traz (inclusive com a lista
    vazia, que quer dizer "nenhum destes tipos serve"), a linha fica em `verificar`;
  - modelo padrão marcado: valem ele e os outros modelos que o texto cita; modelo próprio ou título do edital
    valem sozinhos, salvo se a linha cita mais de uma declaração;
  - linha que cita mais declarações do que as exigidas: `verificar`;
  - marcação com modelo que a empresa não tem é ignorada.
- `no_portal`: situação `no_portal`, fora de `verificar`, com lembrete em `proximos_passos` e contador
  `resumo.no_portal`. Não trava o `pronto`. Só vale em linha com **uma** declaração: com duas ou mais, a linha
  fica em `verificar`. Também dispensa o arquivo da declaração ME/EPP quando a exigência
  marcada é essa.
- **Declaração do modelo do edital:** `declaracao_titulo` vira a mesma chave do arquivo gerado
  (`declaracao:edital_…:pdf`), então a exigência fica coberta; também cobre o PDF de título com as mesmas
  palavras significativas ("(Anexo V)" a mais não conta) ou, se o título cita modelos padrão, os PDFs de **todos**
  eles. Sem marcação, a exigência que as palavras não reconhecem e que cita **uma** declaração é coberta pelo PDF
  cujo título tenha ao menos duas palavras significativas e **todas** elas estejam no texto da exigência, desde
  que esse PDF não sirva a outra linha. Em todos os casos a negação ("não", "sem", "inexistência") tem de estar
  nos dois ou em nenhum.
- Licitação exclusiva ME/EPP: a declaração feita pelo modelo do edital que cita ME/EPP cobre a exigência (não é
  pedida duas vezes).
- **Exigência econômica do tipo `outro`** que o texto identifica como outro documento (ex.: certidão de falência)
  passa a exigir esse documento; o balanço continua exigido se a linha também fala nele.
- O roteiro de leitura manda registrar habilitação jurídica, fiscal, social e trabalhista item por item.
- `registrar_atende`: a descrição diz quais pendências o SIGO cria sozinho, e a resposta traz
  `pendencias_automaticas`.

## C. Orçamento e proposta

- `aplicar_desconto` aceita `desconto_pct` **ou** `valor_alvo`. Com o alvo: o menor % (2 casas) cujo total não
  passa dele. A resposta traz `valor_alvo` e `diferenca_para_o_alvo`. Alvo acima da referência ou inalcançável:
  nada é gravado.
- `registrar_proposta`: se a última versão é `Rascunho` com o mesmo valor e a mesma descrição (ela traz o
  desconto e a quantidade de itens), devolve essa versão com `ja_registrada: true`.
- `ler_orcamento` traz `propostas` (versão, valor, descrição, status, data, autor). Rascunho sai sem data de
  envio, como na tela.

## D. Assinante da declaração

- Item de `gerar_declaracoes` aceita `assinante`: `representante` (padrão) ou `responsavel_tecnico`, e
  `profissional_id` (de `ler_acervo`) quando há mais de um RT ativo. Sem RT, ou com vários e sem escolha: nada é
  gerado e volta a lista.
- Bloco de assinatura do RT: nome, "Responsável técnico – títulos", registro e empresa. Sem CPF: o quadro
  técnico não tem CPF.
- Os seis modelos padrão dizem "por intermédio de seu representante legal": com RT são recusados. Vale o texto do
  edital ou um modelo próprio da empresa.
- Pedido só com declarações do RT não exige o representante legal no cadastro.

## E. Oportunidade que já virou obra

- Critério: existe `projeto` vivo com `oportunidade_origem_id` = a oportunidade (arquivada ou não: o estrago é o
  mesmo, porque o que é gravado depois do "Ganho" não chega à obra).
- Uma trava só, em volta das ferramentas que gravam com `oportunidade_id`: recusa com `ja_virou_obra`, o nome da
  obra e o link de Projetos. `confirmar_ganha: true` grava assim mesmo.
- `obter_oportunidade` traz `arquivado` e `obra`.
- A camada de dados ganha uma leitura própria (`obraDaOportunidade`). A tabela `projeto` **não** entra na lista
  aberta às ferramentas: elas não passam a gravar em obra.
- O site não abre uma obra por link direto: vai o link da lista de Projetos.
- **Envio por link** (`registrar_arquivos` e a página de envio): o link gerado antes do "Ganho" é recusado com
  `ja_virou_obra`, sem tocar os arquivos nem gastar o link. O gerado depois já passou pela trava do
  `gerar_link_envio` (com a confirmação) e registra.

## Testes

`node --test` das funções e Vitest do site (paridades), inteiros. Casos obrigatórios: certidão trocada na
biblioteca é recopiada mesmo se a cópia mudou de pasta; "outro" nunca é copiado sem `documento_ids`; `no_portal`
não esconde outra exigência; desconto pelo alvo nunca passa do alvo; RT recusado nos modelos padrão; oportunidade
de outra empresa continua "não encontrada" com a trava.

## Fora do escopo (dados, não código)

Balanço e índices no perfil do acervo, PDFs das CATs, logo em formato aceito, certidões cadastradas no tipo
errado e exclusão das cópias a mais. A diferença de centavos entre o total importado e o da prefeitura já é
avisada na importação: vem do BDI aplicado sobre o total da planilha.
