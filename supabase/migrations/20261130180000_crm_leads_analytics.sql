-- =============================================================================
-- CRM de leads + analytics próprio + automações (Telegram, SLA, follow-up, resumo)
-- =============================================================================
-- O que esta migração faz:
--   1. Painel só para o dono: `crm_admins` + `crm_is_admin()`; dados de leads e de
--      tráfego deixam de ser visíveis para "qualquer usuário logado".
--   2. Atribuição: cada visita vira uma sessão (`web_sessions`) com canal
--      (Google Ads, orgânico, direto, social...), campanha, cidade/UF, aparelho.
--      Páginas vistas em `visits`; cliques/formulários em `site_events`.
--   3. Leads com funil (etapa), temperatura, score, 1º contato, próxima ação,
--      comissão, origem (primeiro e último toque) e jornada no site.
--   4. Linha do tempo do lead (`lead_events`), preenchida por gatilhos.
--   5. Avisos no Telegram com fila e nova tentativa (`privado.avisos`), respeitando
--      os dias de descanso (`privado.descanso`) e o horário de silêncio.
--   6. Funções chamadas pelo site (anônimo): registrar_sinal, registrar_lead,
--      request_floor_plan (agora com rastreio). Ponte com o Google Ads Script:
--      ads_sincronizar / ads_confirmar.
--   7. Painéis: crm_painel_trafego (analytics) para o admin.
--
-- Idempotente (pode rodar mais de uma vez). Agendamentos ficam em
-- 20261130180200_rotinas_agendadas.sql; janelas de descanso em
-- 20261130180100_descanso_calendario.sql (gerado por scripts/gerar-descanso.mjs).
-- Datas nas mensagens: sempre numéricas e entre aspas ("DD/MM/AAAA").
-- =============================================================================

begin;

create schema if not exists privado;
revoke all on schema privado from public, anon, authenticated;

create table if not exists privado.config (chave text primary key, valor text not null);
revoke all on privado.config from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 1) Quem é admin do painel
-- -----------------------------------------------------------------------------
create table if not exists public.crm_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
comment on table public.crm_admins is
  'Usuários com acesso ao CRM (leads e analytics). Para dar acesso a outro login: insert into crm_admins (user_id) values (''<uuid do auth.users>'').';
alter table public.crm_admins enable row level security;
revoke all on public.crm_admins from anon;
drop policy if exists "admin ve o proprio registro" on public.crm_admins;
create policy "admin ve o proprio registro" on public.crm_admins
  for select to authenticated using (user_id = (select auth.uid()));

-- O dono é o primeiro usuário criado no Auth (hoje há só ele).
insert into public.crm_admins (user_id)
select u.id from auth.users u order by u.created_at limit 1
on conflict do nothing;

create or replace function public.crm_is_admin()
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.crm_admins a where a.user_id = (select auth.uid()));
$$;
revoke all on function public.crm_is_admin() from public, anon;
grant execute on function public.crm_is_admin() to authenticated;

