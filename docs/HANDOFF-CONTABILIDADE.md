# Handoff — Contabilidade base (etapa 1)

Branch `feat/contabilidade-base` (worktree `D:\Dev\sigoobras-wt-contabil`), a partir da master `cdbe9b9`; master `7d3ed95` incorporada em 22/12/2026.
**Migração 0193 aplicada em 22/12/2026. Sem push e sem confirmação das funções implantadas.**

Plano: `docs/superpowers/plans/2026-12-21-contabilidade-base.md`.

## O que existe

| Peça                                                    | Onde                                                                | Testes                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------- |
| Motor contábil (funções puras)                          | `apps/web/src/lib/contabil/`                                        | Vitest, 54 testes                                          |
| Banco: 10 tabelas `contabil_*`, RLS, travas e 5 funções | `supabase/migrations/0193_contabilidade_base.sql`                   | PGlite, 12 testes (`supabase/tests/contabil/t0193.mjs`)    |
| Telas: aba "Livros contábeis" em Contabilidade          | `apps/web/src/components/contabilidade/`                            | lint + build                                               |
| Busca de notas na Receita (consulta)                    | `supabase/functions/dfe-consultar/`, `_shared/dfe/`                 | `node --test`, 6 testes (só leitura da resposta)           |
| Sugestão de nota por IA                                 | `supabase/functions/contabil-sugerir-vinculo/`, `_shared/contabil/` | `node --test`, 4 testes (pedido e conferência da resposta) |

## Como funciona

1. **Porta de entrada.** Todo fato financeiro vira um _evento_ (`contabil_evento`). Hoje a origem é o
   Financeiro do SIGO (`transacao_financeira` com status Realizado e `transacao_transferencia`).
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

## Decisões que fogem do desenho original

- Tabelas em `public` com prefixo `contabil_` em vez de schema `contabil`: o SDK e o PostgREST só enxergam
  `public`; um schema novo exigiria mudar a configuração da API em produção.
- A sincronização roda pela tela (botão), não por gatilho nem agendamento.
- Recebimento sem regra cadastrada **não** trava o fechamento (a conferência da nota emitida entra com a
  apuração dos impostos, etapa 2). Pagamento sem regra exige nota.
- Regime da contabilidade nesta etapa: pelo pagamento/recebimento (data do pagamento). A provisão por
  competência (nota antes do pagamento) ficou para depois.
- `contabil_sugerir_vinculo` entrou em `ACOES_GERAIS` (`_shared/ia-cotas.ts`) para contar na cota diária.

## Não testado / pendente

- **Nenhum teste contra banco real nem tela aberta com dados** (o `npm run dev` usa produção; regra do AGENTS.md).
- **`dfe-consultar` nunca falou com a Receita.** Pontos a conferir no primeiro uso, com OK do Javerson:
  - se o ambiente das Edge Functions aceita `Deno.createHttpClient` com certificado de cliente;
  - se é preciso o segredo `ICP_BRASIL_CA_PEM` (cadeia da ICP-Brasil) para confiar no site da Receita;
  - o formato real da resposta (o leitor foi testado com XML sintético);
  - NFS-e e CT-e não são buscados (só NF-e modelo 55).
- **`contabil-sugerir-vinculo` nunca chamou a IA de verdade.**
- Testes de `_shared/assinatura/*` falham neste PC por falta do pacote `node-forge` na `node_modules`
  compartilhada; falham igual sem esta branch.
- Número da migração: **0193, confirmado pelo Javerson em 22/12/2026** (livre em todas as branches nessa data). **Aplicada em produção pelo Javerson em 22/12/2026** (ele informou "ok").
- A manifestação do destinatário ("Ciência da Operação"), que libera o XML completo, **não existe**: é envio
  ao governo e o dono decidiu não enviar nada.

## Para publicar (só o Javerson executa)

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
2. Plano de contas → Usar o modelo de construtora.
3. Mapear duas ou três categorias e a conta do banco.
4. Saldos de abertura com os valores do último balanço (ativo = passivo + PL).
5. Fechamento → escolher um mês com movimento → Lançar agora.
6. Documentos → conferir a lista de pendentes; aceitar uma sugestão, justificar um pagamento.
7. Relatórios → o balancete tem de dizer "Confere" e o saldo do banco tem de bater com o extrato.
8. Fechamento → Fechar o mês. Alterar uma despesa desse mês no Financeiro e lançar de novo: o ajuste
   tem de entrar na data de hoje, e o mês fechado tem de continuar igual.
