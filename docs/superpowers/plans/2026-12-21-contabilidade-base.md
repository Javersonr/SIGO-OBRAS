# Contabilidade base — Plano de implementação

**Objetivo:** partidas dobradas dentro do SIGO, alimentadas pelo Financeiro, com conferência de documento
(nota fiscal ou outro) para cada pagamento, e balancete, DRE e balanço.

**Arquitetura:** motor contábil em funções puras (`apps/web/src/lib/contabil/`, sem banco e sem tela);
tabelas novas `contabil_*` em `public` (o SDK só enxerga `public`; um schema novo exigiria mudar a
configuração da API em produção); gravação por RPC atômica que confere débito = crédito e mês aberto;
telas como abas novas de `pages/Contabilidade.jsx`.

**Pilha:** JavaScript, Vitest, Postgres (Supabase), PGlite nos testes de banco, Edge Function Deno.

## Restrições globais

- Não alterar tabela do Financeiro nem pôr gatilho nelas. A contabilidade só lê.
- Nada é transmitido ao governo. A busca de notas é consulta; manifestação fica desligada.
- Cálculo é código fixo e testado. IA só sugere; pessoa confirma.
- Toda tabela tem `empresa_id uuid not null` e RLS por `current_empresa_id()`.
- Migração: arquivo novo, idempotente, termina em `select 'ok' as res;`. Número previsto **0193**
  (confirmar com o Javerson antes de aplicar). Quem aplica é o Javerson.
- Sem push, sem PR, sem comando contra produção. Entrega = commits na branch `feat/contabilidade-base`.
- Valores em centavos inteiros dentro do motor; nunca somar reais em ponto flutuante.

## Tarefas

| #   | Entrega                                                                       | Arquivos                                                | Teste                                          |
| --- | ----------------------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------- |
| 1   | Dinheiro em centavos e modelo de plano de contas de construtora               | `lib/contabil/dinheiro.js`, `plano-modelo.js`           | Vitest                                         |
| 2   | Porta de entrada: transação/transferência do Financeiro → evento              | `lib/contabil/eventos.js`                               | Vitest                                         |
| 3   | Situação de documento e casamento pagamento × nota                            | `lib/contabil/documentos.js`                            | Vitest                                         |
| 4   | Partidas: gerar, validar, regularizar, estornar                               | `lib/contabil/partidas.js`                              | Vitest                                         |
| 5   | Balancete, DRE e balanço                                                      | `lib/contabil/relatorios.js`                            | Vitest                                         |
| 6   | Migração: 10 tabelas, RLS, RPCs de gravação e fechamento                      | `supabase/migrations/0193_contabilidade_base.sql`       | PGlite `supabase/tests/contabil/`              |
| 7   | Abas: plano de contas, mapeamento, conferência, razão, relatórios, fechamento | `components/contabilidade/*`, `pages/Contabilidade.jsx` | Vitest nas funções de apoio + lint             |
| 8   | Busca de notas na Receita (resumos, sem manifestação)                         | `supabase/functions/dfe-consultar/`, `_shared/dfe.ts`   | teste da leitura da resposta com XML sintético |
| 9   | Sugestão de vínculo por IA                                                    | `supabase/functions/contabil-sugerir-vinculo/`          | teste do contrato de entrada/saída             |
| 10  | Suíte completa, lint, handoff em `docs/HANDOFF-CONTABILIDADE.md`              | —                                                       | `npm test`, `npm run lint`                     |

## Interfaces do motor (nomes fixos para as demais tarefas)

- `centavos(reais) → inteiro`, `reais(centavos) → número`
- `eventoDeTransacao(tx, { cnpjPorFornecedor, cnpjPorCliente }) → evento | null`
- `eventoDeTransferencia(tr) → evento`
- `situacaoDocumento(evento, vinculos, regra, justificado) → 'nao_exige' | 'com_nota' | 'com_outro_documento' | 'sem_documento' | 'divergente' | 'justificado'`
- `casarDocumentos(eventos, notas, vinculosExistentes, opcoes) → { sugestoes, notasSemPagamento }`
- `gerarPartidas(evento, situacao, mapas) → { partidas, avisos }`
- `gerarRegularizacao(evento, mapas) → { partidas, avisos }`
- `estornar(partidas) → partidas`
- `validarLancamento(partidas, contasPorId) → string[]` (lista de erros; vazia = válido)
- `balancete(contas, partidas, { inicio, fim }) → linhas`
- `dre(contas, partidas, { inicio, fim, centroCustoId }) → { receitas, despesas, resultado }`
- `balanco(contas, partidas, { ate }) → { ativo, passivo, patrimonioLiquido, resultado, confere }`

Evento: `{ origem, origem_id, tipo: 'despesa'|'receita'|'transferencia', valor, data, conta_financeira_id,
conta_destino_id, categoria_id, centro_custo_id, projeto_id, contraparte_cnpj, contraparte_nome, descricao }`.

Partida: `{ conta_id, natureza: 'D'|'C', valor, centro_custo_id, projeto_id }` (valor em reais, 2 casas).
