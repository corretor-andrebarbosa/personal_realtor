-- Rotinas automáticas do CRM (Supabase Cron / pg_cron). Horários em UTC.
--   crm-avisos        a cada minuto  — envia/reenvia avisos do Telegram que estão na fila
--   crm-leads         a cada 5 min   — alerta de lead sem resposta (SLA) e próximas ações vencidas
--   crm-resumo-diario 10:30 UTC      — 07:30 em João Pessoa: resumo de tráfego e leads
--   crm-manutencao    06:15 UTC      — retenção dos dados de navegação e checagem do calendário
-- Todas respeitam os dias de descanso (privado.descanso) e o horário de silêncio.
-- Idempotente: cron.schedule com o mesmo nome substitui o agendamento.

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

select cron.schedule('crm-avisos', '* * * * *', $$select privado.despachar_avisos()$$);
select cron.schedule('crm-leads', '*/5 * * * *', $$select privado.rotina_leads()$$);
select cron.schedule('crm-resumo-diario', '30 10 * * *', $$select privado.resumo_diario()$$);
select cron.schedule('crm-manutencao', '15 6 * * *', $$select privado.manutencao_diaria()$$);
