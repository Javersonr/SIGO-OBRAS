-- ============================================================================
-- 0202: o pedido de entrega guarda os itens como lista, nunca como texto.
-- ============================================================================
-- A tela antiga gravava os itens como texto dentro do jsonb; a nova grava a lista. Quem ficou com a aba antiga aberta
-- depois da troca do site confirmaria um pedido novo sem ver se a peça está livre e sem dividir o lote. Esta trava
-- recusa a gravação do pedido, que é a primeira que a tela antiga faz: o estoque não muda.
-- ORDEM: logo depois que o site novo entrar, e antes da 0200. Antes do site, a tela antiga não conseguiria pedir nada.
-- Rodar de novo não muda nada.
-- ============================================================================

update public.entrega_ferramental
   set itens = public.jsonb_to_array(itens)
 where jsonb_typeof(itens) <> 'array';

alter table public.entrega_ferramental drop constraint if exists entrega_ferramental_itens_lista;
alter table public.entrega_ferramental
  add constraint entrega_ferramental_itens_lista check (jsonb_typeof(itens) = 'array');

select 'ok' as res;
