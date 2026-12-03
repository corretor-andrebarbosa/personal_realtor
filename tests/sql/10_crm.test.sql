-- Testes do CRM/analytics (rodar com scripts/testar-sql.sh). Tudo dentro de uma
-- transação desfeita no fim: pode rodar quantas vezes quiser.
\set ON_ERROR_STOP 1
begin;

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FALHOU: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

-- Testes independentes do relógio: sem silêncio noturno e sem pausa de descanso.
update public.crm_config set silencio_inicio = '00:00', silencio_fim = '00:00', pausar_no_descanso = false;

-- 1) Classificação de canal -----------------------------------------------------
select pg_temp.ok(public.crm_canal('google.com', null, null, 'abc123') = 'google_ads', 'gclid = Google Ads');
select pg_temp.ok(public.crm_canal(null, 'google', 'cpc') = 'google_ads', 'utm google/cpc = Google Ads');
select pg_temp.ok(public.crm_canal('google.com.br', null, null) = 'organico', 'google.com.br sem gclid = orgânico');
select pg_temp.ok(public.crm_canal('com.google.android.googlequicksearchbox', null, null) = 'organico', 'app do Google = orgânico');
select pg_temp.ok(public.crm_canal('bing.com', null, null, null, null, null, 'x1') = 'pago_busca', 'msclkid = busca paga');
select pg_temp.ok(public.crm_canal('l.instagram.com', null, null) = 'social', 'instagram = social');
select pg_temp.ok(public.crm_canal(null, 'facebook', 'paid_social') = 'pago_social', 'facebook paid_social = social pago');
select pg_temp.ok(public.crm_canal(null, 'whatsapp', 'social') = 'mensageiro', 'utm whatsapp = mensageiro');
select pg_temp.ok(public.crm_canal(null, 'chatgpt.com', null) = 'ia', 'utm chatgpt.com = IA');
select pg_temp.ok(public.crm_canal('gemini.google.com', null, null) = 'ia', 'gemini = IA (antes de orgânico)');
select pg_temp.ok(public.crm_canal('mail.google.com', null, null) = 'email', 'gmail = e-mail');
select pg_temp.ok(public.crm_canal(null, 'placa', 'qr') = 'offline', 'QR da placa = offline');
select pg_temp.ok(public.crm_canal('www.zapimoveis.com.br', null, null) = 'portal', 'zap = portal');
select pg_temp.ok(public.crm_canal('blogqualquer.com', null, null) = 'referencia', 'outro site = referência');
select pg_temp.ok(public.crm_canal(null, null, null) = 'direto', 'sem nada = direto');
select pg_temp.ok(public.crm_host('https://www.Google.com.br/search?q=x') = 'google.com.br', 'host sem www');

-- 2) Lead que já existia ----------------------------------------------------------
select pg_temp.ok((select stage = 'novo' and archived = false and score = 40 and sla_alerts = 99
                     from public.leads where name = 'Jose Roberto'), 'lead antigo: etapa, score e sem SLA retroativo');

