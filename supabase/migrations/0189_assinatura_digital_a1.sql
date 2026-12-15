-- 0189 — Assinatura digital A1 dos PDFs (spec docs/superpowers/specs/2026-12-15-assinatura-digital-a1-design.md)
--
-- Pedido do Javerson (15/12/2026): assinar procurações, declarações e o PDF das planilhas com o
-- certificado A1 do representante legal, do sócio e do engenheiro (responsável técnico),
-- cadastrados em Configurações → Empresa. Quem pode usar cada certificado: os usuários
-- autorizados no cadastro dele. Toda ação fica registrada.
--
-- Tudo aqui é SÓ DO SERVIDOR (Edge Function assinar-pdf, service role):
--   * certificado_assinatura — dados lidos do certificado, referência do .pfx no bucket privado,
--     id do segredo da senha no Vault e os autorizados (e-mails em minúsculas);
--   * assinatura_digital_registro — cadastro, troca de autorizados, remoção e cada assinatura;
--   * as duas com RLS ligada e NENHUMA política, e sem grant para anon/authenticated: a tela fala
--     só com a função;
--   * certificado_assinatura_guardar_senha / _senha / _apagar_senha: Vault, só servidor;
--   * bucket privado certificados-assinatura (100 KB, application/x-pkcs12) sem política em
--     storage.objects: nenhum usuário lê nem grava o .pfx.
--
-- Aditiva e idempotente. Não mexe em nada que existe. Se o Vault não existir, aborta inteira.

do $$
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'vault' and p.proname = 'create_secret'
  ) then
    raise exception 'Vault indisponível: habilite a extensão supabase_vault antes desta migração';
  end if;
end $$;

