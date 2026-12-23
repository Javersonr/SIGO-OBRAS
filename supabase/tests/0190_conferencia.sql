-- Conferência da 0190 (rodar DEPOIS de aplicar: npx supabase db query --linked -f este arquivo).
-- Só leitura. Cada linha deve sair com ok = true.
with pol as (
  select policyname, cmd, permissive, roles::text as papeis
    from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
)
select 'usuário do app sem UPDATE/DELETE fora do contratacao' as item,
       count(*) = 0 as ok
  from pol
 where permissive = 'PERMISSIVE'
   and cmd in ('UPDATE', 'DELETE', 'ALL')
   and policyname not like '%\_super\_admin'
   and policyname not in ('contratacao_tenant_update', 'contratacao_tenant_delete')
union all
select 'contratacao mantém UPDATE e DELETE (renomear anexo do candidato)', count(*) = 2
  from pol
 where policyname in ('contratacao_tenant_update', 'contratacao_tenant_delete')
union all
-- campo-arquivos (0196) não entra nos 22: fica fora do ensure_tenant_bucket, só com a regra de leitura
select 'os 22 buckets da empresa mantêm leitura, envio e super admin',
       count(*) filter (where policyname like '%\_tenant\_select' and cmd = 'SELECT') = 22
   and count(*) filter (where policyname like '%\_tenant\_insert' and cmd = 'INSERT') = 22
   and count(*) filter (where policyname like '%\_super\_admin' and cmd = 'ALL') = 22
  from pol
union all
select 'campo-arquivos: usuário do app só lê; quem grava é a função portal-campo', count(*) = 0
  from pol
 where policyname like 'campo\_arquivos%' and cmd <> 'SELECT'
union all
select 'nenhuma policy para anon em storage.objects', count(*) = 0
  from pol
 where papeis like '%anon%' or papeis like '%public%'
union all
select 'ensure_tenant_bucket não cria mais UPDATE/DELETE de usuário',
       position('_tenant_update' in d) = 0 and position('_tenant_delete' in d) = 0
   and position('recibos' in d) > 0
  from (select pg_get_functiondef('public.ensure_tenant_bucket(text)'::regprocedure) as d) f
union all
select 'ensure_tenant_bucket só pela service role',
       not has_function_privilege('authenticated', 'public.ensure_tenant_bucket(text)', 'execute')
   and not has_function_privilege('anon', 'public.ensure_tenant_bucket(text)', 'execute')
   and has_function_privilege('service_role', 'public.ensure_tenant_bucket(text)', 'execute');
