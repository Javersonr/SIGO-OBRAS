# Agente de Despesas — valor decidido pela IA e conferido pelo código (07/12/2026)

Complementa o §7.4 de `2026-11-26-agente-despesas-whatsapp-design.md`.

## Por quê

Três revisões independentes de 07/12 mostraram que decidir o valor de um pedido escrito por padrões de texto
(regex e listas de palavras) erra nos dois sentidos: lê quantidade, parcela ou preço unitário como valor
("Pagar 3 diárias" → R$ 3,00; "2 diárias de R$ 180,00 cada" → R$ 180,00) e não entende pedido de uma parte
("parcela de dezembro da nota", "só as peças", "descontando o vale"). Quem entende a frase é a IA; o código não
confia nela, confere.

## Regra

A IA que lê o texto do pedido devolve `valor_pedido`:

| `como`              | significado                                                                                         | o que o código faz                                                                                                                                                                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `escrito`           | a mensagem escreve o valor a pagar                                                                  | aceita só se `trecho` está na mensagem (fora de chave PIX, CPF/CNPJ e códigos) e algum número do trecho, lido de forma flexível ("1.500,00", "1500", "2,500", "1,500.00", "1 500,00", "1,5k", "2 mil e 500", "quarenta e cinco reais"), é igual ao `valor` |
| `conta`             | o valor sai de uma conta com números escritos (soma, multiplicação, porcentagem)                    | aceita se cada número está no trecho e o resultado bate com o `valor` (1 centavo); aviso `valor_calculado` no grupo                                                                                                                                        |
| `parte`             | pede uma parte de algo cujo valor não escreve (metade, entrada, restante, uma parcela, só as peças) | A COMPLETAR, aviso `valor_parte` no grupo                                                                                                                                                                                                                  |
| `documento_inteiro` | manda pagar o documento anexado inteiro, sem escrever o valor                                       | pode usar o valor do documento (abaixo)                                                                                                                                                                                                                    |
| `nao_diz`           | não diz quanto pagar                                                                                | pode usar o valor do documento (abaixo)                                                                                                                                                                                                                    |

Valor da IA que não confere → A COMPLETAR, aviso `valor_nao_conferido` no grupo com o valor que a IA leu.

Ordem do valor da despesa que sai do texto:

1. código PIX copia e cola ou linha digitável com valor (como antes);
2. parcelas montadas pelo leitor de parcelas (como antes);
3. `valor_pedido` conferido;
4. documento anexado, só com `documento_inteiro` ou `nao_diz` e sem valor em dinheiro escrito no texto
   (R$, centavos, "reais", "mil"):
   - B: o único orçamento/documento lido do favorecido (a chave PIX de CPF/CNPJ manda; sem ela, o documento escrito
     no texto), aviso `valor_do_anexo`;
   - C (regra do dono, 04/12): a nota fiscal ou o recibo emitido pelo CPF/CNPJ da única chave PIX do pedido, sem outro
     documento no texto, anexo de outra pessoa, arquivo sem leitura no lote ou duas notas com valores diferentes,
     aviso `valor_da_nota`;
5. senão, A COMPLETAR.

Valor em dinheiro escrito no texto que não é o valor aceito nem número da conta → aviso `varios_valores` (o valor
fica). Com `documento_inteiro`/`nao_diz` e valor em dinheiro escrito → A COMPLETAR com `valor_nao_conferido`.

IA que não leu o texto (falha, cota) ou leitura antiga sem `valor_pedido`: só um único valor em dinheiro escrito
(R$, centavos, "reais", "mil"); número sem formato de dinheiro ("pagar 3", "pix 350") não vale; documento anexado
não dá o valor.

As listas de palavras de "parte do valor" saem: a IA decide `parte`.
