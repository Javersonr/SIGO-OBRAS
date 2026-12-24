-- ============================================================================
-- 0200: os códigos do sistema antigo dentro das listas de ferramentas.
-- ============================================================================
-- A importação trocou o código de cada ferramenta (24 letras e números viraram um uuid, com oito zeros na frente:
-- tools/import-dump.mjs), mas não entrou nas listas guardadas em jsonb. A lista de cada caminhão e os itens das
-- entregas ficaram apontando para o código antigo: a tela mostrava "ID: ..." no lugar do nome, e confirmar uma dessas
-- entregas daria erro.
-- Só troca o código de ferramenta que existe na mesma empresa. O resto fica como está. Rodar de novo não muda nada.
-- As telas antigas guardavam a lista como texto dentro do jsonb: jsonb_to_array (0030) lê dos dois jeitos.
-- ORDEM: rodar só com a entrega nova no ar. A tela antiga não confere se a peça está livre; era o código antigo que a
-- fazia dar erro. Com o código certo, ela tiraria a peça de quem já está com ela.
-- ============================================================================

update public.caminhao_campo_obrigatorio c
   set ferramenta_ids = n.ids
  from (
    select o.id, jsonb_agg(coalesce(to_jsonb(f.id), v.codigo) order by v.ordem) as ids
      from public.caminhao_campo_obrigatorio o
     cross join lateral jsonb_array_elements(public.jsonb_to_array(o.ferramenta_ids))
           with ordinality as v(codigo, ordem)
      left join public.ferramenta f
        on f.empresa_id = o.empresa_id
       and f.id = case when v.codigo #>> '{}' ~ '^[0-9a-f]{24}$' then lpad(v.codigo #>> '{}', 32, '0')::uuid end
     group by o.id
    having bool_or(f.id is not null)
  ) n
 where n.id = c.id;

update public.entrega_ferramental e
   set itens = n.itens
  from (
    select o.id,
           jsonb_agg(
             case when f.id is null then v.item else v.item || jsonb_build_object('ferramenta_id', f.id) end
             order by v.ordem
           ) as itens
      from public.entrega_ferramental o
     cross join lateral jsonb_array_elements(public.jsonb_to_array(o.itens))
           with ordinality as v(item, ordem)
      left join public.ferramenta f
        on f.empresa_id = o.empresa_id
       and f.id = case when v.item ->> 'ferramenta_id' ~ '^[0-9a-f]{24}$'
                       then lpad(v.item ->> 'ferramenta_id', 32, '0')::uuid end
     group by o.id
    having bool_or(f.id is not null)
  ) n
 where n.id = e.id;

select 'ok' as res;