-- 1. Certificados -------------------------------------------------------------------------------
create table if not exists public.certificado_assinatura (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  papel text not null
    check (papel in ('representante_legal', 'socio', 'responsavel_tecnico', 'outro')),
  titular_nome text not null,
  titular_cpf text check (titular_cpf is null or titular_cpf ~ '^[0-9]{11}$'),
  tipo text not null check (tipo in ('e-CPF', 'e-CNPJ', 'outro')),
  nome_no_certificado text not null,
  emissor text not null default '',
  icp_brasil boolean not null default false,
  numero_serie text not null,
  valido_de timestamptz not null,
  valido_ate timestamptz not null,
  arquivo_ref text not null,
  senha_secret_id uuid,
  autorizados text[] not null default '{}',
  titular_email text,
  created_by_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

comment on table public.certificado_assinatura is
  'Certificados A1 para assinar PDFs (0189). Só o servidor lê e grava (RLS sem política).';
comment on column public.certificado_assinatura.autorizados is
  'E-mails (minúsculas) dos usuários da empresa que podem assinar com este certificado.';
comment on column public.certificado_assinatura.senha_secret_id is
  'id do segredo em vault.secrets com a senha do .pfx. Ler só pelo servidor: certificado_assinatura_senha(id).';
comment on column public.certificado_assinatura.arquivo_ref is
  'certificados-assinatura/<empresa_id>/<id>.pfx (bucket privado, sem política para usuários).';

create unique index if not exists certificado_assinatura_unico
  on public.certificado_assinatura (empresa_id, numero_serie, emissor)
  where deleted_at is null;
create index if not exists certificado_assinatura_empresa
  on public.certificado_assinatura (empresa_id)
  where deleted_at is null;

alter table public.certificado_assinatura enable row level security;
revoke all on table public.certificado_assinatura from anon, authenticated;

-- 2. Registro ----------------------------------------------------------------------------------
create table if not exists public.assinatura_digital_registro (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  evento text not null check (evento in ('cadastro', 'autorizados', 'remocao', 'assinatura')),
  certificado_id uuid references public.certificado_assinatura(id) on delete set null,
  titular_nome text,
  usuario_email text not null,
  arquivo_oportunidade_id uuid,
  oportunidade_id uuid,
  nome_arquivo text,
  ref_original text,
  ref_assinado text,
  sha256 text,
  detalhes jsonb,
  created_at timestamptz not null default now()
);

comment on table public.assinatura_digital_registro is
  'Registro da assinatura digital (0189): cadastro, autorizados, remoção e cada assinatura. Só servidor.';

create index if not exists assinatura_digital_registro_empresa
  on public.assinatura_digital_registro (empresa_id, created_at desc);
create index if not exists assinatura_digital_registro_certificado
  on public.assinatura_digital_registro (certificado_id, created_at desc);

alter table public.assinatura_digital_registro enable row level security;
revoke all on table public.assinatura_digital_registro from anon, authenticated;

-- 3. Senha no Vault (só servidor) ---------------------------------------------------------------
create or replace function public.certificado_assinatura_guardar_senha(p_id uuid, p_senha text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret uuid;
  v_empresa uuid;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'Acesso negado: senha do certificado só no servidor' using errcode = '42501';
  end if;
  if coalesce(p_senha, '') = '' then
    raise exception 'Senha do certificado vazia' using errcode = '22023';
  end if;
  select senha_secret_id, empresa_id into v_secret, v_empresa
    from public.certificado_assinatura
   where id = p_id and deleted_at is null
   for update;
  if not found then
    raise exception 'Certificado não encontrado' using errcode = 'P0002';
  end if;
  if v_secret is null then
    v_secret := vault.create_secret(
      p_senha,
      null,
      'Senha do certificado de assinatura (certificado_assinatura ' || p_id || ', empresa ' || v_empresa || ')'
    );
    update public.certificado_assinatura
       set senha_secret_id = v_secret, updated_at = now()
     where id = p_id;
  else
    perform vault.update_secret(v_secret, p_senha);
  end if;
end;
$$;

create or replace function public.certificado_assinatura_senha(p_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_secret uuid;
  v_senha text;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'Acesso negado: senha do certificado só no servidor' using errcode = '42501';
  end if;
  select senha_secret_id into v_secret
    from public.certificado_assinatura
   where id = p_id and deleted_at is null;
  if v_secret is null then
    return null;
  end if;
  select decrypted_secret into v_senha from vault.decrypted_secrets where id = v_secret;
  return v_senha;
end;
$$;

create or replace function public.certificado_assinatura_apagar_senha(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret uuid;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'Acesso negado: senha do certificado só no servidor' using errcode = '42501';
  end if;
  select senha_secret_id into v_secret from public.certificado_assinatura where id = p_id for update;
  if v_secret is not null then
    delete from vault.secrets where id = v_secret;
    update public.certificado_assinatura
       set senha_secret_id = null, updated_at = now()
     where id = p_id;
  end if;
end;
$$;

revoke all on function public.certificado_assinatura_guardar_senha(uuid, text) from public, anon, authenticated;
revoke all on function public.certificado_assinatura_senha(uuid) from public, anon, authenticated;
revoke all on function public.certificado_assinatura_apagar_senha(uuid) from public, anon, authenticated;
grant execute on function public.certificado_assinatura_guardar_senha(uuid, text) to service_role;
grant execute on function public.certificado_assinatura_senha(uuid) to service_role;
grant execute on function public.certificado_assinatura_apagar_senha(uuid) to service_role;

-- apagar a linha (hard delete) apaga o segredo junto
create or replace function public.certificado_assinatura_apagar_vault()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.senha_secret_id is not null then
    delete from vault.secrets where id = old.senha_secret_id;
  end if;
  return old;
end;
$$;
revoke all on function public.certificado_assinatura_apagar_vault() from public, anon, authenticated;
drop trigger if exists certificado_assinatura_apagar_vault on public.certificado_assinatura;
create trigger certificado_assinatura_apagar_vault
  after delete on public.certificado_assinatura
  for each row execute function public.certificado_assinatura_apagar_vault();

-- 4. Bucket privado do .pfx (sem política: só o service role) -----------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('certificados-assinatura', 'certificados-assinatura', false, 102400, array['application/x-pkcs12'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