-- 3) Navegação: sessão vinda do Google Ads ---------------------------------------
select pg_temp.ok((public.registrar_sinal('{
  "t":"pv","v":"aaaaaaaa-0000-4000-8000-000000000001","s":"bbbbbbbb-0000-4000-8000-000000000001","c":"K7M2Q",
  "path":"/properties/pipa-rn-pipa-golf-condominio-resort-5","title":"Pipa Golf",
  "ref":"https://www.google.com/","q":{"gclid":"EAIaIQ-teste_123","utm_campaign":"pipa-golf"},
  "geo":{"country":"br","region":"Rio Grande do Norte","region_code":"rn","city":"Natal","isp":"Claro"},
  "ua":{"device":"mobile","browser":"Chrome","os":"Android"},"lang":"pt-BR","scr":"390x844"}'::jsonb)->>'ok')::boolean,
  'pageview aceito');
select pg_temp.ok((select channel = 'google_ads' and city = 'Natal' and region_code = 'RN' and country = 'BR'
                     and pageviews = 1 and campaign = 'pipa-golf' and ref_code = 'K7M2Q'
                     from public.web_sessions where id = 'bbbbbbbb-0000-4000-8000-000000000001'), 'sessão classificada com geo');
select pg_temp.ok((select property_id = 5 from public.visits where session_id = 'bbbbbbbb-0000-4000-8000-000000000001'),
                  'página do imóvel ligada ao imóvel pelo slug');
select public.registrar_sinal('{"t":"pv","v":"aaaaaaaa-0000-4000-8000-000000000001","s":"bbbbbbbb-0000-4000-8000-000000000001","path":"/imoveis","ref":"https://andrebarbosaimoveis.com/x"}');
select public.registrar_sinal('{"t":"hb","s":"bbbbbbbb-0000-4000-8000-000000000001"}');
select pg_temp.ok((select pageviews = 2 from public.web_sessions where id = 'bbbbbbbb-0000-4000-8000-000000000001'),
                  'segunda página na mesma sessão');

-- clique no WhatsApp gera evento e aviso (1 por sessão a cada 30 min)
select public.registrar_sinal('{"t":"ev","v":"aaaaaaaa-0000-4000-8000-000000000001","s":"bbbbbbbb-0000-4000-8000-000000000001","c":"K7M2Q","path":"/properties/pipa-rn-pipa-golf-condominio-resort-5","ev":{"type":"whatsapp_click","label":"pipa"}}');
select public.registrar_sinal('{"t":"ev","v":"aaaaaaaa-0000-4000-8000-000000000001","s":"bbbbbbbb-0000-4000-8000-000000000001","c":"K7M2Q","path":"/x","ev":{"type":"whatsapp_click"}}');
select pg_temp.ok((select count(*) = 2 from public.site_events where session_id = 'bbbbbbbb-0000-4000-8000-000000000001'), 'dois cliques registrados');
select pg_temp.ok((select count(*) = 1 from privado.avisos where tipo = 'clique_whatsapp'), 'um só aviso de clique por sessão');
select pg_temp.ok((select texto like '%Google Ads%' and texto like '%Natal/RN%' and texto like '%K7M2Q%' and texto like '%Pipa Golf%'
                     from privado.avisos where tipo = 'clique_whatsapp'), 'aviso de clique com origem, cidade, código e imóvel');
select pg_temp.ok((select count(*) >= 1 from net.http_request_queue where url like '%/sendMessage'), 'aviso enviado ao Telegram (fila do pg_net)');
select pg_temp.ok((public.registrar_sinal('{"t":"ev","s":"bbbbbbbb-0000-4000-8000-000000000001","ev":{"type":"hackear"}}')->>'ok')::boolean = false,
                  'evento desconhecido recusado');
select pg_temp.ok((public.registrar_sinal('{"t":"pv","s":"nao-e-uuid"}')->>'ok')::boolean = false, 'sessão inválida recusada');

-- 4) Lead pela planta baixa com rastreio ----------------------------------------
select pg_temp.ok((public.request_floor_plan(5, 'Maria Teste', '(84) 99999-1111', 'maria@ex.com', true, 'pt',
                   '{"v":"aaaaaaaa-0000-4000-8000-000000000001","s":"bbbbbbbb-0000-4000-8000-000000000001","c":"K7M2Q"}'::jsonb)->>'ok')::boolean,
                  'planta baixa liberada');
select pg_temp.ok((select channel = 'google_ads' and gclid = 'EAIaIQ-teste_123' and utm_campaign = 'pipa-golf'
                     and city = 'Natal' and region_code = 'RN' and phone = '5584999991111' and sessions_count = 1
                     and first_channel = 'google_ads' and stage = 'novo' and status = 'Quente' and score >= 40
                     from public.leads where name = 'Maria Teste'), 'lead herdou a origem do Google Ads e a localização');