-- -----------------------------------------------------------------------------
-- 2) Utilitários (texto, datas, canal)
-- -----------------------------------------------------------------------------
create or replace function privado.html(p text)
returns text language sql immutable set search_path = '' as $$
  select replace(replace(replace(coalesce(p, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;');
$$;

create or replace function privado.sem_html(p text)
returns text language sql immutable set search_path = '' as $$
  select replace(replace(replace(regexp_replace(coalesce(p, ''), '<[^>]+>', '', 'g'), '&lt;', '<'), '&gt;', '>'), '&amp;', '&');
$$;

create or replace function privado.urlencode(p text)
returns text language sql immutable set search_path = '' as $$
  select coalesce(string_agg(
           case when ch ~ '^[A-Za-z0-9_.~-]$' then ch
                else upper(regexp_replace(encode(convert_to(ch, 'UTF8'), 'hex'), '(..)', '%\1', 'g'))
           end, '' order by i), '')
    from regexp_split_to_table(coalesce(p, ''), '') with ordinality as t(ch, i);
$$;

-- Datas sempre numéricas e entre aspas, no fuso de João Pessoa.
create or replace function privado.fmt_data(p timestamptz)
returns text language sql stable set search_path = '' as $$
  select case when p is null then null
              else '"' || to_char(p at time zone 'America/Fortaleza', 'DD/MM/YYYY') || '"' end;
$$;

create or replace function privado.fmt_data_hora(p timestamptz)
returns text language sql stable set search_path = '' as $$
  select case when p is null then null
              else '"' || to_char(p at time zone 'America/Fortaleza', 'DD/MM/YYYY') || '" '
                   || to_char(p at time zone 'America/Fortaleza', 'HH24:MI') end;
$$;

create or replace function privado.fmt_minutos(p numeric)
returns text language sql immutable set search_path = '' as $$
  select case
    when p is null then '—'
    when p < 1 then 'menos de 1 min'
    when p < 60 then round(p)::int || ' min'
    when p < 1440 then (floor(p / 60))::int || 'h' || lpad((round(p)::int % 60)::text, 2, '0')
    else (floor(p / 1440))::int || 'd ' || (floor((p::int % 1440) / 60))::int || 'h'
  end;
$$;

-- 1234.5 → 1.234,50 (formato brasileiro, independente do locale do banco)
create or replace function privado.fmt_reais(p numeric)
returns text language sql immutable set search_path = '' as $$
  select case when p is null then null
              else translate(to_char(p, 'FM999,999,999,990.00'), ',.', '.,') end;
$$;

create or replace function privado.fmt_pct(p numeric)
returns text language sql immutable set search_path = '' as $$
  select case when p is null then null
              else translate(to_char(round(p, 1), 'FM999990.0'), '.', ',') || '%' end;
$$;

-- 5583996828008 → +55 (83) 99682-8008
create or replace function privado.fmt_tel(p text)
returns text language sql immutable set search_path = '' as $$
  select case
    when coalesce(p, '') = '' then null
    when p ~ '^55\d{10,11}$' then '+55 (' || substr(p, 3, 2) || ') '
         || substr(p, 5, char_length(p) - 8) || '-' || right(p, 4)
    else '+' || p
  end;
$$;

-- Host de uma URL, sem "www." (aceita android-app://...)
create or replace function public.crm_host(p_url text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select nullif(lower(regexp_replace(
           coalesce(substring(coalesce(p_url, '') from '^[A-Za-z][A-Za-z0-9+.-]*://([^/?#:@]+)'), ''),
           '^www\.', '')), '');
$$;

-- Classificação do canal de marketing de uma sessão (ou de um lead sem sessão).
-- Ordem importa: clique pago > mídia paga > e-mail > mensageiros > IA > offline >
-- indicação > portais > busca orgânica > redes sociais > outros sites > direto.
create or replace function public.crm_canal(
  p_host text, p_source text, p_medium text,
  p_gclid text default null, p_gbraid text default null, p_wbraid text default null,
  p_msclkid text default null, p_fbclid text default null
)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case
    when coalesce(p_gclid, '') <> '' or coalesce(p_gbraid, '') <> '' or coalesce(p_wbraid, '') <> '' then 'google_ads'
    when m in ('cpc','ppc','paid','paidsearch','paid_search','paid-search','sem','search_ads','pmax')
         and s ~ '(google|adwords|gads)' then 'google_ads'
    when coalesce(p_msclkid, '') <> ''
         or (m in ('cpc','ppc','paid','paidsearch','paid_search','paid-search','sem')
             and s ~ '(bing|microsoft|yahoo|duckduckgo|yandex|baidu)') then 'pago_busca'
    when m in ('cpc','ppc','paid','paid_social','paidsocial','paid-social','social_paid','social-paid',
               'socialpaid','cpm','cpv','display','banner','video','ads','ad','retargeting',
               'remarketing','sponsored','patrocinado','impulsionamento','impulsionado') then
      case when s ~ '^(facebook|fb|instagram|ig|threads|twitter|x|linkedin|youtube|yt|tiktok|pinterest|reddit|kwai|snapchat|meta)$'
                or h ~ '(^|\.)(facebook\.com|fb\.com|instagram\.com|threads\.net|t\.co|twitter\.com|x\.com|linkedin\.com|youtube\.com|tiktok\.com|pinterest\.[a-z.]+|reddit\.com|kwai\.com)$'
           then 'pago_social' else 'pago_outros' end
    when m in ('email','e-mail','e_mail','newsletter','mail')
         or s in ('email','e-mail','newsletter','mailchimp','brevo','sendinblue','rdstation')
         or h ~ '(^|\.)(mail\.google\.com|outlook\.live\.com|outlook\.office\.com|outlook\.office365\.com|mail\.yahoo\.com|webmail\.[a-z0-9.-]+|mail\.[a-z0-9.-]+)$'
      then 'email'
    when s ~ '^(whatsapp|wa|wpp|zap|zapzap|telegram|tg|messenger|sms|signal)$'
         or m in ('whatsapp','wpp','telegram','mensagem','mensageiro','messaging','sms','chat')
         or h ~ '(^|\.)(whatsapp\.com|whatsapp\.net|wa\.me|t\.me|telegram\.org|telegram\.me)$'
      then 'mensageiro'
    when s ~ '^(chatgpt|chatgpt\.com|openai|perplexity|perplexity\.ai|gemini|copilot|copilot\.microsoft\.com|claude|claude\.ai|deepseek|grok|meta\.ai|you\.com|phind)$'
         or h ~ '(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|gemini\.google\.com|bard\.google\.com|copilot\.microsoft\.com|claude\.ai|you\.com|phind\.com|poe\.com|meta\.ai|grok\.com|deepseek\.com|mistral\.ai|qwen\.ai)$'
      then 'ia'
    when m in ('qr','qrcode','qr_code','qr-code','offline','print','impresso','placa','panfleto','flyer','outdoor','evento','cartao')
      then 'offline'
    when m in ('indicacao','indicação','parceiro','parceria','parceiros') then 'indicacao'
    when s ~ '^(zap|zapimoveis|vivareal|olx|imovelweb|quintoandar|chavesnamao|wimoveis|trovit|mercadolivre|idealista|imovirtual)$'
         or h ~ '(^|\.)(zapimoveis\.com\.br|vivareal\.com\.br|olx\.com\.br|imovelweb\.com\.br|quintoandar\.com\.br|chavesnamao\.com\.br|wimoveis\.com\.br|trovit\.com\.br|mercadolivre\.com\.br|loft\.com\.br|imovirtual\.com|idealista\.com|idealista\.pt)$'
      then 'portal'
    when m = 'organic'
         or h ~ '(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|yahoo\.com|search\.yahoo\.com|yandex\.[a-z.]+|ecosia\.org|baidu\.com|search\.brave\.com|startpage\.com|qwant\.com|naver\.com|ask\.com|aol\.com|seznam\.cz|sogou\.com|petalsearch\.com|mojeek\.com)$'
         or s ~ '^(google|bing|duckduckgo|yahoo|yandex|ecosia|baidu|brave|startpage|qwant|naver)$'
      then 'organico'
    when m in ('social','social-media','social_media','socialmedia','sm','organic_social','social_organic','post','stories','bio','reels')
         or s ~ '^(facebook|fb|instagram|ig|threads|twitter|x|linkedin|youtube|yt|tiktok|pinterest|reddit|kwai|snapchat|meta|facebook\.com|instagram\.com|youtube\.com|linkedin\.com|tiktok\.com)$'
         or h ~ '(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com|instagram\.com|threads\.net|threads\.com|t\.co|twitter\.com|x\.com|linkedin\.com|lnkd\.in|youtube\.com|youtu\.be|tiktok\.com|pinterest\.[a-z.]+|pin\.it|reddit\.com|kwai\.com|snapchat\.com|tumblr\.com|quora\.com)$'
         or coalesce(p_fbclid, '') <> ''
      then 'social'
    when h <> '' or m = 'referral' or s <> '' then 'referencia'
    else 'direto'
  end
  from (select lower(coalesce(p_host, '')) as h,
               lower(btrim(coalesce(p_source, ''))) as s,
               lower(btrim(coalesce(p_medium, ''))) as m) x;
$$;
grant execute on function public.crm_host(text) to anon, authenticated;
grant execute on function public.crm_canal(text, text, text, text, text, text, text, text) to anon, authenticated;

create or replace function privado.rotulo_canal(p text)
returns text language sql immutable set search_path = '' as $$
  select case coalesce(p, '')
    when 'google_ads' then 'Google Ads (pago)'
    when 'pago_busca' then 'Busca paga (Bing/outros)'
    when 'pago_social' then 'Redes sociais (pago)'
    when 'pago_outros' then 'Mídia paga (outros)'
    when 'organico' then 'Busca orgânica'
    when 'ia' then 'Assistente de IA'
    when 'social' then 'Redes sociais'
    when 'mensageiro' then 'WhatsApp/Telegram'
    when 'email' then 'E-mail'
    when 'offline' then 'Placa/QR/offline'
    when 'indicacao' then 'Indicação'
    when 'portal' then 'Portal imobiliário'
    when 'referencia' then 'Outro site'
    when 'direto' then 'Direto'
    when '' then 'Não identificada'
    else p
  end;
$$;

create or replace function privado.rotulo_fonte(p text)
returns text language sql immutable set search_path = '' as $$
  select case coalesce(p, '')
    when 'planta_baixa' then 'formulário da planta baixa'
    when 'formulario_lp' then 'formulário da landing page'
    when 'manual' then 'cadastro manual'
    when '' then null
    else replace(p, '_', ' ')
  end;
$$;

create or replace function privado.uuid_ou_nulo(p text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  if p is null or p !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  return p::uuid;
end;
$$;

-- Texto curto e limpo vindo do navegador
create or replace function privado.txt(p text, p_max int)
returns text language sql immutable set search_path = '' as $$
  select nullif(left(btrim(regexp_replace(coalesce(p, ''), '[[:cntrl:]<>]', '', 'g')), p_max), '');
$$;

-- -----------------------------------------------------------------------------
-- 3) Descanso (calendário escritural) e horário de silêncio
-- -----------------------------------------------------------------------------
create table if not exists privado.descanso (
  inicio timestamptz primary key,
  fim    timestamptz not null check (fim > inicio),
  nome   text not null
);
revoke all on privado.descanso from public, anon, authenticated;

create or replace function privado.em_descanso(p_ts timestamptz default now())
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from privado.descanso d where d.inicio <= p_ts and d.fim > p_ts);
$$;

-- Minutos entre dois instantes, descontando os períodos de descanso.
create or replace function privado.minutos_uteis(p_de timestamptz, p_ate timestamptz)
returns numeric language sql stable set search_path = '' as $$
  select greatest(0,
    extract(epoch from (p_ate - p_de))
    - coalesce((select sum(extract(epoch from (least(d.fim, p_ate) - greatest(d.inicio, p_de))))
                  from privado.descanso d
                 where d.inicio < p_ate and d.fim > p_de), 0)
  ) / 60.0;
$$;

-- -----------------------------------------------------------------------------
-- 4) Configuração das automações (editável no painel)
-- -----------------------------------------------------------------------------
create table if not exists public.crm_config (
  id                      int primary key default 1 check (id = 1),
  updated_at              timestamptz not null default now(),
  pausar_no_descanso      boolean not null default true,
  avisar_cliques_whatsapp boolean not null default true,
  resumo_diario           boolean not null default true,
  sla_minutos             int[] not null default '{15,60,240,1440}',
  silencio_inicio         time not null default '21:00',
  silencio_fim            time not null default '07:00',
  fuso                    text not null default 'America/Fortaleza',
  valor_lead_qualificado  numeric(12,2) not null default 100
);
comment on table public.crm_config is 'Ajustes das automações do CRM (linha única).';
insert into public.crm_config (id) values (1) on conflict do nothing;
alter table public.crm_config enable row level security;
revoke all on public.crm_config from anon;
drop policy if exists "admin le config" on public.crm_config;
create policy "admin le config" on public.crm_config
  for select to authenticated using ((select public.crm_is_admin()));
drop policy if exists "admin altera config" on public.crm_config;
create policy "admin altera config" on public.crm_config
  for update to authenticated using ((select public.crm_is_admin())) with check ((select public.crm_is_admin()));

create or replace function privado.horario_silencioso(p_ts timestamptz default now())
returns boolean language sql stable set search_path = '' as $$
  select coalesce((
    select case
      when c.silencio_inicio = c.silencio_fim then false
      when c.silencio_inicio > c.silencio_fim
        then (p_ts at time zone c.fuso)::time >= c.silencio_inicio or (p_ts at time zone c.fuso)::time < c.silencio_fim
      else (p_ts at time zone c.fuso)::time >= c.silencio_inicio and (p_ts at time zone c.fuso)::time < c.silencio_fim
    end
    from public.crm_config c where c.id = 1), false);
$$;

-- -----------------------------------------------------------------------------
-- 5) Leads: colunas novas
-- -----------------------------------------------------------------------------
alter table public.leads
  add column if not exists updated_at          timestamptz,
  add column if not exists stage               text,
  add column if not exists archived            boolean,
  add column if not exists score               int,
  add column if not exists purchase_timeline   text,
  add column if not exists first_contact_at    timestamptz,
  add column if not exists last_contact_at     timestamptz,
  add column if not exists next_action_at      timestamptz,
  add column if not exists next_action         text,
  add column if not exists lost_reason         text,
  add column if not exists commission_value    numeric(14,2),
  add column if not exists closed_at           timestamptz,
  add column if not exists is_returning        boolean not null default false,
  add column if not exists sla_alerts          int not null default 0,
  add column if not exists followup_alerted_at timestamptz,
  add column if not exists first_response_minutes numeric(10,1),
  -- atribuição (último toque não direto) e primeiro toque
  add column if not exists channel             text,
  add column if not exists utm_source          text,
  add column if not exists utm_medium          text,
  add column if not exists utm_campaign        text,
  add column if not exists utm_term            text,
  add column if not exists utm_content         text,
  add column if not exists gclid               text,
  add column if not exists gbraid              text,
  add column if not exists wbraid              text,
  add column if not exists fbclid              text,
  add column if not exists msclkid             text,
  add column if not exists landing_page        text,
  add column if not exists referrer            text,
  add column if not exists first_channel       text,
  add column if not exists first_source        text,
  add column if not exists first_campaign      text,
  add column if not exists first_seen_at       timestamptz,
  add column if not exists sessions_count      int not null default 0,
  add column if not exists country             text,
  add column if not exists region              text,
  add column if not exists region_code         text,
  add column if not exists city                text,
  add column if not exists device              text,
  add column if not exists visitor_id          uuid,
  add column if not exists session_id          uuid,
  add column if not exists ref_code            text,
  add column if not exists tracking            jsonb;

update public.leads set stage = 'novo' where stage is null;
update public.leads set archived = false where archived is null;
update public.leads set updated_at = coalesce(created_at, now()) where updated_at is null;
alter table public.leads alter column stage set default 'novo';
alter table public.leads alter column stage set not null;
alter table public.leads alter column archived set default false;
alter table public.leads alter column archived set not null;
alter table public.leads alter column updated_at set default now();
alter table public.leads alter column created_at set default now();

alter table public.leads drop constraint if exists leads_stage_check;
alter table public.leads add constraint leads_stage_check
  check (stage in ('novo','contato','qualificado','visita','proposta','ganho','perdido'));

comment on column public.leads.status is 'Temperatura: Quente, Morno, Frio (Agendado = legado).';
comment on column public.leads.stage is 'Etapa do funil: novo → contato → qualificado → visita → proposta → ganho | perdido.';
comment on column public.leads.channel is 'Canal do último toque não direto (crm_canal). Ex.: google_ads, organico, direto.';
comment on column public.leads.first_channel is 'Canal da primeira visita do visitante ao site.';
comment on column public.leads.ref_code is 'Código curto do visitante (vai no fim da mensagem do WhatsApp) — liga a conversa ao histórico no site.';
comment on column public.leads.tracking is 'Dados de rastreio recebidos no cadastro (já saneados).';
comment on column public.leads.first_response_minutes is 'Minutos até o 1º contato, descontando os dias de descanso.';
comment on column public.leads.commission_value is 'Valor do negócio para o corretor (comissão), usado em ROI/ROAS.';

create index if not exists leads_created_at_idx on public.leads (created_at desc);
create index if not exists leads_phone_idx on public.leads (phone);
create index if not exists leads_visitor_idx on public.leads (visitor_id) where visitor_id is not null;
create index if not exists leads_pendentes_idx on public.leads (created_at) where first_contact_at is null and not archived;
create index if not exists leads_followup_idx on public.leads (next_action_at) where next_action_at is not null and not archived;

-- -----------------------------------------------------------------------------
-- 6) Tráfego: sessões, páginas vistas e eventos
-- -----------------------------------------------------------------------------
create table if not exists public.web_sessions (
  id            uuid primary key,
  visitor_id    uuid not null,
  ref_code      text,
  started_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  pageviews     int not null default 0,
  events        int not null default 0,
  landing_page  text,
  referrer      text,
  referrer_host text,
  channel       text not null default 'direto',
  source        text,
  medium        text,
  campaign      text,
  term          text,
  content       text,
  gclid         text,
  gbraid        text,
  wbraid        text,
  fbclid        text,
  msclkid       text,
  country       text,
  region        text,
  region_code   text,
  city          text,
  timezone      text,
  isp           text,
  device        text,
  browser       text,
  os            text,
  lang          text,
  screen        text,
  is_internal   boolean not null default false,
  lead_id       bigint references public.leads (id) on delete set null
);
comment on table public.web_sessions is
  'Uma linha por visita ao site (30 min sem atividade = nova visita). Sem IP: a localização vem do Cloudflare no momento do acesso.';
create index if not exists web_sessions_started_idx on public.web_sessions (started_at desc);
create index if not exists web_sessions_visitor_idx on public.web_sessions (visitor_id, started_at desc);
create index if not exists web_sessions_ref_idx on public.web_sessions (ref_code, started_at desc) where ref_code is not null;
create index if not exists web_sessions_last_seen_idx on public.web_sessions (last_seen_at desc);

alter table public.visits
  add column if not exists session_id  uuid,
  add column if not exists visitor_id  uuid,
  add column if not exists title       text,
  add column if not exists property_id bigint references public.properties (id) on delete set null,
  add column if not exists is_internal boolean not null default false;
create index if not exists visits_created_idx on public.visits (created_at desc);
create index if not exists visits_session_idx on public.visits (session_id);
create index if not exists visits_visitor_idx on public.visits (visitor_id, created_at);

create table if not exists public.site_events (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  session_id  uuid,
  visitor_id  uuid,
  ref_code    text,
  type        text not null check (type in ('whatsapp_click','phone_click','telegram_click','email_click','form_submit','floor_plan','share')),
  page        text,
  label       text,
  property_id bigint references public.properties (id) on delete set null,
  channel     text,
  is_internal boolean not null default false
);
create index if not exists site_events_created_idx on public.site_events (created_at desc);
create index if not exists site_events_session_idx on public.site_events (session_id);

-- -----------------------------------------------------------------------------
-- 7) Linha do tempo do lead, custos do Google Ads e conversões offline
-- -----------------------------------------------------------------------------
create table if not exists public.lead_events (
  id         bigint generated always as identity primary key,
  lead_id    bigint not null references public.leads (id) on delete cascade,
  created_at timestamptz not null default now(),
  type       text not null check (type in (
               'criado','contato_whatsapp','contato_ligacao','contato_email','contato_outro',
               'nota','etapa','temperatura','agenda','arquivado','reativado',
               'aviso_sla','aviso_followup','editado')),
  note       text check (note is null or char_length(note) <= 4000),
  data       jsonb not null default '{}'::jsonb,
  actor      text not null default 'sistema' check (actor in ('sistema','admin'))
);
create index if not exists lead_events_lead_idx on public.lead_events (lead_id, created_at desc);

create table if not exists public.ads_costs (
  day           date not null,
  campaign_id   text not null,
  campaign_name text,
  impressions   bigint not null default 0,
  clicks        bigint not null default 0,
  cost          numeric(12,2) not null default 0,
  conversions   numeric(12,2) not null default 0,
  updated_at    timestamptz not null default now(),
  primary key (day, campaign_id)
);
comment on table public.ads_costs is 'Custo diário por campanha, enviado pelo Google Ads Script (ads_sincronizar).';

create table if not exists public.ads_conversion_exports (
  lead_id         bigint not null references public.leads (id) on delete cascade,
  conversion_name text not null,
  conversion_at   timestamptz not null default now(),
  value           numeric(14,2),
  exported_at     timestamptz,
  primary key (lead_id, conversion_name)
);
comment on table public.ads_conversion_exports is
  'Conversões offline (lead qualificado / venda) a enviar ao Google Ads pelo script. exported_at preenchido após o envio.';

-- utm_campaign pode vir como ID da campanha ({campaignid} no sufixo do Google Ads):
-- troca pelo nome que o script do Google Ads mandou em ads_costs.
create or replace function public.crm_nome_campanha(p text)
returns text language sql stable security definer set search_path = '' as $$
  select case when p is null then null
              else coalesce((select c.campaign_name from public.ads_costs c
                              where c.campaign_id = p and c.campaign_name is not null
                              order by c.day desc limit 1), p) end;
$$;
revoke all on function public.crm_nome_campanha(text) from public, anon;
grant execute on function public.crm_nome_campanha(text) to authenticated;

-- -----------------------------------------------------------------------------
-- 8) Segurança (RLS): só o admin lê/escreve; o site anônimo usa só as funções
-- -----------------------------------------------------------------------------
alter table public.web_sessions enable row level security;
alter table public.site_events enable row level security;
alter table public.lead_events enable row level security;
alter table public.ads_costs enable row level security;
alter table public.ads_conversion_exports enable row level security;

