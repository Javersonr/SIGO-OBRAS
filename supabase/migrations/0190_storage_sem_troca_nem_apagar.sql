-- 0190 — Usuário do app não troca nem apaga arquivo já enviado no Storage
-- ============================================================================
-- Antes: as policies <bucket>_tenant_update e <bucket>_tenant_delete (0015, recriadas na 0108)
-- deixavam QUALQUER usuário logado da empresa trocar o conteúdo ou apagar qualquer arquivo da
-- pasta <empresa>/ do bucket, sem conferir permissão de aba nem quem enviou. Ex.: trocar o PDF
-- de uma proposta na aba Arquivos da oportunidade sem mudar o caminho gravado na tabela.
-- Tirar só o UPDATE não fecha: apagar e enviar de novo no mesmo caminho dá no mesmo. Por isso
-- saem os dois.
--
-- Quem troca ou apaga hoje (levantamento de 15/12/2026 na master 3ed253a e nas branches abertas):
--   * o site só LÊ e ENVIA arquivo novo: UploadFile do @sigoobras/sdk grava em
--     <empresa>/<aaaa>/<mm>/<uuid>-<nome> com upsert: false; o EAD e os portais usam URL assinada
--     de envio, também sem upsert;
--   * nenhuma tela apaga arquivo do Storage (a exclusão é lógica, na tabela);
--   * o que troca ou apaga no servidor (recibo-pdf, conector, portais) usa a service role, que
--     não passa por RLS;
--   * ÚNICA exceção: Segurança do Trabalho → Contratação renomeia os anexos do candidato com
--     storage.move() (ContratacaoTab.jsx), e o move exige UPDATE. O bucket contratacao fica como está.
--
-- Depois: nos outros 21 buckets o usuário do app lê e envia arquivo novo; trocar e apagar ficam
-- com o servidor (service role) e com o super admin (<bucket>_super_admin, que não muda).
-- As policies RESTRITIVAS de UPDATE/DELETE de habilitacao (0159) e treinamentos (0147) ficam:
-- sem policy permissiva de usuário elas não liberam nada, e continuam valendo para o super admin.
-- ensure_tenant_bucket deixa de criar e de recriar UPDATE/DELETE de usuário: bucket novo nasce
-- assim, e rodar a função de novo num bucket existente não devolve o que saiu aqui nem mexe no
-- contratacao. Bucket novo que precise trocar ou apagar pelo site cria a policy na própria migração.
--
-- Só tira permissão: não apaga nem altera nenhum arquivo. Desfazer (um bucket): recriar as duas
-- policies "tenant UPDATE" e "tenant DELETE" como na 0108.
-- Conferência depois de aplicar: supabase/tests/0190_conferencia.sql.
-- ============================================================================

begin;
-- as policies em storage.objects pedem trava exclusiva; sem ela em 10 s, desfaz tudo
set local lock_timeout = '10s';

-- 1) tira UPDATE e DELETE do usuário do app (todos os buckets da empresa menos contratacao)
do $$
declare
  b text;
begin
  foreach b in array array[
    'anexos-cotacao', 'anexos-oportunidade', 'assinaturas', 'biometria', 'boletos',
    'certificados', 'comprovantes', 'comprovantes-pagamento', 'diario-obra',
    'documentos-assinados', 'fotos-ferramentas', 'fotos-funcionarios', 'fotos-materiais',
    'habilitacao', 'inspecoes', 'laudos', 'logos-empresa', 'nfe-pdf', 'nfe-xml',
    'templates', 'treinamentos'
  ] loop
    execute format('drop policy if exists %I on storage.objects', b || '_tenant_update');
    execute format('drop policy if exists %I on storage.objects', b || '_tenant_delete');
  end loop;
end $$;

-- 2) ensure_tenant_bucket (0108) sem UPDATE/DELETE de usuário. O resto é igual à 0108:
--    nome validado, %I nos nomes, trava da pasta <empresa>/recibos/ e só service role executa.
create or replace function public.ensure_tenant_bucket(bucket_name text)
returns void
language plpgsql
security definer
set search_path = public, storage
as $$
begin
  if bucket_name !~ '^[a-z0-9][a-z0-9-]{1,62}$' then
    raise exception 'nome de bucket inválido: %', bucket_name;
  end if;

  insert into storage.buckets (id, name, public)
  values (bucket_name, bucket_name, false)
  on conflict (id) do nothing;

  -- UPDATE e DELETE de usuário ficam de fora de propósito (0190): não cria nem recria
  execute format('drop policy if exists %I on storage.objects', bucket_name || '_tenant_select');
  execute format('drop policy if exists %I on storage.objects', bucket_name || '_tenant_insert');
  execute format('drop policy if exists %I on storage.objects', bucket_name || '_super_admin');

  -- <empresa>/recibos/ = PDFs de recibo quitado: só o servidor grava/troca/apaga
  execute format($p$
    create policy %I on storage.objects
      for all to authenticated
      using (bucket_id = %L and public.current_user_is_super_admin()
             and coalesce((storage.foldername(name))[2], '') <> 'recibos')
      with check (bucket_id = %L and public.current_user_is_super_admin()
                  and coalesce((storage.foldername(name))[2], '') <> 'recibos')
  $p$, bucket_name || '_super_admin', bucket_name, bucket_name);

  execute format($p$
    create policy %I on storage.objects
      for select to authenticated
      using (bucket_id = %L
             and (storage.foldername(name))[1] = public.current_empresa_id()::text)
  $p$, bucket_name || '_tenant_select', bucket_name);

  execute format($p$
    create policy %I on storage.objects
      for insert to authenticated
      with check (bucket_id = %L
                  and (storage.foldername(name))[1] = public.current_empresa_id()::text
                  and coalesce((storage.foldername(name))[2], '') <> 'recibos')
  $p$, bucket_name || '_tenant_insert', bucket_name);
end;
$$;

revoke execute on function public.ensure_tenant_bucket(text) from public, anon, authenticated;
grant execute on function public.ensure_tenant_bucket(text) to service_role;

commit;

-- O que sobrou de UPDATE/DELETE para usuário do app (esperado: só contratacao_*)
select policyname, cmd
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and cmd in ('UPDATE', 'DELETE') and permissive = 'PERMISSIVE'
 order by policyname;