select pg_temp.ok((select lead_id = (select id from public.leads where name = 'Maria Teste')
                     from public.web_sessions where id = 'bbbbbbbb-0000-4000-8000-000000000001'), 'sessões ligadas ao lead');
select pg_temp.ok((select count(*) = 1 from public.lead_events e join public.leads l on l.id = e.lead_id
                    where l.name = 'Maria Teste' and e.type = 'criado'), 'linha do tempo: criado');
select pg_temp.ok((select texto like '%Novo lead%' and texto like '%Google Ads (pago)%' and texto like '%pipa-golf%'
                     and texto like '%Natal/RN%' and texto like '%"%/%/%"%' and botoes::text like '%wa.me/5584999991111%'
                     from privado.avisos where tipo = 'lead_novo' and texto like '%Maria Teste%'), 'aviso de lead completo, data entre aspas');
-- Chamada antiga (6 argumentos nomeados, como o site atual faz) continua funcionando
select pg_temp.ok((public.request_floor_plan(p_property_id => 5, p_name => 'Joao Antigo', p_phone => '84988887777',
                   p_email => null, p_consent => true, p_lang => 'pt')->>'ok')::boolean, 'chamada antiga compatível');
select pg_temp.ok((select channel is null and stage = 'novo' from public.leads where name = 'Joao Antigo'), 'sem rastreio: canal não identificado');

-- 5) Landing page sem histórico (bloqueador) usa os parâmetros do navegador ------
select pg_temp.ok((public.registrar_lead('{"nome":"Carlos LP","telefone":"83 98888-0000","prazo":"Imediatamente",
                   "pagina":"/apto-parque-parahyba-1/","property_id":"4","interesse":"Apto Parque Parahyba 1",
                   "rastreio":{"v":"cccccccc-0000-4000-8000-000000000009","q":{"utm_source":"instagram","utm_medium":"social","utm_campaign":"stories"},"landing":"/apto-parque-parahyba-1/"},
                   "geo":{"country":"BR","region":"Paraíba","region_code":"PB","city":"João Pessoa","device":"mobile"}}')->>'ok')::boolean,
                  'formulário da landing aceito');
select pg_temp.ok((select channel = 'social' and utm_campaign = 'stories' and city = 'João Pessoa' and property_id = 4
                     and purchase_timeline = 'Imediatamente' and status = 'Quente' and source = 'formulario_lp'
                     and score >= 60 from public.leads where name = 'Carlos LP'), 'lead da landing com canal, cidade, prazo e score');
select pg_temp.ok((public.registrar_lead('{"nome":"Carlos LP","telefone":"83 98888-0000","prazo":"Em até 3 meses"}')->>'duplicado')::boolean,
                  'mesmo telefone em 24 h não duplica');
select pg_temp.ok((public.registrar_lead('{"nome":"X","telefone":"1"}')->>'ok')::boolean = false, 'dados inválidos recusados');
select pg_temp.ok((public.registrar_lead('{"nome":"Robo","telefone":"83988880000","website":"spam"}')->>'ok')::boolean
                  and not exists (select 1 from public.leads where name = 'Robo'), 'isca de robô não grava');

-- 6) Contato registrado move o funil e mede a 1ª resposta -----------------------
insert into public.lead_events (lead_id, type, actor) select id, 'contato_whatsapp', 'admin' from public.leads where name = 'Maria Teste';
select pg_temp.ok((select stage = 'contato' and first_contact_at is not null and first_response_minutes is not null
                     from public.leads where name = 'Maria Teste'),
                  'WhatsApp pelo painel: etapa contato, 1º contato e tempo de resposta');
select pg_temp.ok((select count(*) = 1 from public.lead_events e join public.leads l on l.id = e.lead_id
                    where l.name = 'Maria Teste' and e.type = 'etapa'), 'mudança de etapa na linha do tempo');

