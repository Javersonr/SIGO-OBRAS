-- ============================================================================
-- desfazer-agente-despesas.sql — volta atrás das migrações 0185, 0186, 0188, 0191 e 0192 (Agente de Despesas no WhatsApp).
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
-- SÓ A 0186 (o agente volta a NÃO cadastrar fornecedor, a 0185 continua): rodar apenas estes passos, nesta
-- ordem, e publicar antes a versão da função que não manda fornecedor_novo:
--   1. drop function if exists public.agente_despesas_fornecedor_do_pedido(uuid, jsonb, uuid, integer);
--   2. supabase db query --linked -f supabase/migrations/0185_agente_despesas.sql
--      (idempotente: o create or replace devolve a agente_despesas_lancar da 0185, mesma assinatura).
--   3. com a 0188 aplicada: supabase db query --linked -f supabase/migrations/0188_agente_despesas_fundo_fixo.sql
--      (a 0185 reaplicada volta tem_comprovante e candidatas_nota para a versão dela; a 0188 as redefine de novo).
--   4. com a 0191 aplicada: supabase db query --linked -f supabase/migrations/0191_agente_despesas_documentos_tela.sql
--      (a 0185 reaplicada volta agente_despesas_anexar e tem_nota_ou_recibo para a versão dela; a 0191 as redefine).
--   5. com a 0192 aplicada: nada a reaplicar (a 0185 não redefine a agente_despesas_resolver_reenviados; reaplicar
--      a 0192 também pode, é idempotente).
--
-- SÓ A 0188 (o fundo fixo deixa de lançar pago; o resto continua): publicar antes a versão da função sem o fundo fixo,
-- rodar os três drops da 0188 abaixo e reaplicar a 0185, a 0186 e (se aplicada) a 0191, nesta ordem; a 0192, se
-- aplicada, fica como está (não depende da 0188). As despesas pagas já lançadas ficam.
--
-- SÓ A 0191 (sai a aba Documentos do WhatsApp; o resto continua): seguir o "Desfazer" do cabeçalho da 0191; a 0192,
-- se aplicada, fica (não depende da 0191 nem é redefinida pela 0185 reaplicada).
--
-- SÓ A 0192 (o agente deixa de fechar a cópia velha do arquivo reenviado; o resto continua): seguir o "Desfazer" do
-- cabeçalho da 0192.
--
-- Aplicar tudo (Javerson): supabase db query --linked -f tools/desfazer-agente-despesas.sql
-- ============================================================================

-- 0192 (arquivo reenviado)
drop function if exists public.agente_despesas_resolver_reenviados(uuid, uuid, text[]);
-- 0191 (Documentos do WhatsApp): as RPCs da tela e as auxiliares; os CHECKs saem com a tabela
drop function if exists public.agente_despesas_documentos_tela();
drop function if exists public.agente_despesas_anexar_documento(uuid, uuid);
drop function if exists public.agente_despesas_descartar_documento(uuid, text);
drop function if exists public._agente_despesas_anexar_nucleo(uuid, uuid, uuid, text, text, text);
drop function if exists public._agente_despesas_usuario_da_tela();
-- 0188 (fundo fixo)
drop function if exists public.agente_despesas_lancar_paga(uuid, uuid, integer, jsonb, jsonb, jsonb, jsonb);
drop table if exists public.agente_despesas_fundo_fixo;
drop function if exists public.tg_agente_despesas_fundo_fixo_valida();
-- 0185 e 0186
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
