-- ============================================================================
-- desfazer-agente-despesas.sql — volta atrás das migrações 0185 e 0186 (Agente de Despesas no WhatsApp).
-- Spec: docs/superpowers/specs/2026-11-26-agente-despesas-whatsapp-design.md, §5.13 e §12 (passo 2).
--
-- QUANDO USAR: SÓ ANTES de existir lote real. Depois disso as despesas criadas ficam (são registros financeiros) e
-- as tabelas guardam o vínculo com o pedido: a volta atrás passa a ser revogar a chave do canal (§12, passo 9) e
-- deixar as tabelas. Conferir antes: select count(*) from public.agente_despesas_lote where modo = 'real'; = 0.
--
-- Não toca em transacao_financeira nem em transacao_anexo (só tira o índice parcial dos anexos do agente), nem em
-- fornecedor: os fornecedores que o agente cadastrou (0186) ficam, são cadastros. Para achá-los:
--   select entidade_id from public.audit_log where entidade = 'fornecedor' and usuario_email = 'agente-despesas';
--
-- SÓ A 0186 (o agente volta a NÃO cadastrar fornecedor, a 0185 continua): rodar apenas estes dois passos, nesta
-- ordem, e publicar antes a versão da função que não manda fornecedor_novo:
--   1. drop function if exists public.agente_despesas_fornecedor_do_pedido(uuid, jsonb, uuid, integer);
--   2. supabase db query --linked -f supabase/migrations/0185_agente_despesas.sql
--      (idempotente: o create or replace devolve a agente_despesas_lancar da 0185, mesma assinatura).
--
-- Aplicar tudo (Javerson): supabase db query --linked -f tools/desfazer-agente-despesas.sql
-- ============================================================================

do $$ begin perform cron.unschedule('agente_despesas_retencao'); exception when others then null; end $$;
drop function if exists public.agente_despesas_lancar(uuid, uuid, integer, jsonb, jsonb, jsonb);
drop function if exists public.agente_despesas_fornecedor_do_pedido(uuid, jsonb, uuid, integer);
drop function if exists public.agente_despesas_anexar(uuid, uuid, uuid, text);
drop function if exists public.agente_despesas_descartar(uuid, uuid, text);
drop function if exists public.agente_despesas_candidatas_nota(uuid, text, numeric, date, uuid);
drop function if exists public.agente_despesas_buscar(uuid, text, numeric, date);
drop function if exists public.agente_despesas_pendencias(uuid, date, integer, date);
drop function if exists public.agente_despesas_retencao();
drop function if exists public.agente_despesas_tem_comprovante(public.transacao_financeira);
drop function if exists public.agente_despesas_tem_nota_ou_recibo(public.transacao_financeira);
drop index if exists public.transacao_anexo_agente_despesas_uniq;
drop table if exists public.agente_despesas_documento, public.agente_despesas_lancamento,
  public.agente_despesas_item, public.agente_despesas_lote, public.agente_despesas_config;
select 'ok' as res;
