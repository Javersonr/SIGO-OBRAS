# Handoff — Contabilidade base (etapa 1)

Branch `feat/contabilidade-base` (worktree `D:\Dev\sigoobras-wt-contabil`), a partir da master `cdbe9b9`; master `7d3ed95` incorporada em 22/12/2026.
**Etapa 1, competência (0194), busca na Receita pelo repasse e barra de andamento: no ar em 28/12/2026.**
**Notas nas despesas (0205) e alíquotas por atividade (0206): construídas na branch, sem push e sem aplicar.** Ver a seção abaixo.

Plano: `docs/superpowers/plans/2026-12-21-contabilidade-base.md`.

## O que existe

| Peça                                                    | Onde                                                                | Testes                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------- |
| Motor contábil (funções puras)                          | `apps/web/src/lib/contabil/`                                        | Vitest, 85 testes                                          |
| Banco: 10 tabelas `contabil_*`, RLS, travas e 5 funções | `supabase/migrations/0193_contabilidade_base.sql`                   | PGlite, 12 testes (`supabase/tests/contabil/t0193.mjs`)    |
| Banco: competência e desfazer abertura                  | `supabase/migrations/0194_contabilidade_competencia.sql`            | PGlite, 7 testes (`t0194.mjs`)                             |
| Telas: aba "Livros contábeis" em Contabilidade          | `apps/web/src/components/contabilidade/`                            | Vitest com banco simulado, 5 testes (`telas.test.jsx`)     |
| Busca de notas na Receita (consulta)                    | `supabase/functions/dfe-consultar/`, `_shared/dfe/`                 | `node --test`, 6 testes (só leitura da resposta)           |
| Sugestão de nota por IA                                 | `supabase/functions/contabil-sugerir-vinculo/`, `_shared/contabil/` | `node --test`, 4 testes (pedido e conferência da resposta) |

## Notas nas despesas (0205) e alíquotas pela lei (0206)

- Financeiro > Despesas: quadro com as despesas sem nota (em vermelho), janela "Conciliar com as notas" (certas, conferir,
  criar despesa) e "Autorizar sem nota" com motivo. Lógica em `lib/notas-despesas.js`; gravação só pelas funções da 0205.
- Ligar uma nota só preenche campo vazio da despesa. Criar despesa entra em aberto e uma vez por nota.
- Depois da busca na Receita, o que tem CNPJ e valor iguais e par único é ligado sozinho.
- A autorização sem nota vale também como justificativa na Contabilidade.
- A Receita costuma mandar só o resumo. O anexo só existe quando vem o XML completo, que `dfe-consultar` agora guarda em
  `nfe-xml`. Baixar o XML das demais exige a "Ciência da Operação", que é envio ao governo e **não está autorizada**.
- Contabilidade > Configuração > Alíquotas: `lib/contabil/tabela-tributaria.js` tem as regras do Lucro Presumido por
  atividade, conferidas em 28/12/2026. A data da CBS (`INICIO_CBS`) e o fim do PIS/COFINS mudam se o Plenário do STF não
  confirmar o adiamento. A CBS de 2028 em diante não foi fixada.
- Certificado: a aba usa o mesmo cadastro da assinatura (`assinar-pdf`), que lê validade e certificadora do arquivo.
- Ordem para publicar: 0205 e 0206 no banco, push, e por último `functions deploy dfe-consultar`.

## Como funciona

1. **Porta de entrada.** Todo fato financeiro vira um _evento_ (`contabil_evento`). As origens são o
   Financeiro do SIGO (`transacao_financeira` paga e `transacao_transferencia`) e as notas fiscais.
   O módulo não tem chave estrangeira para a origem: outra fonte (extrato, planilha) entra pelo mesmo formato.
2. **Sincronização.** A tela calcula o que a contabilidade deveria ter, compara com o gravado e manda só a
   diferença para `contabil_gravar_lancamentos`. Rodar de novo não lança nada. O Financeiro não é alterado.