-- 7) Conversões offline para o Google Ads ---------------------------------------
update public.leads set stage = 'qualificado' where name = 'Maria Teste';
update public.leads set stage = 'ganho', commission_value = 30000 where name = 'Maria Teste';
select pg_temp.ok((select count(*) = 2 from public.ads_conversion_exports e join public.leads l on l.id = e.lead_id
                    where l.name = 'Maria Teste'), 'lead qualificado e venda na fila do Google Ads');
select pg_temp.ok((select value = 30000 from public.ads_conversion_exports e join public.leads l on l.id = e.lead_id
                    where l.name = 'Maria Teste' and e.conversion_name = 'Venda (CRM)'), 'venda com o valor da comissão');
select pg_temp.ok((select closed_at is not null from public.leads where name = 'Maria Teste'), 'ganho fecha o lead');
update public.leads set stage = 'qualificado' where name = 'Carlos LP';
select pg_temp.ok(not exists (select 1 from public.ads_conversion_exports e join public.leads l on l.id = e.lead_id where l.name = 'Carlos LP'),
                  'sem gclid não vai para o Google Ads');

-- 8) Permissões ------------------------------------------------------------------
set local role anon;
select pg_temp.ok((select count(*) = 0 from (select 1) x where false), 'anon: preparação');
do $$ begin
  perform 1 from public.leads limit 1;
  raise exception 'FALHOU: anon leu leads';
exception when insufficient_privilege then raise notice 'ok - anon não lê leads';
end $$;
do $$ begin
  perform public.crm_painel_trafego(now() - interval '1 day');
  raise exception 'FALHOU: anon abriu o painel';
exception when insufficient_privilege then raise notice 'ok - anon não abre o painel';
end $$;
do $$ begin
  insert into public.leads (name, phone, stage) values ('Invasor', '83999990000', 'ganho');
  raise exception 'FALHOU: anon gravou coluna proibida';
exception when insufficient_privilege then raise notice 'ok - anon não grava colunas do funil';
end $$;
reset role;
-- Antes de 20261130180300 o formulário antigo ainda grava direto; depois, não.
do $$
declare v_aberto boolean := exists (select 1 from pg_policies where tablename = 'leads' and policyname = 'publico cria leads');
begin
  set local role anon;
  begin
    insert into public.leads (name, phone, interest, status) values ('Form Antigo', '83977776666', 'Apto X | Origem: site', 'Morno');
    if not v_aberto then raise exception 'FALHOU: anon gravou depois do fechamento'; end if;
    raise notice 'ok - formulário antigo (anon, colunas básicas) funciona até o deploy';
  exception when insufficient_privilege then
    if v_aberto then raise exception 'FALHOU: formulário antigo bloqueado antes do deploy'; end if;
    raise notice 'ok - gravação anônima direta fechada (só pelas funções)';
  end;
  reset role;
end $$;

set local role authenticated;
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.ok((select count(*) = 0 from public.leads), 'usuário logado que não é admin não vê leads');
do $$ begin
  perform public.crm_ads_script_info();
  raise exception 'FALHOU: não admin pegou a chave';
exception when insufficient_privilege then raise notice 'ok - não admin não pega a chave do script';
end $$;
set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.ok((select count(*) >= 4 from public.leads), 'admin vê os leads');
update public.leads set status = 'Morno', next_action = 'Ligar', next_action_at = now() - interval '1 minute' where name = 'Carlos LP';
select pg_temp.ok((select count(*) = 1 from public.lead_events e join public.leads l on l.id = e.lead_id
                    where l.name = 'Carlos LP' and e.type = 'temperatura' and e.actor = 'admin'), 'admin edita: evento com autor admin');
insert into public.leads (name, phone, source, channel, first_contact_at, ref_code)
values ('Manual Admin', '83933334444', 'manual', 'indicacao', now(), 'K7M2Q');
select pg_temp.ok((select channel = 'indicacao' and stage = 'novo' and first_response_minutes is not null
                     and visitor_id = 'aaaaaaaa-0000-4000-8000-000000000001' and sessions_count = 1
                     from public.leads where name = 'Manual Admin'),
                  'cadastro manual com código do WhatsApp liga às visitas (canal escolhido mantido)');
