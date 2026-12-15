-- Conferência da 0188 (rodar DEPOIS de aplicar: npx supabase db query --linked -f este arquivo).
-- Só leitura. Cada linha deve sair com ok = true.
select 'tabelas com RLS ligada' as item,
       bool_and(c.relrowsecurity) and count(*) = 2 as ok
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('certificado_assinatura', 'assinatura_digital_registro')
union all
select 'nenhuma política nas tabelas', count(*) = 0
  from pg_policies
 where schemaname = 'public'
   and tablename in ('certificado_assinatura', 'assinatura_digital_registro')
union all
select 'anon/authenticated sem privilégio nas tabelas', count(*) = 0
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name in ('certificado_assinatura', 'assinatura_digital_registro')
   and grantee in ('anon', 'authenticated')
union all
select 'funções do Vault security definer', count(*) = 4 and bool_and(p.prosecdef)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in (
     'certificado_assinatura_guardar_senha', 'certificado_assinatura_senha',
     'certificado_assinatura_apagar_senha', 'certificado_assinatura_apagar_vault'
   )
union all
select 'authenticated não executa as funções do Vault',
       not has_function_privilege('authenticated', 'public.certificado_assinatura_senha(uuid)', 'execute')
   and not has_function_privilege('authenticated', 'public.certificado_assinatura_guardar_senha(uuid, text)', 'execute')
   and not has_function_privilege('anon', 'public.certificado_assinatura_senha(uuid)', 'execute')
union all
select 'bucket privado de 100 KB', bool_and(not public and file_size_limit = 102400) and count(*) = 1
  from storage.buckets where id = 'certificados-assinatura'
union all
select 'nenhuma política do bucket em storage.objects', count(*) = 0
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and (qual ilike '%certificados-assinatura%' or with_check ilike '%certificados-assinatura%');