3. **Documento.** Cada pagamento tem situação: com nota, com outro documento, sem documento, divergente,
   justificado ou não exige. Sem documento ou divergente → conta transitória "Pagamentos pendentes de
   documentação". Valem como documento, sem ninguém vincular: nota ligada à transação
   (`nota_fiscal_eletronica.transacao_id`) e anexos do tipo `nota_fiscal`, `recibo` e `documento`.
   Comprovante de pagamento (PIX/TED) não vale.
4. **Fechamento.** `contabil_fechar_periodo` recusa o mês com pagamento sem documento e sem justificativa.
   Mês fechado não recebe lançamento; o que mudar depois entra como ajuste na data em que for lançado.
5. **Correção por estorno.** Lançamento e partida são imutáveis (gatilho). Mudou no Financeiro →
   estorna e relança.

## Regime de competência (0194)

| Fato                                                               | Lançamento                                                                                                                                               |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nota recebida                                                      | D categoria, C Fornecedores, na emissão                                                                                                                  |
| Pagamento ligado a nota cadastrada                                 | D Fornecedores (parte da nota) e D categoria (juros justificados), C banco                                                                               |
| Pagamento só com PDF da nota, recibo, justificado ou que não exige | D categoria, C banco, na data do pagamento                                                                                                               |
| Pagamento sem documento ou divergente                              | D transitória, C banco; trava o fechamento                                                                                                               |
| Nota emitida                                                       | D Clientes, C categoria, na emissão                                                                                                                      |
| Recebimento ligado a nota                                          | D banco, C Clientes                                                                                                                                      |
| Recebimento sem nota                                               | D banco, C "Recebimentos a identificar"; trava o fechamento até a pessoa dizer se é nota de antes da abertura (C Clientes) ou receita nova (C categoria) |

- A nota herda categoria, centro de custo e obra do maior pagamento ligado a ela; sem pagamento, a pessoa escolhe na tela.
- Remessa, devolução, comodato e afins (pela natureza da operação) não lançam; a pessoa decide por cima
  (`contabil_nota_tratamento`).
- Nota emitida antes da data da abertura não lança; o pagamento dela só baixa o saldo.
- PDF de nota anexado, com nota igual já cadastrada e não ligada: o pagamento fica divergente até ligar as duas, para
  o custo não entrar duas vezes.
- A 0194 troca, uma única vez, a regra das categorias de receita de "não exige" para "exige nota". Rendimento,
  empréstimo e aporte têm de ser marcados de novo como "não exige".
- Salário continua na data do pagamento até a etapa 3. Retenções na nota emitida ficam em aberto em Clientes até a etapa 2.
- Corrige um defeito da versão no ar: o índice do vínculo pagamento × nota era parcial e o banco recusava "Aceitar nota"
  e "Vincular" (erro 42P10).

## Como o Financeiro é lido (mesma regra do extrato, 0155)

- Paga = "pago" ou "realizado", em qualquer grafia. A versão no ar (`4563e8c`) só lê "Realizado" e **deixa de fora a maior parte
  dos pagamentos**: não usar os números dela.
- Data: pagamento; sem ela, vencimento; sem ela, lançamento.
- Parcelada: um evento por parcela paga (`contabil_evento.origem_parcela`), cada uma na sua data.
- Imposto retido na medição (`medicao_obra_imposto`): D ISS sobre serviços ou INSS retido a compensar, C Clientes; não passa pelo
  banco. Pressupõe a nota emitida cheia cadastrada; sem ela, Clientes fica com saldo credor.
- `transacao_financeira.chave_nfe` liga a despesa à nota de mesma chave; sem a nota cadastrada, a chave vale como nota anexada.

## Decisões que fogem do desenho original

- Tabelas em `public` com prefixo `contabil_` em vez de schema `contabil`: o SDK e o PostgREST só enxergam
  `public`; um schema novo exigiria mudar a configuração da API em produção.