select pg_temp.ok((select (public.crm_painel_trafego(now() - interval '1 day') ? 'por_canal')), 'admin abre o painel de tráfego');
select pg_temp.ok((select (public.crm_painel_trafego(now() - interval '1 day', now() + interval '1 minute')->'totais'->>'sessoes')::int = 1), 'painel conta a sessão');
select pg_temp.ok((select (public.crm_painel_trafego(now() - interval '1 day')->>'agora')::int = 1), 'painel: visitante agora');
select (public.crm_ads_script_info()->>'chave') as chave \gset
select pg_temp.ok(char_length(:'chave') = 48, 'admin gera a chave do script do Google Ads');
reset role;
select pg_temp.ok(not exists (select 1 from privado.avisos where tipo = 'lead_novo' and texto like '%Manual Admin%'),
                  'cadastro manual pelo painel não gera aviso para o próprio corretor');

-- 9) Ponte com o Google Ads Script ----------------------------------------------
select pg_temp.ok((public.ads_sincronizar('errada', '[]')->>'ok')::boolean = false, 'chave errada recusada');
select pg_temp.ok((select jsonb_array_length(public.ads_sincronizar(:'chave',
                   '[{"date":"2026-11-29","campaign_id":"123","campaign_name":"pipa-golf","impressions":1000,"clicks":50,"cost":"87.35","conversions":2}]')->'conversoes') = 2),
                  'custos gravados e 2 conversões a enviar');
select pg_temp.ok((select cost = 87.35 from public.ads_costs where campaign_id = '123'), 'custo da campanha gravado');
select pg_temp.ok(public.crm_nome_campanha('123') = 'pipa-golf' and public.crm_nome_campanha('outra') = 'outra',
                  'ID da campanha ({campaignid}) vira o nome da campanha');
select pg_temp.ok((public.ads_confirmar(:'chave', (select jsonb_agg(jsonb_build_object('lead_id', lead_id, 'nome', conversion_name)) from public.ads_conversion_exports))->>'confirmadas')::int = 2,
                  'conversões confirmadas');
select pg_temp.ok((select jsonb_array_length(public.ads_sincronizar(:'chave', '[]')->'conversoes') = 0), 'nada reenviado');

-- 10) Fila do Telegram: sucesso, falha e nova tentativa -------------------------
insert into net._http_response (id, status_code, content)
select request_id, 200, '{"ok":true}' from privado.avisos where tipo = 'lead_novo' and texto like '%Maria Teste%';
insert into net._http_response (id, status_code, timed_out, error_msg)
select request_id, null, true, 'Timeout of 5000 ms reached' from privado.avisos where tipo = 'clique_whatsapp';
select privado.despachar_avisos();
select pg_temp.ok((select enviado_em is not null from privado.avisos where tipo = 'lead_novo' and texto like '%Maria Teste%'), 'resposta 200 marca enviado');
select pg_temp.ok((select enviado_em is null and request_id is null and enviar_apos > now() and ultimo_erro like '%Timeout%'
                     from privado.avisos where tipo = 'clique_whatsapp'), 'tempo esgotado: reprogramado com espera');
update privado.avisos set enviar_apos = now() - interval '1 second' where tipo = 'clique_whatsapp';
select privado.despachar_avisos();
select pg_temp.ok((select tentativas = 2 and request_id is not null from privado.avisos where tipo = 'clique_whatsapp'), 'nova tentativa enviada');

