-- 0206_aliquotas_por_atividade.sql
-- Alíquotas preenchidas pela lei, por atividade da empresa: guarda a atividade, a base legal, a
-- situação (confirmada, provisória, a conferir) e a chave que evita preencher duas vezes.
-- Entram CBS e IBS (LC 214/2025). Não muda as alíquotas já cadastradas. Idempotente.

begin;

alter table public.aliquota_imposto drop constraint if exists aliquota_imposto_imposto_check;
alter table public.aliquota_imposto add constraint aliquota_imposto_imposto_check
  check (imposto in ('PIS','COFINS','IRPJ','CSLL','ISS','ICMS','IPI','INSS','IRRF','CBS','IBS'));

alter table public.aliquota_imposto
  add column if not exists atividade text,
  add column if not exists base_legal text,
  add column if not exists situacao_legal text
    check (situacao_legal in ('confirmada','provisoria','conferir')),
  add column if not exists chave_tabela text;

create unique index if not exists aliquota_imposto_tabela_uq
  on public.aliquota_imposto(empresa_id, chave_tabela)
  where chave_tabela is not null and deleted_at is null;

commit;

notify pgrst, 'reload schema';

select 'ok' as res;