- A sincronização roda pela tela (botão), não por gatilho nem agendamento.
- `contabil_sugerir_vinculo` entrou em `ACOES_GERAIS` (`_shared/ia-cotas.ts`) para contar na cota diária.

## Não testado / pendente

- **Nenhum teste contra banco real nem tela aberta com dados** (o `npm run dev` usa produção; regra do AGENTS.md).
- `dfe-consultar` já trouxe notas da Receita (28/12/2026). Pontos a conferir no primeiro uso, com OK do Javerson:
  - 23/12: a Receita pede o certificado por renegociação do TLS 1.2, que as Edge Functions não fazem.
    A consulta passa pelo repasse do VPS: instalação e segredos em `tools/dfe-repasse/README.md`;
  - o formato real da resposta (o leitor foi testado com XML sintético);
  - NFS-e e CT-e não são buscados (só NF-e modelo 55).
- **`contabil-sugerir-vinculo` nunca chamou a IA de verdade.**
- Testes de `_shared/assinatura/*` falham neste PC por falta do pacote `node-forge` na `node_modules`
  compartilhada; falham igual sem esta branch.
- Número **0194, confirmado pelo Javerson em 23/12/2026** (livre em todas as branches em 22/12/2026; a 0195 está em uso na `sigoobras-wt-conector-diretorio`).
- Número da migração: **0193, confirmado pelo Javerson em 22/12/2026** (livre em todas as branches nessa data). **Aplicada em produção pelo Javerson em 22/12/2026** (ele informou "ok").
- A manifestação do destinatário ("Ciência da Operação"), que libera o XML completo, **não existe**: é envio
  ao governo e o dono decidiu não enviar nada.

## Para publicar a versão por competência (só o Javerson executa)

**Primeiro a migração, depois o push**: o site novo lê colunas que só existem com a 0194. A versão atual do site funciona com
a 0194 aplicada.

```
cd C:\Users\javer\sigoobras-base
supabase db query --linked -f D:\Dev\sigoobras-wt-contabil\supabase\migrations\0194_contabilidade_competencia.sql
```

## Publicação da etapa 1 (feita em 22/12/2026, menos as funções)

```
cd C:\Users\javer\sigoobras-base   # pasta ligada ao projeto (a do worktree não é)
supabase db query --linked -f D:\Dev\sigoobras-wt-contabil\supabase\migrations\0193_contabilidade_base.sql
cd D:\Dev\sigoobras-wt-contabil      # aqui estão as funções novas
supabase functions deploy dfe-consultar --no-verify-jwt --project-ref fpyvdwpvxrubrkdwrqbs
supabase functions deploy contabil-sugerir-vinculo --no-verify-jwt --project-ref fpyvdwpvxrubrkdwrqbs
```

Depois do merge em `master` (que publica o site), a aba "Livros contábeis" aparece e fica desligada por
empresa até alguém clicar em "Ligar contabilidade".

Para desfazer a migração: as tabelas `contabil_*` e as colunas `empresa_config_fiscal.contabilidade_ativa`,
`nota_fiscal_eletronica.origem_captura` e `.nsu` são só acréscimos; nada do Financeiro depende delas.

## Roteiro de teste manual (Javerson)

1. Contabilidade → Livros contábeis → Ligar contabilidade.
2. Plano de contas → Usar o modelo de construtora (quem já usou: "Acrescentar as contas que faltam").
3. Mapear duas ou três categorias e a conta do banco.
4. Saldos de abertura com os valores do último balanço (ativo = passivo + PL).
5. Fechamento → escolher um mês com movimento → Lançar agora.
6. Documentos → conferir os pagamentos pendentes; aceitar uma sugestão, justificar um pagamento; dizer de onde veio cada
   recebimento; escolher a categoria das notas sem pagamento.
7. Relatórios → o balancete tem de dizer "Confere" e o saldo do banco tem de bater com o extrato.
8. Fechamento → Fechar o mês. Alterar uma despesa desse mês no Financeiro e lançar de novo: o ajuste
   tem de entrar na data de hoje, e o mês fechado tem de continuar igual.