revoke all on public.web_sessions, public.site_events, public.lead_events,
              public.ads_costs, public.ads_conversion_exports from anon;

drop policy if exists "admin le sessoes" on public.web_sessions;
create policy "admin le sessoes" on public.web_sessions
  for select to authenticated using ((select public.crm_is_admin()));
drop policy if exists "admin le eventos do site" on public.site_events;
create policy "admin le eventos do site" on public.site_events
  for select to authenticated using ((select public.crm_is_admin()));
drop policy if exists "admin gerencia linha do tempo" on public.lead_events;
create policy "admin gerencia linha do tempo" on public.lead_events
  for all to authenticated using ((select public.crm_is_admin())) with check ((select public.crm_is_admin()));
drop policy if exists "admin le custos" on public.ads_costs;
create policy "admin le custos" on public.ads_costs
  for select to authenticated using ((select public.crm_is_admin()));
drop policy if exists "admin le conversoes offline" on public.ads_conversion_exports;
create policy "admin le conversoes offline" on public.ads_conversion_exports
  for select to authenticated using ((select public.crm_is_admin()));

-- leads: antes "qualquer usuário logado"; agora só o admin.
drop policy if exists "auth full leads" on public.leads;
drop policy if exists "admin gerencia leads" on public.leads;
create policy "admin gerencia leads" on public.leads
  for all to authenticated using ((select public.crm_is_admin())) with check ((select public.crm_is_admin()));
-- O formulário antigo (functions/api/lead.js anterior) grava direto como anônimo.
-- Fica restrito às colunas que ele usa até o código novo entrar no ar; a
-- migração 20261130180300 remove de vez esse acesso.
revoke insert, update, delete, truncate, references, trigger on public.leads from anon;
revoke select on public.leads from anon;
grant insert (name, phone, interest, status) on public.leads to anon;

-- visits: antes qualquer anônimo inseria qualquer coisa; agora só via registrar_sinal.
drop policy if exists "anon_insert" on public.visits;
drop policy if exists "auth_read" on public.visits;
drop policy if exists "admin le visitas" on public.visits;
create policy "admin le visitas" on public.visits
  for select to authenticated using ((select public.crm_is_admin()));
revoke all on public.visits from anon;

-- -----------------------------------------------------------------------------
-- 9) Fila de avisos no Telegram (com nova tentativa)
-- -----------------------------------------------------------------------------
create table if not exists privado.avisos (
  id                bigint generated always as identity primary key,
  criado_em         timestamptz not null default now(),
  tipo              text not null,
  texto             text not null,
  botoes            jsonb not null default '[]'::jsonb,
  ref_lead          bigint,
  enviar_apos       timestamptz not null default now(),
  respeita_descanso boolean not null default true,
  sem_formatacao    boolean not null default false,
  tentativas        int not null default 0,
  tentativa_em      timestamptz,
  request_id        bigint,
  enviado_em        timestamptz,
  falhou_em         timestamptz,
  ultimo_erro       text
);
create index if not exists avisos_pendentes_idx on privado.avisos (enviar_apos)
  where enviado_em is null and falhou_em is null;
revoke all on privado.avisos from public, anon, authenticated;