-- 11) SLA, follow-up e resumo -----------------------------------------------------
insert into public.leads (name, phone, source, created_at) values ('Lead Parado', '83911112222', 'manual', now() - interval '70 minutes');
update public.leads set sla_alerts = 0 where name = 'Lead Parado';
select privado.rotina_leads();
select pg_temp.ok((select sla_alerts = 2 from public.leads where name = 'Lead Parado'), 'SLA: 70 min sem resposta = nível 2 (15 e 60 min)');
select pg_temp.ok((select count(*) = 1 from privado.avisos where tipo = 'sla'), 'um aviso de SLA (não repete níveis)');
select privado.rotina_leads();
select pg_temp.ok((select count(*) = 1 from privado.avisos where tipo = 'sla'), 'segunda rodada não duplica');
select pg_temp.ok((select followup_alerted_at is not null from public.leads where name = 'Carlos LP'), 'follow-up vencido avisado');
select pg_temp.ok((select count(*) = 1 from privado.avisos where tipo = 'followup' and texto like '%Ligar%'), 'aviso de follow-up com a ação');
select pg_temp.ok(privado.resumo_diario(true), 'resumo diário gerado');
select pg_temp.ok((select texto like '%Resumo "%/%/%" → "%' and texto like '%Visitantes:%' and texto like '%Sem resposta ainda%Lead Parado%' and texto like '%R$ 87,35%'
                     from privado.avisos where tipo = 'resumo'), 'resumo com período entre aspas, visitantes e pendências');

-- 12) Descanso e silêncio ---------------------------------------------------------
insert into privado.descanso (inicio, fim, nome) values (now() - interval '1 hour', now() + interval '1 hour', 'Teste');
update public.crm_config set pausar_no_descanso = true;
select pg_temp.ok(privado.em_descanso(now()), 'agora é descanso (janela de teste)');
select pg_temp.ok(round(privado.minutos_uteis(now() - interval '3 hours', now())) = 120, 'minutos úteis descontam o descanso');
select pg_temp.ok((privado.rotina_leads()->>'pausado') = 'descanso', 'rotinas pausadas no descanso');
select pg_temp.ok(not privado.resumo_diario(), 'resumo não sai no descanso');
select privado.avisar('teste', 'segurado', '[]', null, true);
select pg_temp.ok((select request_id is null from privado.avisos where texto = 'segurado'), 'aviso segurado durante o descanso');
delete from privado.descanso where nome = 'Teste';
select privado.despachar_avisos();
select pg_temp.ok((select request_id is not null from privado.avisos where texto = 'segurado'), 'aviso sai quando o descanso termina');
update public.crm_config set silencio_inicio = '00:00', silencio_fim = '23:59';
select pg_temp.ok(privado.horario_silencioso(now()) or (now() at time zone 'America/Fortaleza')::time >= '23:59', 'silêncio noturno configurável');
-- 13) Lead nunca se perde: mesmo com o enriquecimento quebrado, o cadastro é gravado
alter table public.web_sessions rename to web_sessions_quebrada;
select pg_temp.ok((public.registrar_lead('{"nome":"Lead Resiliente","telefone":"83912345678","prazo":"Imediatamente",
                   "rastreio":{"v":"aaaaaaaa-0000-4000-8000-000000000001"}}')->>'ok')::boolean,
                  'enriquecimento falhou e o lead foi gravado mesmo assim');
select pg_temp.ok((select phone = '5583912345678' and status = 'Quente' from public.leads where name = 'Lead Resiliente'),
                  'lead resiliente com telefone normalizado e temperatura');
alter table public.web_sessions_quebrada rename to web_sessions;

select pg_temp.ok(privado.fmt_tel('5583996828008') = '+55 (83) 99682-8008', 'telefone formatado');
select pg_temp.ok(privado.fmt_reais(1234.5) = '1.234,50', 'reais no formato brasileiro');
select pg_temp.ok(privado.urlencode('Olá, André!') = 'Ol%C3%A1%2C%20Andr%C3%A9%21', 'URL do WhatsApp codificada');
select pg_temp.ok(privado.fmt_minutos(65) = '1h05' and privado.fmt_minutos(1500) = '1d 1h', 'duração legível');

rollback;
\echo 'TODOS OS TESTES SQL PASSARAM'
