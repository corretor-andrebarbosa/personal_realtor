-- DESFAZ a migração 20261130180000 (CRM de leads + analytics) e as rotinas agendadas.
-- Use só se decidir voltar ao sistema anterior. Os leads e as colunas novas da
-- tabela `leads` são MANTIDOS (o sistema antigo ignora colunas extras; "Arquivar"
-- continua funcionando). Somem: rastreamento de visitas novo, linha do tempo,
-- fila de avisos, painéis e funções novas.
-- Depois de rodar este arquivo, rode de novo supabase/migrations/20261115190000_floor_plan_leads.sql
-- (recria a função da planta baixa com 6 parâmetros, como antes).

begin;

-- Rotinas agendadas (se existirem)
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule(j.jobname) from cron.job j where j.jobname like 'crm-%';
  end if;
end $$;

-- Gatilhos novos
drop trigger if exists trg_crm_lead_antes_inserir on public.leads;
drop trigger if exists trg_crm_lead_depois_inserir on public.leads;
drop trigger if exists trg_crm_lead_antes_atualizar on public.leads;
drop trigger if exists trg_crm_lead_depois_atualizar on public.leads;

-- Funções públicas novas (a da planta baixa volta pelo arquivo 20261115190000)
drop function if exists public.request_floor_plan(bigint, text, text, text, boolean, text, jsonb);
drop function if exists public.registrar_sinal(jsonb);
drop function if exists public.registrar_lead(jsonb);
drop function if exists public.ads_sincronizar(text, jsonb);
drop function if exists public.ads_confirmar(text, jsonb);
drop function if exists public.crm_ads_script_info();
drop function if exists public.crm_automacoes_status();
drop function if exists public.crm_testar_telegram();
drop function if exists public.crm_painel_trafego(timestamptz, timestamptz);

-- Tabelas novas
drop table if exists public.lead_events cascade;
drop table if exists public.site_events cascade;
drop table if exists public.web_sessions cascade;
drop table if exists public.ads_conversion_exports cascade;
drop table if exists public.ads_costs cascade;
drop table if exists public.crm_config cascade;

-- Permissões como eram antes
drop policy if exists "admin gerencia leads" on public.leads;
drop policy if exists "auth full leads" on public.leads;
create policy "auth full leads" on public.leads for all to authenticated using (true) with check (true);
drop policy if exists "publico cria leads" on public.leads;
create policy "publico cria leads" on public.leads for insert to anon with check (true);
grant all on public.leads to anon, authenticated;

drop policy if exists "admin le visitas" on public.visits;
drop policy if exists "anon_insert" on public.visits;
drop policy if exists "auth_read" on public.visits;
create policy "anon_insert" on public.visits for insert to anon with check (true);
create policy "auth_read" on public.visits for select to authenticated using (true);
grant all on public.visits to anon, authenticated;

drop function if exists public.crm_nome_campanha(text);
drop table if exists public.crm_admins cascade;
drop function if exists public.crm_is_admin();

-- Aviso do Telegram como era antes (direto, sem fila)
create or replace function privado.telegram(texto text, botao_txt text default null, botao_url text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare tok text := (select valor from privado.config where chave='telegram_token');
        chat text := (select valor from privado.config where chave='telegram_chat_id');
        corpo jsonb; teclado jsonb := '[]'::jsonb;
begin
  if tok is null or chat is null then return; end if;
  corpo := jsonb_build_object('chat_id', chat, 'text', texto, 'parse_mode','HTML', 'disable_web_page_preview', true);
  if botao_url is not null then teclado := teclado || jsonb_build_array(jsonb_build_object('text',botao_txt,'url',botao_url)); end if;
  teclado := teclado || jsonb_build_array(jsonb_build_object('text','Abrir painel','url','https://andrebarbosaimoveis.com/leads'));
  corpo := corpo || jsonb_build_object('reply_markup', jsonb_build_object('inline_keyboard', jsonb_build_array(teclado)));
  perform net.http_post(url := 'https://api.telegram.org/bot'||tok||'/sendMessage', body := corpo, headers := '{"Content-Type":"application/json"}'::jsonb);
end $$;

create or replace function privado.notificar_lead_imovel() returns trigger
language plpgsql security definer set search_path = '' as $$
declare esc text; dig text; wa text; imovel text;
begin
  esc := replace(replace(replace(coalesce(new.name,'(sem nome)'),'&','&amp;'),'<','&lt;'),'>','&gt;');
  dig := regexp_replace(coalesce(new.phone,''),'\D','','g');
  if length(dig) between 10 and 11 then dig := '55' || dig; end if;
  wa := case when length(dig) >= 10 then 'https://wa.me/' || dig end;
  if new.property_id is not null then select title into imovel from public.properties where id = new.property_id; end if;
  perform privado.telegram(
    '🏠 <b>Novo lead – André Barbosa Imóveis</b>' || E'\n' ||
    '<b>' || esc || '</b>' ||
    coalesce(E'\n📱 ' || nullif(new.phone,''), '') ||
    coalesce(E'\n✉️ ' || nullif(new.email,''), '') ||
    coalesce(E'\n🏡 ' || imovel, '') ||
    coalesce(E'\n🎯 ' || nullif(new.interest,''), '') ||
    coalesce(E'\n💰 ' || nullif(new.budget,''), '') ||
    coalesce(E'\n🔗 origem: ' || nullif(new.source,''), '') ||
    coalesce(E'\n🌐 idioma: ' || nullif(new.lang,''), '') ||
    E'\n🕒 "' || to_char(coalesce(new.created_at,now()) at time zone 'America/Sao_Paulo','DD/MM/YYYY') || '" ' || to_char(coalesce(new.created_at,now()) at time zone 'America/Sao_Paulo','HH24:MI'),
    'Chamar no WhatsApp', wa);
  return new;
exception when others then
  return new;
end $$;
revoke all on function privado.notificar_lead_imovel() from public, anon, authenticated;
drop trigger if exists trg_notificar_lead_imovel on public.leads;
create trigger trg_notificar_lead_imovel after insert on public.leads
  for each row execute function privado.notificar_lead_imovel();

commit;
notify pgrst, 'reload schema';