-- Tenta enviar um aviso agora (se não estiver em descanso/silêncio).
create or replace function privado.enviar_aviso(p_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  a        privado.avisos%rowtype;
  v_tok    text;
  v_chat   text;
  v_tecl   jsonb;
  v_corpo  jsonb;
  v_req    bigint;
  v_pausar boolean;
begin
  select * into a from privado.avisos
   where id = p_id and enviado_em is null and falhou_em is null and request_id is null
     and enviar_apos <= now()
   for update skip locked;
  if not found then return false; end if;

  select coalesce(c.pausar_no_descanso, true) into v_pausar from public.crm_config c where c.id = 1;
  if a.respeita_descanso and coalesce(v_pausar, true) and privado.em_descanso(now()) then
    return false;
  end if;
  -- Silêncio noturno vale para tudo, menos lead novo chegando em tempo real.
  if privado.horario_silencioso(now())
     and not (a.tipo = 'lead_novo' and a.criado_em > now() - interval '10 minutes') then
    return false;
  end if;

  select valor into v_tok from privado.config where chave = 'telegram_token';
  select valor into v_chat from privado.config where chave = 'telegram_chat_id';
  if v_tok is null or v_chat is null then return false; end if;

  select coalesce(jsonb_agg(jsonb_build_array(b)), '[]'::jsonb) into v_tecl
    from jsonb_array_elements(case when jsonb_typeof(a.botoes) = 'array' then a.botoes else '[]'::jsonb end) b;
  v_tecl := v_tecl || jsonb_build_array(jsonb_build_array(jsonb_build_object(
              'text', '📋 Abrir painel',
              'url', 'https://andrebarbosaimoveis.com/leads'
                     || case when a.ref_lead is not null then '?lead=' || a.ref_lead else '' end)));

  v_corpo := jsonb_build_object(
    'chat_id', v_chat,
    'text', case when a.sem_formatacao then privado.sem_html(a.texto) else a.texto end,
    'disable_web_page_preview', true,
    'reply_markup', jsonb_build_object('inline_keyboard', v_tecl));
  if not a.sem_formatacao then
    v_corpo := v_corpo || jsonb_build_object('parse_mode', 'HTML');
  end if;

  v_req := net.http_post(
    url := 'https://api.telegram.org/bot' || v_tok || '/sendMessage',
    body := v_corpo,
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 15000);

  update privado.avisos
     set request_id = v_req, tentativas = tentativas + 1, tentativa_em = now()
   where id = a.id;
  return true;
end;
$$;

-- Enfileira e tenta enviar na hora.
create or replace function privado.avisar(
  p_tipo text, p_texto text, p_botoes jsonb default '[]'::jsonb,
  p_ref_lead bigint default null, p_respeita_descanso boolean default true
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_id bigint;
begin
  insert into privado.avisos (tipo, texto, botoes, ref_lead, respeita_descanso)
  values (p_tipo, left(p_texto, 4000), coalesce(p_botoes, '[]'::jsonb), p_ref_lead, p_respeita_descanso)
  returning id into v_id;
  begin
    perform privado.enviar_aviso(v_id);
  exception when others then
    raise warning '[avisos] envio imediato falhou: %', sqlerrm;
  end;
  return v_id;
end;
$$;

-- Confere as respostas do Telegram, reprograma falhas e envia o que está na vez.
create or replace function privado.despachar_avisos()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_n int := 0;
begin
  for r in
    select a.id, a.tentativas, a.tentativa_em, h.status_code, h.timed_out, h.error_msg, h.content,
           (h.id is not null) as respondeu
      from privado.avisos a
      left join net._http_response h on h.id = a.request_id
     where a.request_id is not null and a.enviado_em is null and a.falhou_em is null
  loop
    if r.respondeu and r.status_code = 200 then
      update privado.avisos set enviado_em = now(), request_id = null, ultimo_erro = null where id = r.id;
    elsif r.respondeu or r.tentativa_em < now() - interval '15 minutes' then
      update privado.avisos
         set request_id     = null,
             ultimo_erro    = left(coalesce(r.error_msg,
                                            case when r.timed_out then 'tempo esgotado' end,
                                            case when r.status_code is not null then 'HTTP ' || r.status_code || ': ' || coalesce(r.content, '') end,
                                            'sem resposta'), 500),
             sem_formatacao = sem_formatacao or coalesce(r.status_code = 400, false),
             enviar_apos    = now() + make_interval(mins => least(60, power(2, least(r.tentativas, 6))::int)),
             falhou_em      = case when r.tentativas >= 8 then now() end
       where id = r.id;
    end if;
  end loop;

  for r in
    select a.id from privado.avisos a
     where a.enviado_em is null and a.falhou_em is null and a.request_id is null and a.enviar_apos <= now()
     order by a.id
     limit 25
  loop
    if privado.enviar_aviso(r.id) then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end;
$$;

-- Compatibilidade: privado.telegram() passa a usar a fila.
create or replace function privado.telegram(texto text, botao_txt text default null, botao_url text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.avisar('sistema', texto,
    case when botao_url is not null
         then jsonb_build_array(jsonb_build_object('text', coalesce(botao_txt, 'Abrir'), 'url', botao_url))
         else '[]'::jsonb end);
end;
$$;

-- -----------------------------------------------------------------------------
-- 10) Gatilhos dos leads
-- -----------------------------------------------------------------------------
create or replace function privado.lead_score(
  p_source text, p_prazo text, p_email text, p_sessoes int, p_pageviews int,
  p_imoveis int, p_recorrente boolean
)
returns int language sql immutable set search_path = '' as $$
  select greatest(0, least(100,
      20
    + case coalesce(p_source, '') when 'planta_baixa' then 15 when 'formulario_lp' then 15 when 'formulario' then 15 else 5 end
    + case coalesce(p_prazo, '')
        when 'Imediatamente' then 30 when 'Em até 3 meses' then 20 when 'De 3 a 6 meses' then 10
        when 'Mais de 6 meses' then 3 when 'Só estou pesquisando' then -10 else 0 end
    + case when coalesce(p_email, '') <> '' then 5 else 0 end
    + case when coalesce(p_sessoes, 0) >= 4 then 15 when coalesce(p_sessoes, 0) >= 2 then 10 else 0 end
    + case when coalesce(p_pageviews, 0) >= 8 then 10 when coalesce(p_pageviews, 0) >= 4 then 5 else 0 end
    + case when coalesce(p_imoveis, 0) >= 2 then 5 else 0 end
    + case when coalesce(p_recorrente, false) then 10 else 0 end
  ));
$$;

create or replace function privado.lead_antes_inserir()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  t        jsonb := case when jsonb_typeof(new.tracking) = 'object' then new.tracking else '{}'::jsonb end;
  q        jsonb;
  g        jsonb;
  v_first  public.web_sessions%rowtype;
  v_last   public.web_sessions%rowtype;
  v_recent public.web_sessions%rowtype;
  v_sessoes int := 0;
  v_pvs    int := 0;
  v_props  int := 0;
  v_dig    text;
  v_gclid  text;
  v_gbraid text;
  v_wbraid text;
begin
  q := case when jsonb_typeof(t->'q') = 'object' then t->'q' else '{}'::jsonb end;
  g := case when jsonb_typeof(t->'geo') = 'object' then t->'geo' else '{}'::jsonb end;

  -- normalização dos dados de contato
  new.name := privado.txt(new.name, 80);
  v_dig := regexp_replace(coalesce(new.phone, ''), '\D', '', 'g');
  if char_length(v_dig) in (10, 11) then v_dig := '55' || v_dig; end if;
  new.phone := nullif(v_dig, '');
  new.email := nullif(lower(btrim(coalesce(new.email, ''))), '');
  new.stage := coalesce(new.stage, 'novo');
  new.archived := coalesce(new.archived, false);
  new.created_at := coalesce(new.created_at, now());
  new.updated_at := now();
  new.purchase_timeline := privado.txt(new.purchase_timeline, 40);
  if new.first_contact_at is not null then
    new.first_response_minutes := round(privado.minutos_uteis(new.created_at, new.first_contact_at), 1);
    new.last_contact_at := coalesce(new.last_contact_at, new.first_contact_at);
  end if;

  -- identificadores de rastreio (vindos do navegador, já validados aqui)
  new.visitor_id := coalesce(new.visitor_id, privado.uuid_ou_nulo(t->>'v'));
  new.session_id := coalesce(new.session_id, privado.uuid_ou_nulo(t->>'s'));
  new.ref_code := nullif(upper(regexp_replace(coalesce(new.ref_code, t->>'c', ''), '[^A-Za-z0-9]', '', 'g')), '');
  if char_length(coalesce(new.ref_code, '')) not between 4 and 8 then new.ref_code := null; end if;

  -- Daqui em diante é enriquecimento (origem, score). Qualquer falha vira só um
  -- aviso no log: o lead NUNCA deixa de ser gravado por causa disso.
  begin
  if new.visitor_id is null and new.session_id is not null then
    select s.visitor_id into new.visitor_id from public.web_sessions s where s.id = new.session_id;
  end if;
  if new.visitor_id is null and new.ref_code is not null then
    select s.visitor_id into new.visitor_id
      from public.web_sessions s
     where s.ref_code = new.ref_code and s.started_at > now() - interval '180 days'
     order by s.started_at desc limit 1;
  end if;

  if new.visitor_id is not null then
    select count(*), coalesce(sum(s.pageviews), 0) into v_sessoes, v_pvs
      from public.web_sessions s where s.visitor_id = new.visitor_id;
    select * into v_first from public.web_sessions s
     where s.visitor_id = new.visitor_id order by s.started_at asc limit 1;
    select * into v_last from public.web_sessions s
     where s.visitor_id = new.visitor_id and s.channel <> 'direto'
       and s.started_at > new.created_at - interval '90 days'
     order by s.started_at desc limit 1;
    select * into v_recent from public.web_sessions s
     where s.visitor_id = new.visitor_id order by s.last_seen_at desc limit 1;
    select count(distinct v.property_id) into v_props
      from public.visits v where v.visitor_id = new.visitor_id and v.property_id is not null;
  end if;

  if v_last.id is null then v_last := v_recent; end if;

  if v_first.id is not null then
    new.first_channel  := coalesce(new.first_channel, v_first.channel);
    new.first_source   := coalesce(new.first_source, v_first.source, v_first.referrer_host);
    new.first_campaign := coalesce(new.first_campaign, v_first.campaign);
    new.first_seen_at  := coalesce(new.first_seen_at, v_first.started_at);
  end if;

  if v_last.id is not null then
    -- Histórico no site manda: é o mesmo dado, medido no servidor.
    new.channel      := coalesce(new.channel, v_last.channel);
    new.utm_source   := coalesce(new.utm_source, v_last.source, v_last.referrer_host);
    new.utm_medium   := coalesce(new.utm_medium, v_last.medium);
    new.utm_campaign := coalesce(new.utm_campaign, v_last.campaign);
    new.utm_term     := coalesce(new.utm_term, v_last.term);
    new.utm_content  := coalesce(new.utm_content, v_last.content);
    new.landing_page := coalesce(new.landing_page, v_last.landing_page);
    new.referrer     := coalesce(new.referrer, v_last.referrer);
    new.fbclid       := coalesce(new.fbclid, v_last.fbclid);
    new.msclkid      := coalesce(new.msclkid, v_last.msclkid);
    new.session_id   := coalesce(new.session_id, v_recent.id);
    -- Para o Google Ads vale qualquer clique em anúncio dos últimos 90 dias.
    select s.gclid, s.gbraid, s.wbraid into v_gclid, v_gbraid, v_wbraid
      from public.web_sessions s
     where s.visitor_id = new.visitor_id
       and (s.gclid is not null or s.gbraid is not null or s.wbraid is not null)
       and s.started_at > new.created_at - interval '90 days'
     order by s.started_at desc limit 1;
    new.gclid  := coalesce(new.gclid, v_gclid);
    new.gbraid := coalesce(new.gbraid, v_gbraid);
    new.wbraid := coalesce(new.wbraid, v_wbraid);
  else
    -- Sem histórico (bloqueador de rastreio, aba anônima...): usa o que o navegador mandou.
    new.utm_source   := coalesce(new.utm_source, privado.txt(q->>'utm_source', 100));
    new.utm_medium   := coalesce(new.utm_medium, privado.txt(q->>'utm_medium', 100));
    new.utm_campaign := coalesce(new.utm_campaign, privado.txt(q->>'utm_campaign', 150));
    new.utm_term     := coalesce(new.utm_term, privado.txt(q->>'utm_term', 150));
    new.utm_content  := coalesce(new.utm_content, privado.txt(q->>'utm_content', 150));
    new.gclid        := coalesce(new.gclid, nullif(regexp_replace(left(coalesce(q->>'gclid', ''), 200), '[^\w-]', '', 'g'), ''));
    new.gbraid       := coalesce(new.gbraid, nullif(regexp_replace(left(coalesce(q->>'gbraid', ''), 200), '[^\w-]', '', 'g'), ''));
    new.wbraid       := coalesce(new.wbraid, nullif(regexp_replace(left(coalesce(q->>'wbraid', ''), 200), '[^\w-]', '', 'g'), ''));
    new.fbclid       := coalesce(new.fbclid, nullif(regexp_replace(left(coalesce(q->>'fbclid', ''), 300), '[^\w-]', '', 'g'), ''));
    new.msclkid      := coalesce(new.msclkid, nullif(regexp_replace(left(coalesce(q->>'msclkid', ''), 200), '[^\w-]', '', 'g'), ''));
    new.landing_page := coalesce(new.landing_page, privado.txt(t->>'landing', 300));
    new.referrer     := coalesce(new.referrer, privado.txt(t->>'ref', 500));
    if new.channel is null
       and coalesce(new.gclid, new.gbraid, new.wbraid, new.msclkid, new.fbclid, new.utm_source, new.utm_medium, new.referrer) is not null then
      new.channel := public.crm_canal(public.crm_host(new.referrer), new.utm_source, new.utm_medium,
                                      new.gclid, new.gbraid, new.wbraid, new.msclkid, new.fbclid);
    end if;
  end if;

  if v_recent.id is not null then
    new.country     := coalesce(new.country, v_recent.country);
    new.region      := coalesce(new.region, v_recent.region);
    new.region_code := coalesce(new.region_code, v_recent.region_code);
    new.city        := coalesce(new.city, v_recent.city);
    new.device      := coalesce(new.device, v_recent.device);
  end if;
  new.country     := coalesce(new.country, privado.txt(g->>'country', 2));
  new.region      := coalesce(new.region, privado.txt(g->>'region', 80));
  new.region_code := coalesce(new.region_code, privado.txt(g->>'region_code', 10));
  new.city        := coalesce(new.city, privado.txt(g->>'city', 80));
  new.device      := coalesce(new.device, privado.txt(g->>'device', 20));

  new.sessions_count := greatest(coalesce(new.sessions_count, 0), v_sessoes);
  new.is_returning := new.phone is not null
                      and exists (select 1 from public.leads l where l.phone = new.phone);
  new.score := coalesce(new.score, privado.lead_score(new.source, new.purchase_timeline, new.email,
                                                     v_sessoes, v_pvs, v_props, new.is_returning));
  exception when others then
    raise warning '[lead] enriquecimento falhou (lead gravado mesmo assim): %', sqlerrm;
  end;
  new.status := coalesce(nullif(btrim(coalesce(new.status, '')), ''),
                         case when coalesce(new.score, 0) >= 60 then 'Quente' when coalesce(new.score, 0) >= 35 then 'Morno' else 'Frio' end);

  -- guarda só o essencial do rastreio
  new.tracking := nullif(jsonb_strip_nulls(jsonb_build_object(
                    'v', new.visitor_id, 's', new.session_id, 'c', new.ref_code,
                    'q', nullif(jsonb_strip_nulls(jsonb_build_object(
                           'utm_source', privado.txt(q->>'utm_source', 100),
                           'utm_medium', privado.txt(q->>'utm_medium', 100),
                           'utm_campaign', privado.txt(q->>'utm_campaign', 150))), '{}'::jsonb),
                    'landing', privado.txt(t->>'landing', 300))), '{}'::jsonb);
  return new;
end;
$$;

create or replace function privado.avisar_lead_novo(l public.leads)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_imovel text;
  v_origem text;
  v_local  text;
  v_txt    text;
  v_wa     text;
begin
  if l.property_id is not null then
    select p.title into v_imovel from public.properties p where p.id = l.property_id;
  end if;

  v_origem := privado.rotulo_canal(l.channel)
           || coalesce(' · campanha ' || public.crm_nome_campanha(nullif(l.utm_campaign, '')), '')
           || case when l.channel in ('organico','referencia','social','ia','portal')
                   then coalesce(' (' || public.crm_host(l.referrer) || ')', '') else '' end;
  v_local := concat_ws(' · ',
               nullif(concat_ws('/', l.city, l.region_code), ''),
               case when l.country is not null and l.country <> 'BR' then l.country end);

  v_txt := '🏠 <b>Novo lead – André Barbosa Imóveis</b>' || E'\n'
        || '<b>' || privado.html(coalesce(l.name, '(sem nome)')) || '</b>'
        || coalesce(E'\n📱 ' || privado.fmt_tel(l.phone), '')
        || coalesce(E'\n✉️ ' || privado.html(l.email), '')
        || coalesce(E'\n🏡 ' || privado.html(v_imovel), '')
        || coalesce(E'\n🎯 ' || privado.html(nullif(l.interest, '')), '')
        || coalesce(E'\n⏳ Prazo: ' || privado.html(l.purchase_timeline), '')
        || coalesce(E'\n💰 ' || privado.html(nullif(l.budget, '')), '')
        || E'\n📣 Origem: ' || privado.html(v_origem)
        || coalesce(E'\n📍 ' || privado.html(nullif(v_local, '')), '')
        || case when coalesce(l.sessions_count, 0) > 1
                then E'\n🔁 ' || l.sessions_count || ' visitas ao site'
                     || coalesce(' · 1ª em ' || privado.fmt_data(l.first_seen_at), '')
                     || coalesce(' (' || privado.rotulo_canal(l.first_channel) || ')', '')
                else '' end
        || case when l.is_returning then E'\n♻️ Já tinha feito contato antes' else '' end
        || E'\n⭐ Score ' || coalesce(l.score, 0) || '/100 · ' || coalesce(l.status, '—')
        || coalesce(E'\n🔗 Via ' || privado.rotulo_fonte(l.source), '')
        || coalesce(E'\n🔑 Código: ' || l.ref_code, '')
        || E'\n🕒 ' || privado.fmt_data_hora(l.created_at);

  if coalesce(l.phone, '') ~ '^\d{10,15}$' then
    v_wa := 'https://wa.me/' || l.phone || '?text=' || privado.urlencode(
              'Olá, ' || coalesce(nullif(split_part(coalesce(l.name, ''), ' ', 1), ''), 'tudo bem') || '! Aqui é o André Barbosa, corretor de imóveis. '
              || 'Recebi seu contato' || coalesce(' sobre ' || v_imovel, '') || '. Como posso te ajudar?');
  end if;

  perform privado.avisar('lead_novo', v_txt,
    case when v_wa is not null
         then jsonb_build_array(jsonb_build_object('text', '💬 Chamar no WhatsApp', 'url', v_wa))
         else '[]'::jsonb end,
    l.id);
end;
$$;

create or replace function privado.lead_depois_inserir()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    insert into public.lead_events (lead_id, type, data, actor)
    values (new.id, 'criado', jsonb_strip_nulls(jsonb_build_object(
              'source', new.source, 'channel', new.channel, 'campaign', new.utm_campaign,
              'score', new.score, 'status', new.status)),
            case when (select auth.uid()) is null then 'sistema' else 'admin' end);

    if new.visitor_id is not null then
      update public.web_sessions set lead_id = new.id
       where visitor_id = new.visitor_id and lead_id is null;
    end if;
  exception when others then
    raise warning '[lead] linha do tempo/sessões falhou (lead gravado mesmo assim): %', sqlerrm;
  end;

  -- Cadastro manual pelo painel não precisa avisar o próprio corretor.
  if (select auth.uid()) is null then
    begin
      perform privado.avisar_lead_novo(new);
    exception when others then
      raise warning '[lead] aviso não enfileirado: %', sqlerrm;
    end;
  end if;
  return null;
end;
$$;

create or replace function privado.lead_antes_atualizar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_dig text;
begin
  new.updated_at := now();
  if new.phone is distinct from old.phone then
    v_dig := regexp_replace(coalesce(new.phone, ''), '\D', '', 'g');
    if char_length(v_dig) in (10, 11) then v_dig := '55' || v_dig; end if;
    new.phone := nullif(v_dig, '');
  end if;
  if new.stage is distinct from old.stage then
    if new.stage in ('ganho', 'perdido') then
      new.closed_at := coalesce(new.closed_at, now());
    elsif old.stage in ('ganho', 'perdido') then
      new.closed_at := null;
    end if;
    -- Saiu de "novo" na mão: houve contato.
    if old.stage = 'novo' and new.first_contact_at is null then
      new.first_contact_at := now();
      new.last_contact_at := coalesce(new.last_contact_at, now());
    end if;
  end if;
  if new.next_action_at is distinct from old.next_action_at then
    new.followup_alerted_at := null;
  end if;
  if new.first_contact_at is distinct from old.first_contact_at then
    new.first_response_minutes := case when new.first_contact_at is null then null
      else round(privado.minutos_uteis(new.created_at, new.first_contact_at), 1) end;
  end if;
  return new;
end;
$$;

create or replace function privado.lead_depois_atualizar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ator text := case when (select auth.uid()) is null then 'sistema' else 'admin' end;
  v_valor_q numeric;
begin
  if new.stage is distinct from old.stage then
    insert into public.lead_events (lead_id, type, data, actor)
    values (new.id, 'etapa', jsonb_build_object('de', old.stage, 'para', new.stage), v_ator);

    -- Conversões offline para o Google Ads (só quem veio de clique em anúncio)
    begin
    if coalesce(new.gclid, '') <> '' then
      if new.stage in ('qualificado', 'visita', 'proposta', 'ganho') then
        select c.valor_lead_qualificado into v_valor_q from public.crm_config c where c.id = 1;
        insert into public.ads_conversion_exports (lead_id, conversion_name, conversion_at, value)
        values (new.id, 'Lead qualificado (CRM)', now(), coalesce(v_valor_q, 100))
        on conflict do nothing;
      end if;
      if new.stage = 'ganho' then
        insert into public.ads_conversion_exports (lead_id, conversion_name, conversion_at, value)
        values (new.id, 'Venda (CRM)', now(), coalesce(new.commission_value, 0))
        on conflict (lead_id, conversion_name) do update
          set value = excluded.value
          where public.ads_conversion_exports.exported_at is null;
      end if;
    end if;
    exception when others then
      raise warning '[lead] fila do Google Ads falhou: %', sqlerrm;
    end;
  end if;

  if new.commission_value is distinct from old.commission_value and new.stage = 'ganho' then
    update public.ads_conversion_exports
       set value = coalesce(new.commission_value, 0)
     where lead_id = new.id and conversion_name = 'Venda (CRM)' and exported_at is null;
  end if;

  if new.status is distinct from old.status then
    insert into public.lead_events (lead_id, type, data, actor)
    values (new.id, 'temperatura', jsonb_build_object('de', old.status, 'para', new.status), v_ator);
  end if;
  if new.archived is distinct from old.archived then
    insert into public.lead_events (lead_id, type, actor)
    values (new.id, case when new.archived then 'arquivado' else 'reativado' end, v_ator);
  end if;
  if new.next_action_at is distinct from old.next_action_at and new.next_action_at is not null then
    insert into public.lead_events (lead_id, type, note, data, actor)
    values (new.id, 'agenda', new.next_action, jsonb_build_object('quando', new.next_action_at), v_ator);
  end if;
  return null;
end;
$$;

-- Registrar contato (WhatsApp/ligação) na linha do tempo atualiza o lead sozinho.
create or replace function privado.lead_evento_depois_inserir()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.type like 'contato\_%' then
    update public.leads l
       set first_contact_at = coalesce(l.first_contact_at, new.created_at),
           last_contact_at  = greatest(coalesce(l.last_contact_at, new.created_at), new.created_at),
           stage            = case when l.stage = 'novo' then 'contato' else l.stage end
     where l.id = new.lead_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_notificar_lead_imovel on public.leads;
drop function if exists privado.notificar_lead_imovel();

drop trigger if exists trg_crm_lead_antes_inserir on public.leads;
create trigger trg_crm_lead_antes_inserir before insert on public.leads
  for each row execute function privado.lead_antes_inserir();
drop trigger if exists trg_crm_lead_depois_inserir on public.leads;
create trigger trg_crm_lead_depois_inserir after insert on public.leads
  for each row execute function privado.lead_depois_inserir();
drop trigger if exists trg_crm_lead_antes_atualizar on public.leads;
create trigger trg_crm_lead_antes_atualizar before update on public.leads
  for each row execute function privado.lead_antes_atualizar();
drop trigger if exists trg_crm_lead_depois_atualizar on public.leads;
create trigger trg_crm_lead_depois_atualizar after update on public.leads
  for each row execute function privado.lead_depois_atualizar();
drop trigger if exists trg_crm_lead_evento on public.lead_events;
create trigger trg_crm_lead_evento after insert on public.lead_events
  for each row execute function privado.lead_evento_depois_inserir();

-- Leads que já existiam: preenche score e não dispara alertas de SLA retroativos.
update public.leads
   set score = privado.lead_score(source, purchase_timeline, email, 0, 0, 0, false)
 where score is null;
update public.leads set sla_alerts = 99 where first_contact_at is null and sla_alerts = 0;

-- -----------------------------------------------------------------------------
-- 11) Funções chamadas pelo site (anônimo)
-- -----------------------------------------------------------------------------

-- Coletor de navegação: chamado por functions/api/sinal.js (Cloudflare), que
-- acrescenta localização e aparelho. Nunca guarda IP.
create or replace function public.registrar_sinal(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t      text := coalesce(p->>'t', '');
  v_vid    uuid := privado.uuid_ou_nulo(p->>'v');
  v_sid    uuid := privado.uuid_ou_nulo(p->>'s');
  v_code   text := nullif(upper(regexp_replace(coalesce(p->>'c', ''), '[^A-Za-z0-9]', '', 'g')), '');
  v_path   text := coalesce(privado.txt(p->>'path', 300), '/');
  v_ref    text := privado.txt(p->>'ref', 500);
  v_host   text;
  q        jsonb := case when jsonb_typeof(p->'q') = 'object' then p->'q' else '{}'::jsonb end;
  g        jsonb := case when jsonb_typeof(p->'geo') = 'object' then p->'geo' else '{}'::jsonb end;
  u        jsonb := case when jsonb_typeof(p->'ua') = 'object' then p->'ua' else '{}'::jsonb end;
  v_int    boolean := coalesce(p->>'int', '') in ('true', '1');
  v_sess   public.web_sessions%rowtype;
  v_prop   bigint;
  v_slug   text;
  v_tipo   text;
  v_ev_id  bigint;
  v_gclid  text := nullif(regexp_replace(left(coalesce(q->>'gclid', ''), 200), '[^\w-]', '', 'g'), '');
  v_gbraid text := nullif(regexp_replace(left(coalesce(q->>'gbraid', ''), 200), '[^\w-]', '', 'g'), '');
  v_wbraid text := nullif(regexp_replace(left(coalesce(q->>'wbraid', ''), 200), '[^\w-]', '', 'g'), '');
  v_msclk  text := nullif(regexp_replace(left(coalesce(q->>'msclkid', ''), 200), '[^\w-]', '', 'g'), '');
  v_fbclid text := nullif(regexp_replace(left(coalesce(q->>'fbclid', ''), 300), '[^\w-]', '', 'g'), '');
  v_cfg    public.crm_config%rowtype;
  v_lead   public.leads%rowtype;
  v_titulo text;
  v_txt    text;
begin
  if v_sid is null or v_t not in ('pv', 'ev', 'hb') then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  v_vid := coalesce(v_vid, v_sid); -- modo anônimo (DNT/GPC): visitante = sessão
  if char_length(coalesce(v_code, '')) not between 4 and 8 then v_code := null; end if;

  -- trava contra enxurrada
  if (select count(*) from public.visits vv where vv.created_at > now() - interval '1 minute') > 3000 then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;

  -- página de imóvel: /properties/<id ou slug>
  v_slug := substring(v_path from '^/(?:properties|imovel|imoveis)/([^/?#]+)');
  if v_slug is not null and v_slug !~ '^(new|edit)$' then
    if v_slug ~ '^\d{1,12}$' then
      select pr.id into v_prop from public.properties pr where pr.id = v_slug::bigint;
    else
      select pr.id into v_prop from public.properties pr where pr.slug = v_slug limit 1;
    end if;
  end if;

  select * into v_sess from public.web_sessions s where s.id = v_sid;
  if not found then
    if v_t = 'hb' then return jsonb_build_object('ok', true); end if;
    v_host := public.crm_host(v_ref);
    if v_host ~ '(^|\.)andrebarbosaimoveis\.com$' then v_host := null; v_ref := null; end if;
    insert into public.web_sessions (
      id, visitor_id, ref_code, landing_page, referrer, referrer_host, channel,
      source, medium, campaign, term, content, gclid, gbraid, wbraid, fbclid, msclkid,
      country, region, region_code, city, timezone, isp, device, browser, os, lang, screen, is_internal)
    values (
      v_sid, v_vid, v_code, v_path, v_ref, v_host,
      public.crm_canal(v_host, q->>'utm_source', q->>'utm_medium', v_gclid, v_gbraid, v_wbraid, v_msclk, v_fbclid),
      privado.txt(lower(q->>'utm_source'), 100), privado.txt(lower(q->>'utm_medium'), 100),
      privado.txt(q->>'utm_campaign', 150), privado.txt(q->>'utm_term', 150), privado.txt(q->>'utm_content', 150),
      v_gclid, v_gbraid, v_wbraid, v_fbclid, v_msclk,
      privado.txt(upper(g->>'country'), 2), privado.txt(g->>'region', 80), privado.txt(upper(g->>'region_code'), 10),
      privado.txt(g->>'city', 80), privado.txt(g->>'timezone', 60), privado.txt(g->>'isp', 120),
      privado.txt(u->>'device', 20), privado.txt(u->>'browser', 40), privado.txt(u->>'os', 40),
      privado.txt(lower(p->>'lang'), 10), privado.txt(p->>'scr', 20), v_int)
    on conflict (id) do nothing;
    select * into v_sess from public.web_sessions s where s.id = v_sid;
  elsif v_sess.pageviews + v_sess.events > 600 then
    return jsonb_build_object('ok', false, 'error', 'limit');
  end if;

  if v_t = 'hb' then
    update public.web_sessions set last_seen_at = now() where id = v_sid;
    return jsonb_build_object('ok', true);
  end if;

  if v_t = 'pv' then
    update public.web_sessions
       set last_seen_at = now(), pageviews = pageviews + 1, is_internal = is_internal or v_int
     where id = v_sid;
    insert into public.visits (page, referrer, country, device, session_id, visitor_id, title, property_id, is_internal)
    values (v_path, v_ref, v_sess.country, v_sess.device, v_sid, v_sess.visitor_id,
            privado.txt(p->>'title', 200), v_prop, v_sess.is_internal or v_int);
    return jsonb_build_object('ok', true);
  end if;

  -- evento
  v_tipo := p->'ev'->>'type';
  if v_tipo not in ('whatsapp_click','phone_click','telegram_click','email_click','form_submit','floor_plan','share') then
    return jsonb_build_object('ok', false, 'error', 'event');
  end if;
  if v_prop is null and coalesce(p->'ev'->>'property_id', '') ~ '^\d{1,12}$' then
    select pr.id into v_prop from public.properties pr where pr.id = (p->'ev'->>'property_id')::bigint;
  end if;
  update public.web_sessions
     set last_seen_at = now(), events = events + 1, is_internal = is_internal or v_int
   where id = v_sid;
  insert into public.site_events (session_id, visitor_id, ref_code, type, page, label, property_id, channel, is_internal)
  values (v_sid, v_sess.visitor_id, coalesce(v_code, v_sess.ref_code), v_tipo, v_path,
          privado.txt(p->'ev'->>'label', 150), v_prop, v_sess.channel, v_sess.is_internal or v_int)
  returning id into v_ev_id;

  -- Aviso de clique no WhatsApp (ajuda a ligar a conversa à origem)
  if v_tipo = 'whatsapp_click' and not (v_sess.is_internal or v_int) then
    select * into v_cfg from public.crm_config c where c.id = 1;
    if coalesce(v_cfg.avisar_cliques_whatsapp, true)
       and not privado.em_descanso(now())
       and not privado.horario_silencioso(now())
       -- teto global: no máximo 20 avisos de clique por hora (protege contra tráfego falso)
       and (select count(*) from privado.avisos a
             where a.tipo = 'clique_whatsapp' and a.criado_em > now() - interval '1 hour') < 20
       and not exists (select 1 from public.site_events e
                        where e.session_id = v_sid and e.type = 'whatsapp_click'
                          and e.id <> v_ev_id and e.created_at > now() - interval '30 minutes') then
      if v_prop is not null then
        select pr.title into v_titulo from public.properties pr where pr.id = v_prop;
      end if;
      if v_sess.lead_id is not null then
        select * into v_lead from public.leads l where l.id = v_sess.lead_id;
      end if;
      v_txt := '💬 <b>Clique no WhatsApp do site</b>'
            || E'\n📣 ' || privado.html(privado.rotulo_canal(v_sess.channel)
                                        || coalesce(' · campanha ' || public.crm_nome_campanha(v_sess.campaign), '')
                                        || coalesce(' (' || v_sess.referrer_host || ')', ''))
            || coalesce(E'\n📍 ' || privado.html(nullif(concat_ws('/', v_sess.city, v_sess.region_code), '')), '')
            || coalesce(E'\n🏡 ' || privado.html(v_titulo), coalesce(E'\n📄 ' || privado.html(v_path), ''))
            || coalesce(E'\n📱 ' || privado.html(v_sess.device), '')
            || coalesce(E'\n🔑 Código <b>' || coalesce(v_code, v_sess.ref_code) || '</b> — vem no fim da mensagem', '')
            || case when v_lead.id is not null
                    then E'\n👤 Já é lead: ' || privado.html(v_lead.name) else '' end;
      perform privado.avisar('clique_whatsapp', v_txt, '[]'::jsonb, v_lead.id);
    end if;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.registrar_sinal(jsonb) from public;
grant execute on function public.registrar_sinal(jsonb) to anon, authenticated;

-- Formulário das landing pages (functions/api/lead.js chama esta função).
create or replace function public.registrar_lead(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name   text := privado.txt(p->>'nome', 80);
  v_raw    text := btrim(coalesce(p->>'telefone', ''));
  v_phone  text;
  v_email  text := nullif(lower(btrim(coalesce(p->>'email', ''))), '');
  v_prazo  text := privado.txt(p->>'prazo', 40);
  v_origem text := case when coalesce(p->>'origem', '') ~ '^[a-z_]{2,30}$' then p->>'origem' else 'formulario_lp' end;
  v_prop   bigint;
  v_id     bigint;
  v_track  jsonb := case when jsonb_typeof(p->'rastreio') = 'object' then p->'rastreio' else '{}'::jsonb end;
begin
  if coalesce(p->>'website', '') <> '' then
    return jsonb_build_object('ok', true); -- isca para robôs
  end if;
  if char_length(coalesce(v_name, '')) < 2 then
    return jsonb_build_object('ok', false, 'error', 'invalid_name');
  end if;

  v_phone := regexp_replace(v_raw, '\D', '', 'g');
  if v_raw ~ '^\+' then
    null;
  elsif v_raw ~ '^00' then
    v_phone := substr(v_phone, 3);
  elsif char_length(v_phone) in (10, 11) then
    v_phone := '55' || v_phone;
  end if;
  if char_length(v_phone) < 10 or char_length(v_phone) > 15 then
    return jsonb_build_object('ok', false, 'error', 'invalid_phone');
  end if;
  if v_email is not null and (char_length(v_email) > 120 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
    v_email := null;
  end if;

  if coalesce(p->>'property_id', '') ~ '^\d{1,12}$' then
    select pr.id into v_prop from public.properties pr where pr.id = (p->>'property_id')::bigint;
  end if;

  -- mesmo telefone pela mesma via nas últimas 24 h: não duplica
  select l.id into v_id from public.leads l
   where l.phone = v_phone and l.source = v_origem and l.created_at > now() - interval '24 hours'
   order by l.created_at desc limit 1;
  if v_id is not null then
    update public.leads set purchase_timeline = coalesce(v_prazo, purchase_timeline) where id = v_id;
    return jsonb_build_object('ok', true, 'id', v_id, 'duplicado', true);
  end if;

  if (select count(*) from public.leads l where l.source = v_origem and l.created_at > now() - interval '10 minutes') >= 30 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  v_track := v_track || jsonb_build_object('geo', p->'geo');
  insert into public.leads (name, phone, email, interest, source, property_id, lang, purchase_timeline, status, tracking)
  values (
    v_name, v_phone, v_email,
    left(coalesce(privado.txt(p->>'interesse', 200), 'Formulário do site') || coalesce(' — prazo: ' || v_prazo, ''), 260),
    v_origem, v_prop,
    case when lower(coalesce(p->>'lang', 'pt')) in ('pt', 'en', 'de', 'es') then lower(coalesce(p->>'lang', 'pt')) else 'pt' end,
    v_prazo,
    case when v_prazo in ('Imediatamente', 'Em até 3 meses') then 'Quente'
         when v_prazo = 'Só estou pesquisando' then 'Frio'
         when v_prazo is null then null
         else 'Morno' end,
    v_track)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.registrar_lead(jsonb) from public;
grant execute on function public.registrar_lead(jsonb) to anon, authenticated;

-- Planta baixa: mesma regra de antes + rastreio (p_rastreio) para a origem do lead.
drop function if exists public.request_floor_plan(bigint, text, text, text, boolean, text);
create or replace function public.request_floor_plan(
  p_property_id bigint,
  p_name        text,
  p_phone       text,
  p_email       text default null,
  p_consent     boolean default false,
  p_lang        text default 'pt',
  p_rastreio    jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name      text;
  v_raw_phone text;
  v_phone     text;
  v_email     text;
  v_lang      text;
  v_url       text;
  v_title     text;
  v_lead_id   bigint;
  v_recent    integer;
begin
  if p_consent is not true then
    return jsonb_build_object('ok', false, 'error', 'consent_required');
  end if;

  v_name := btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]<>]', '', 'g'));
  if char_length(v_name) < 2 or char_length(v_name) > 80 then
    return jsonb_build_object('ok', false, 'error', 'invalid_name');
  end if;

  v_raw_phone := btrim(coalesce(p_phone, ''));
  v_phone := regexp_replace(v_raw_phone, '\D', '', 'g');
  if v_raw_phone ~ '^\+' then
    null;
  elsif v_raw_phone ~ '^00' then
    v_phone := substr(v_phone, 3);
  elsif char_length(v_phone) in (10, 11) then
    v_phone := '55' || v_phone;
  end if;
  if char_length(v_phone) < 10 or char_length(v_phone) > 15 then
    return jsonb_build_object('ok', false, 'error', 'invalid_phone');
  end if;

  v_email := nullif(lower(btrim(coalesce(p_email, ''))), '');
  if v_email is not null
     and (char_length(v_email) > 120 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
    return jsonb_build_object('ok', false, 'error', 'invalid_email');
  end if;

  v_lang := lower(btrim(coalesce(p_lang, 'pt')));
  if v_lang not in ('pt', 'en', 'de', 'es') then
    v_lang := 'pt';
  end if;

  select f.url, p.title
    into v_url, v_title
    from public.property_floor_plans f
    join public.properties p on p.id = f.property_id
   where f.property_id = p_property_id;

  if v_url is null then
    return jsonb_build_object('ok', false, 'error', 'not_available');
  end if;

  select l.id
    into v_lead_id
    from public.leads l
   where l.source = 'planta_baixa'
     and l.property_id = p_property_id
     and l.phone = v_phone
     and l.created_at > now() - interval '24 hours'
   order by l.created_at desc
   limit 1;

  if v_lead_id is null then
    select count(*)
      into v_recent
      from public.leads l
     where l.source = 'planta_baixa'
       and l.created_at > now() - interval '10 minutes';

    if v_recent >= 40 then
      return jsonb_build_object('ok', false, 'error', 'rate_limited');
    end if;

    insert into public.leads (name, phone, interest, status, email, source, property_id, lang, tracking)
    values (
      v_name,
      v_phone,
      'Planta baixa — ' || coalesce(nullif(btrim(v_title), ''), 'Imóvel #' || p_property_id),
      'Quente',
      v_email,
      'planta_baixa',
      p_property_id,
      v_lang,
      case when jsonb_typeof(p_rastreio) = 'object' and octet_length(p_rastreio::text) <= 4000
           then p_rastreio end
    );
  end if;

  return jsonb_build_object('ok', true, 'url', v_url);
end;
$$;
comment on function public.request_floor_plan(bigint, text, text, text, boolean, text, jsonb) is
  'Formulário da planta baixa: valida os dados, grava o lead (com rastreio) e devolve o link. Chamado pelo site público (anon).';
revoke all on function public.request_floor_plan(bigint, text, text, text, boolean, text, jsonb) from public;
grant execute on function public.request_floor_plan(bigint, text, text, text, boolean, text, jsonb) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 12) Ponte com o Google Ads Script (custos e conversões offline)
-- -----------------------------------------------------------------------------
create or replace function privado.ads_chave_ok(p_chave text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(char_length(p_chave) >= 32, false)
     and exists (select 1 from privado.config c where c.chave = 'ads_script_chave' and c.valor = p_chave);
$$;

create or replace function public.ads_sincronizar(p_chave text, p_custos jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  v_n int := 0;
  v_conv jsonb;
begin
  if not privado.ads_chave_ok(p_chave) then
    perform pg_sleep(1);
    return jsonb_build_object('ok', false, 'error', 'chave');
  end if;

  if jsonb_typeof(p_custos) = 'array' then
    for r in select value from jsonb_array_elements(p_custos) limit 10000 loop
      begin
        insert into public.ads_costs (day, campaign_id, campaign_name, impressions, clicks, cost, conversions, updated_at)
        values ((r->>'date')::date, left(r->>'campaign_id', 40), left(r->>'campaign_name', 200),
                coalesce((r->>'impressions')::bigint, 0), coalesce((r->>'clicks')::bigint, 0),
                coalesce((r->>'cost')::numeric, 0), coalesce((r->>'conversions')::numeric, 0), now())
        on conflict (day, campaign_id) do update
          set campaign_name = excluded.campaign_name, impressions = excluded.impressions,
              clicks = excluded.clicks, cost = excluded.cost, conversions = excluded.conversions,
              updated_at = now();
        v_n := v_n + 1;
      exception when others then
        null; -- linha inválida: ignora
      end;
    end loop;
  end if;

  insert into privado.config (chave, valor) values ('ads_ultima_sync', now()::text)
  on conflict (chave) do update set valor = excluded.valor;

  select coalesce(jsonb_agg(jsonb_build_object(
           'lead_id', e.lead_id,
           'nome', e.conversion_name,
           'gclid', l.gclid,
           'quando', to_char(e.conversion_at at time zone 'America/Sao_Paulo', 'YYYYMMDD HH24MISS'),
           'valor', coalesce(e.value, 0))), '[]'::jsonb)
    into v_conv
    from public.ads_conversion_exports e
    join public.leads l on l.id = e.lead_id
   where e.exported_at is null
     and coalesce(l.gclid, '') <> ''
     and coalesce(l.first_seen_at, l.created_at) > now() - interval '89 days';

  return jsonb_build_object('ok', true, 'custos', v_n, 'conversoes', v_conv);
end;
$$;
revoke all on function public.ads_sincronizar(text, jsonb) from public;
grant execute on function public.ads_sincronizar(text, jsonb) to anon, authenticated;

create or replace function public.ads_confirmar(p_chave text, p_itens jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_n int;
begin
  if not privado.ads_chave_ok(p_chave) then
    perform pg_sleep(1);
    return jsonb_build_object('ok', false, 'error', 'chave');
  end if;
  update public.ads_conversion_exports e
     set exported_at = now()
    from jsonb_array_elements(case when jsonb_typeof(p_itens) = 'array' then p_itens else '[]'::jsonb end) i
   where e.exported_at is null
     and e.lead_id::text = i->>'lead_id'
     and e.conversion_name = i->>'nome';
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'confirmadas', v_n);
end;
$$;
revoke all on function public.ads_confirmar(text, jsonb) from public;
grant execute on function public.ads_confirmar(text, jsonb) to anon, authenticated;

-- Painel: chave do script (gera na primeira vez) e situação da última sincronização.
create or replace function public.crm_ads_script_info()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_chave text; v_sync text;
begin
  if not public.crm_is_admin() then
    raise exception 'acesso negado' using errcode = '42501';
  end if;
  select valor into v_chave from privado.config where chave = 'ads_script_chave';
  if v_chave is null then
    v_chave := encode(extensions.gen_random_bytes(24), 'hex');
    insert into privado.config (chave, valor) values ('ads_script_chave', v_chave);
  end if;
  select valor into v_sync from privado.config where chave = 'ads_ultima_sync';
  return jsonb_build_object(
    'chave', v_chave,
    'ultima_sync', v_sync,
    'dias_com_custo', (select count(distinct day) from public.ads_costs),
    'conversoes_pendentes', (select count(*) from public.ads_conversion_exports where exported_at is null),
    'conversoes_enviadas', (select count(*) from public.ads_conversion_exports where exported_at is not null));
end;
$$;
revoke all on function public.crm_ads_script_info() from public, anon;
grant execute on function public.crm_ads_script_info() to authenticated;

-- Painel: estado das automações e envio de teste.
create or replace function public.crm_automacoes_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_prox privado.descanso%rowtype;
begin
  if not public.crm_is_admin() then
    raise exception 'acesso negado' using errcode = '42501';
  end if;
  select * into v_prox from privado.descanso d where d.fim > now() order by d.inicio limit 1;
  return jsonb_build_object(
    'telegram_configurado', exists (select 1 from privado.config where chave = 'telegram_token')
                            and exists (select 1 from privado.config where chave = 'telegram_chat_id'),
    'em_descanso', privado.em_descanso(now()),
    'horario_silencioso', privado.horario_silencioso(now()),
    'proximo_descanso', case when v_prox.inicio is not null then jsonb_build_object(
                          'inicio', v_prox.inicio, 'fim', v_prox.fim, 'nome', v_prox.nome) end,
    'descanso_cobertura_ate', (select max(d.fim) from privado.descanso d),
    'avisos_24h', (select count(*) from privado.avisos a where a.criado_em > now() - interval '24 hours'),
    'avisos_enviados_24h', (select count(*) from privado.avisos a where a.enviado_em > now() - interval '24 hours'),
    'avisos_na_fila', (select count(*) from privado.avisos a where a.enviado_em is null and a.falhou_em is null),
    'avisos_com_falha', (select count(*) from privado.avisos a where a.falhou_em > now() - interval '7 days'),
    'ultimo_erro', (select a.ultimo_erro from privado.avisos a where a.ultimo_erro is not null order by a.id desc limit 1),
    'rotinas', coalesce((select jsonb_agg(jsonb_build_object('nome', j.jobname, 'agenda', j.schedule, 'ativa', j.active))
                           from cron.job j where j.jobname like 'crm-%'), '[]'::jsonb),
    'ultimo_resumo', (select valor from privado.config where chave = 'resumo_ultimo'));
exception when undefined_table or invalid_schema_name then
  return jsonb_build_object('erro', 'agendador indisponível');
end;
$$;
revoke all on function public.crm_automacoes_status() from public, anon;
grant execute on function public.crm_automacoes_status() to authenticated;

create or replace function public.crm_testar_telegram()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_id bigint;
begin
  if not public.crm_is_admin() then
    raise exception 'acesso negado' using errcode = '42501';
  end if;
  v_id := privado.avisar('teste',
    '✅ <b>Teste do painel</b>' || E'\n' || 'Os avisos de leads estão chegando aqui. ' || privado.fmt_data_hora(now()),
    '[]'::jsonb, null, false);
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.crm_testar_telegram() from public, anon;
grant execute on function public.crm_testar_telegram() to authenticated;

-- -----------------------------------------------------------------------------
-- 13) Painel de tráfego (Analytics)
-- -----------------------------------------------------------------------------
create or replace function public.crm_painel_trafego(p_desde timestamptz, p_ate timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_res jsonb;
  v_fuso text := coalesce((select c.fuso from public.crm_config c where c.id = 1), 'America/Fortaleza');
begin
  if not public.crm_is_admin() then
    raise exception 'acesso negado' using errcode = '42501';
  end if;

  with s as (
    select * from public.web_sessions
     where started_at >= p_desde and started_at < p_ate and not is_internal
  ), pv as (
    select * from public.visits
     where created_at >= p_desde and created_at < p_ate and not is_internal and session_id is not null
  ), ev as (
    select * from public.site_events
     where created_at >= p_desde and created_at < p_ate and not is_internal
  ), ld as (
    select * from public.leads where created_at >= p_desde and created_at < p_ate
  ), custo as (
    select * from public.ads_costs
     where day >= (p_desde at time zone v_fuso)::date and day <= (p_ate at time zone v_fuso)::date
  )
  select jsonb_build_object(
    'periodo', jsonb_build_object('desde', p_desde, 'ate', p_ate, 'fuso', v_fuso),
    'totais', (select jsonb_build_object(
        'sessoes', count(*),
        'visitantes', count(distinct s.visitor_id),
        'pageviews', coalesce(sum(s.pageviews), 0),
        'rejeicao', round(coalesce(avg(case when s.pageviews <= 1 and s.events = 0 then 1.0 else 0.0 end), 0), 4),
        'duracao_media_s', round(coalesce(avg(extract(epoch from (s.last_seen_at - s.started_at))), 0)),
        'novos_visitantes', count(distinct s.visitor_id) filter (
            where not exists (select 1 from public.web_sessions o
                               where o.visitor_id = s.visitor_id and o.started_at < p_desde)))
        from s),
    'leads', (select count(*) from ld),
    'leads_por_canal', (select coalesce(jsonb_object_agg(coalesce(x.channel, 'nao_identificado'), x.n), '{}'::jsonb)
                          from (select ld.channel, count(*) n from ld group by ld.channel) x),
    'eventos', (select coalesce(jsonb_object_agg(x.type, x.n), '{}'::jsonb)
                  from (select ev.type, count(*) n from ev group by ev.type) x),
    'por_canal', (select coalesce(jsonb_agg(x order by x.sessoes desc), '[]'::jsonb) from (
        select s.channel as canal,
               count(*) as sessoes,
               count(distinct s.visitor_id) as visitantes,
               coalesce(sum(s.pageviews), 0) as pageviews,
               (select count(*) from ld where ld.channel = s.channel) as leads,
               (select count(*) from ev where ev.channel = s.channel and ev.type = 'whatsapp_click') as whatsapp
          from s group by s.channel) x),
    'por_dia', (select coalesce(jsonb_agg(x order by x.dia, x.canal), '[]'::jsonb) from (
        select to_char((s.started_at at time zone v_fuso)::date, 'YYYY-MM-DD') as dia, s.channel as canal, count(*) as sessoes
          from s group by 1, 2) x),
    'leads_por_dia', (select coalesce(jsonb_agg(x order by x.dia), '[]'::jsonb) from (
        select to_char((ld.created_at at time zone v_fuso)::date, 'YYYY-MM-DD') as dia, count(*) as leads
          from ld group by 1) x),
    'origens', (select coalesce(jsonb_agg(x order by x.sessoes desc), '[]'::jsonb) from (
        select coalesce(s.source, s.referrer_host, '(direto)') as origem, s.medium as meio, s.channel as canal,
               count(*) as sessoes, count(distinct s.lead_id) as leads
          from s group by 1, 2, 3 order by 4 desc limit 20) x),
    'campanhas', (select coalesce(jsonb_agg(x order by x.sessoes desc), '[]'::jsonb) from (
        select coalesce(public.crm_nome_campanha(s.campaign),
                        case when s.channel = 'google_ads' then '(sem nome — configure o sufixo de URL)' end) as campanha,
               s.channel as canal, count(*) as sessoes,
               (select count(*) from ld where ld.utm_campaign is not distinct from s.campaign and ld.channel = s.channel) as leads,
               (select coalesce(sum(c.cost), 0) from custo c
                 where s.campaign is not null and (c.campaign_name = s.campaign or c.campaign_id = s.campaign)) as custo
          from s where s.campaign is not null or s.channel in ('google_ads','pago_busca','pago_social','pago_outros')
         group by s.campaign, s.channel order by 3 desc limit 20) x),
    'custos', (select jsonb_build_object(
        'custo', coalesce(sum(c.cost), 0), 'cliques', coalesce(sum(c.clicks), 0),
        'impressoes', coalesce(sum(c.impressions), 0), 'conversoes', coalesce(sum(c.conversions), 0),
        'dias', count(distinct c.day))
        from custo c),
    'custos_campanhas', (select coalesce(jsonb_agg(x order by x.custo desc), '[]'::jsonb) from (
        select c.campaign_name as campanha, sum(c.cost) as custo, sum(c.clicks) as cliques,
               sum(c.impressions) as impressoes, sum(c.conversions) as conversoes,
               (select count(*) from ld where ld.channel = 'google_ads'
                   and (ld.utm_campaign = c.campaign_name or ld.utm_campaign = max(c.campaign_id))) as leads
          from custo c group by c.campaign_name) x),
    'paginas_entrada', (select coalesce(jsonb_agg(x order by x.sessoes desc), '[]'::jsonb) from (
        select s.landing_page as pagina, count(*) as sessoes, count(distinct s.lead_id) as leads,
               round(avg(case when s.pageviews <= 1 and s.events = 0 then 1.0 else 0.0 end), 4) as rejeicao
          from s group by 1 order by 2 desc limit 15) x),
    'paginas', (select coalesce(jsonb_agg(x order by x.views desc), '[]'::jsonb) from (
        select pv.page as pagina, max(pv.title) as titulo, count(*) as views, count(distinct pv.visitor_id) as visitantes
          from pv group by 1 order by 3 desc limit 15) x),
    'imoveis', (select coalesce(jsonb_agg(x order by x.views desc), '[]'::jsonb) from (
        select pv.property_id as id, max(p.title) as titulo, count(*) as views,
               count(distinct pv.visitor_id) as visitantes,
               (select count(*) from ld where ld.property_id = pv.property_id) as leads,
               (select count(*) from ev where ev.property_id = pv.property_id and ev.type = 'whatsapp_click') as whatsapp
          from pv join public.properties p on p.id = pv.property_id
         group by pv.property_id order by 3 desc limit 15) x),
    'paises', (select coalesce(jsonb_agg(x order by x.sessoes desc), '[]'::jsonb) from (
        select coalesce(s.country, '??') as pais, count(*) as sessoes from s group by 1 order by 2 desc limit 12) x),
    'estados', (select coalesce(jsonb_agg(x order by x.sessoes desc), '[]'::jsonb) from (
        select s.region_code as uf, max(s.region) as nome, s.country as pais, count(*) as sessoes
          from s where s.region is not null group by s.region_code, s.country order by 4 desc limit 15) x),
    'cidades', (select coalesce(jsonb_agg(x order by x.sessoes desc), '[]'::jsonb) from (
        select s.city as cidade, s.region_code as uf, s.country as pais, count(*) as sessoes,
               count(distinct s.lead_id) as leads
          from s where s.city is not null group by 1, 2, 3 order by 4 desc limit 20) x),
    'dispositivos', (select coalesce(jsonb_agg(x order by x.sessoes desc), '[]'::jsonb) from (
        select coalesce(s.device, 'desconhecido') as nome, count(*) as sessoes from s group by 1) x),
    'navegadores', (select coalesce(jsonb_agg(x order by x.sessoes desc), '[]'::jsonb) from (
        select coalesce(s.browser, 'outro') as nome, count(*) as sessoes from s group by 1 order by 2 desc limit 8) x),
    'sistemas', (select coalesce(jsonb_agg(x order by x.sessoes desc), '[]'::jsonb) from (
        select coalesce(s.os, 'outro') as nome, count(*) as sessoes from s group by 1 order by 2 desc limit 8) x),
    'provedores', (select coalesce(jsonb_agg(x order by x.sessoes desc), '[]'::jsonb) from (
        select s.isp as nome, count(*) as sessoes from s where s.isp is not null group by 1 order by 2 desc limit 10) x),
    'agora', (select count(distinct w.visitor_id) from public.web_sessions w
               where w.last_seen_at > now() - interval '5 minutes' and not w.is_internal),
    'recentes', (select coalesce(jsonb_agg(x order by x.ultimo desc), '[]'::jsonb) from (
        select w.id, w.started_at as inicio, w.last_seen_at as ultimo, w.channel as canal,
               coalesce(w.source, w.referrer_host) as origem, w.campaign as campanha, w.landing_page as entrada,
               w.pageviews, w.events as eventos, w.city as cidade, w.region_code as uf, w.country as pais,
               w.device as aparelho, w.browser as navegador, w.isp as provedor, w.ref_code as codigo,
               w.lead_id, l.name as lead_nome,
               (select count(*) from public.web_sessions o where o.visitor_id = w.visitor_id) as visitas
          from public.web_sessions w
          left join public.leads l on l.id = w.lead_id
         where not w.is_internal and w.started_at >= p_desde and w.started_at < p_ate
         order by w.last_seen_at desc limit 40) x)
  ) into v_res;
  return v_res;
end;
$$;
revoke all on function public.crm_painel_trafego(timestamptz, timestamptz) from public, anon;
grant execute on function public.crm_painel_trafego(timestamptz, timestamptz) to authenticated;

-- -----------------------------------------------------------------------------
-- 14) Rotinas (chamadas pelo agendador — ver 20261130180200)
-- -----------------------------------------------------------------------------

-- SLA de 1º contato e lembretes de follow-up.
create or replace function privado.rotina_leads()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c        public.crm_config%rowtype;
  l        record;
  v_niveis int[];
  v_min    numeric;
  v_nivel  int;
  v_sla    int := 0;
  v_fup    int := 0;
  v_wa     text;
begin
  select * into c from public.crm_config where id = 1;
  if coalesce(c.pausar_no_descanso, true) and privado.em_descanso(now()) then
    return jsonb_build_object('pausado', 'descanso');
  end if;
  if privado.horario_silencioso(now()) then
    return jsonb_build_object('pausado', 'silencio');
  end if;
  select coalesce(array_agg(x order by x), '{}') into v_niveis
    from unnest(coalesce(c.sla_minutos, '{15,60,240,1440}')) x where x > 0;

  -- 1) leads sem 1º contato
  if array_length(v_niveis, 1) is not null then
    for l in
      select * from public.leads
       where first_contact_at is null and not archived and stage = 'novo'
         and created_at > now() - interval '14 days'
         and sla_alerts < array_length(v_niveis, 1)
       order by created_at
       limit 50
    loop
      v_min := privado.minutos_uteis(l.created_at, now());
      select count(*) into v_nivel from unnest(v_niveis) n where n <= v_min;
      continue when v_nivel <= l.sla_alerts;
      update public.leads set sla_alerts = v_nivel where id = l.id;
      insert into public.lead_events (lead_id, type, data, actor)
      values (l.id, 'aviso_sla', jsonb_build_object('minutos', round(v_min)), 'sistema');
      v_wa := case when coalesce(l.phone, '') ~ '^\d{10,15}$' then 'https://wa.me/' || l.phone end;
      perform privado.avisar('sla',
        '⏰ <b>Lead esperando resposta há ' || privado.fmt_minutos(v_min) || '</b>' || E'\n'
        || privado.html(coalesce(l.name, '(sem nome)'))
        || coalesce(' · ' || privado.fmt_tel(l.phone), '') || E'\n'
        || '📣 ' || privado.html(privado.rotulo_canal(l.channel))
        || coalesce(' · ' || privado.html(nullif(concat_ws('/', l.city, l.region_code), '')), '')
        || ' · ' || coalesce(l.status, '') || E'\n'
        || 'Responder rápido multiplica a chance de fechar. Ao chamar pelo painel, o contato é registrado.',
        case when v_wa is not null then jsonb_build_array(jsonb_build_object('text', '💬 Chamar no WhatsApp', 'url', v_wa)) else '[]'::jsonb end,
        l.id);
      v_sla := v_sla + 1;
    end loop;
  end if;

  -- 2) próximas ações vencidas
  for l in
    select * from public.leads
     where next_action_at is not null and next_action_at <= now()
       and followup_alerted_at is null and not archived
       and stage not in ('ganho', 'perdido')
     order by next_action_at
     limit 50
  loop
    update public.leads set followup_alerted_at = now() where id = l.id;
    insert into public.lead_events (lead_id, type, note, actor)
    values (l.id, 'aviso_followup', l.next_action, 'sistema');
    v_wa := case when coalesce(l.phone, '') ~ '^\d{10,15}$' then 'https://wa.me/' || l.phone end;
    perform privado.avisar('followup',
      '📅 <b>Próxima ação</b> — ' || privado.html(coalesce(l.name, '(sem nome)')) || E'\n'
      || coalesce(privado.html(nullif(l.next_action, '')), 'Retomar contato') || E'\n'
      || 'Marcada para ' || privado.fmt_data_hora(l.next_action_at)
      || ' · etapa ' || l.stage || ' · ' || coalesce(l.status, ''),
      case when v_wa is not null then jsonb_build_array(jsonb_build_object('text', '💬 Chamar no WhatsApp', 'url', v_wa)) else '[]'::jsonb end,
      l.id);
    v_fup := v_fup + 1;
  end loop;

  return jsonb_build_object('sla', v_sla, 'followup', v_fup);
end;
$$;

-- Resumo diário no Telegram (cobre desde o último resumo).
create or replace function privado.resumo_diario(p_forcar boolean default false)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  c          public.crm_config%rowtype;
  v_desde    timestamptz;
  v_ate      timestamptz := now();
  v_sessoes  int; v_visit int; v_pagos int; v_org int;
  v_leads    int; v_wa int;
  v_canais   text; v_leads_txt text; v_pend text; v_fup text; v_top text;
  v_resp     numeric; v_custo numeric;
  v_txt      text;
begin
  select * into c from public.crm_config where id = 1;
  if not p_forcar and not coalesce(c.resumo_diario, true) then return false; end if;
  if not p_forcar and coalesce(c.pausar_no_descanso, true) and privado.em_descanso(now()) then return false; end if;

  select coalesce(max(valor)::timestamptz, now() - interval '24 hours') into v_desde
    from privado.config where chave = 'resumo_ultimo';
  if v_desde > v_ate - interval '1 hour' then v_desde := v_ate - interval '24 hours'; end if;

  select count(*), count(distinct visitor_id),
         count(*) filter (where channel in ('google_ads','pago_busca','pago_social','pago_outros')),
         count(*) filter (where channel = 'organico')
    into v_sessoes, v_visit, v_pagos, v_org
    from public.web_sessions where started_at >= v_desde and started_at < v_ate and not is_internal;

  select string_agg(privado.rotulo_canal(x.channel) || ' ' || x.n, ' · ' order by x.n desc) into v_canais
    from (select channel, count(*) n from public.web_sessions
           where started_at >= v_desde and started_at < v_ate and not is_internal
           group by channel order by 2 desc limit 5) x;

  select count(*) into v_leads from public.leads where created_at >= v_desde and created_at < v_ate;
  select string_agg('• ' || privado.html(coalesce(l.name, '?')) || ' — ' || privado.html(privado.rotulo_canal(l.channel)), E'\n' order by l.created_at)
    into v_leads_txt
    from (select * from public.leads where created_at >= v_desde and created_at < v_ate order by created_at limit 8) l;

  select count(*) into v_wa from public.site_events
   where created_at >= v_desde and created_at < v_ate and type = 'whatsapp_click' and not is_internal;

  select string_agg('• ' || privado.html(coalesce(l.name, '?')) || ' (há ' || privado.fmt_minutos(privado.minutos_uteis(l.created_at, now())) || ')', E'\n' order by l.created_at)
    into v_pend
    from (select * from public.leads where first_contact_at is null and not archived and stage = 'novo'
           order by created_at limit 6) l;

  select string_agg('• ' || privado.html(coalesce(l.name, '?')) || ' — ' || coalesce(privado.html(nullif(l.next_action, '')), 'retomar contato')
                    || ' (' || privado.fmt_data_hora(l.next_action_at) || ')', E'\n' order by l.next_action_at)
    into v_fup
    from (select * from public.leads
           where next_action_at is not null and not archived and stage not in ('ganho','perdido')
             and next_action_at < (date_trunc('day', now() at time zone c.fuso) + interval '1 day') at time zone c.fuso
           order by next_action_at limit 6) l;

  select string_agg(privado.html(left(x.title, 40)) || ' (' || x.n || ')', ' · ' order by x.n desc) into v_top
    from (select p.title, count(*) n from public.visits v join public.properties p on p.id = v.property_id
           where v.created_at >= v_desde and v.created_at < v_ate and not v.is_internal
           group by p.title order by 2 desc limit 3) x;

  select round(avg(first_response_minutes)) into v_resp
    from public.leads where first_response_minutes is not null and created_at > now() - interval '30 days';

  select sum(cost) into v_custo from public.ads_costs
   where day >= (v_desde at time zone c.fuso)::date and day < (v_ate at time zone c.fuso)::date;

  v_txt := '📊 <b>Resumo ' || privado.fmt_data(v_desde) || ' → ' || privado.fmt_data(v_ate) || '</b>' || E'\n'
        || '👥 Visitantes: ' || v_visit || ' · visitas: ' || v_sessoes
        || ' (pago ' || v_pagos || ' · orgânico ' || v_org || ')'
        || coalesce(E'\n🧭 ' || v_canais, '')
        || E'\n🎯 Leads: ' || v_leads
        || case when v_visit > 0 then ' · conversão ' || privado.fmt_pct(v_leads * 100.0 / v_visit) else '' end
        || coalesce(E'\n' || v_leads_txt, '')
        || E'\n💬 Cliques no WhatsApp: ' || v_wa
        || coalesce(E'\n🏡 Mais vistos: ' || v_top, '')
        || coalesce(E'\n💸 Google Ads: R$ ' || privado.fmt_reais(v_custo)
                    || case when v_leads > 0 and v_custo > 0 then ' · R$ ' || privado.fmt_reais(v_custo / v_leads) || ' por lead' else '' end, '')
        || E'\n⚡ 1ª resposta média (30 dias): ' || privado.fmt_minutos(v_resp)
        || coalesce(E'\n\n⏳ <b>Sem resposta ainda</b>' || E'\n' || v_pend, '')
        || coalesce(E'\n\n📅 <b>Próximas ações até hoje</b>' || E'\n' || v_fup, '');

  perform privado.avisar('resumo', v_txt, '[]'::jsonb, null);
  insert into privado.config (chave, valor) values ('resumo_ultimo', v_ate::text)
  on conflict (chave) do update set valor = excluded.valor;
  return true;
end;
$$;

-- Limpeza e checagens diárias.
create or replace function privado.manutencao_diaria()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pv int; v_ev int; v_s int; v_av int;
  v_cob timestamptz;
  v_ult text;
begin
  -- Retenção dos dados de navegação: 25 meses (comparação ano contra ano).
  delete from public.visits where created_at < now() - interval '25 months';
  get diagnostics v_pv = row_count;
  delete from public.site_events where created_at < now() - interval '25 months';
  get diagnostics v_ev = row_count;
  delete from public.web_sessions where started_at < now() - interval '25 months' and lead_id is null;
  get diagnostics v_s = row_count;
  delete from privado.avisos where criado_em < now() - interval '90 days';
  get diagnostics v_av = row_count;

  -- Calendário de descanso acabando: avisa (no máximo a cada 30 dias).
  select max(fim) into v_cob from privado.descanso;
  select valor into v_ult from privado.config where chave = 'aviso_descanso_em';
  if (v_cob is null or v_cob < now() + interval '180 days')
     and (v_ult is null or v_ult::timestamptz < now() - interval '30 days') then
    perform privado.avisar('sistema',
      '🗓️ <b>Calendário de descanso acabando</b>' || E'\n'
      || 'As automações conhecem os dias de descanso só até ' || coalesce(privado.fmt_data(v_cob), '(nenhum)')
      || '. Rode <code>npm run gerar:descanso</code> e aplique a migração gerada.',
      '[]'::jsonb, null, false);
    insert into privado.config (chave, valor) values ('aviso_descanso_em', now()::text)
    on conflict (chave) do update set valor = excluded.valor;
  end if;
  return jsonb_build_object('visits', v_pv, 'eventos', v_ev, 'sessoes', v_s, 'avisos', v_av);
end;
$$;

revoke all on all functions in schema privado from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 15) Tempo real no painel (novo lead aparece sem recarregar)
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'leads') then
    alter publication supabase_realtime add table public.leads;
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
