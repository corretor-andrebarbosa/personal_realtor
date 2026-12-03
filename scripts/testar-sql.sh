#!/usr/bin/env bash
# Testa as migrações do CRM num Postgres local descartável (não toca na produção).
# Requisitos: binários do PostgreSQL 15+ (initdb, pg_ctl, psql) no PATH ou em
# /usr/lib/postgresql/<versão>/bin. Uso: npm run test:sql
set -euo pipefail

raiz="$(cd "$(dirname "$0")/.." && pwd)"
bin="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb 2>/dev/null | sort -V | tail -1)")"
if [ ! -x "$bin/initdb" ]; then
  echo "PostgreSQL não encontrado (initdb). Instale o PostgreSQL para rodar os testes SQL." >&2
  exit 1
fi

dir="$(mktemp -d)"
porta=$(( 55000 + RANDOM % 5000 ))
trap '"$bin/pg_ctl" -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT

"$bin/initdb" -D "$dir/data" -U postgres --auth=trust -E UTF8 >/dev/null
"$bin/pg_ctl" -D "$dir/data" -o "-p $porta -k $dir -c listen_addresses=''" -l "$dir/pg.log" -w start >/dev/null

export PGHOST="$dir" PGPORT="$porta" PGUSER=postgres PGDATABASE=postgres
psql_q() { "$bin/psql" -q -v ON_ERROR_STOP=1 "$@" 2>&1 | grep -v "NOTICE:\|WARNING:\|HINT:\|^$" || true; }

psql_q -f "$raiz/tests/sql/00_supabase_stubs.sql"
psql_q -f "$raiz/tests/sql/01_estado_producao.sql"
psql_q -c "insert into auth.users (id, email, created_at) values
  ('11111111-1111-1111-1111-111111111111', 'dono@exemplo.com', now() - interval '1 year'),
  ('22222222-2222-2222-2222-222222222222', 'outro@exemplo.com', now());"
psql_q -f "$raiz/supabase/migrations/20261115190000_floor_plan_leads.sql"
psql_q -c "insert into public.property_floor_plans (property_id, url) values (5, 'https://exemplo.com/planta.pdf');
  insert into public.leads (name, phone, interest, status, email, source, property_id, lang, created_at)
  values ('Jose Roberto', '5584981322435', 'Planta baixa — Pipa Golf', 'Quente', 'jr@exemplo.com', 'planta_baixa', 5, 'pt', now() - interval '4 days');"

for m in 20261130180000_crm_leads_analytics 20261130180100_descanso_calendario 20261130180200_rotinas_agendadas; do
  if [ "$m" = 20261130180200_rotinas_agendadas ]; then
    # pg_cron não existe no Postgres local: só os agendamentos (função falsa em tests/sql/00).
    grep '^select cron.schedule' "$raiz/supabase/migrations/$m.sql" > "$dir/rotinas.sql"
    psql_q -f "$dir/rotinas.sql" >/dev/null
  else
    psql_q -f "$raiz/supabase/migrations/$m.sql"
  fi
done
# migração rodando de novo não pode quebrar (idempotência)
psql_q -f "$raiz/supabase/migrations/20261130180000_crm_leads_analytics.sql"

saida="$("$bin/psql" -q -f "$raiz/tests/sql/10_crm.test.sql" 2>&1 || true)"
echo "$saida" | grep -o "ok - .*" | sed 's/^/  ✔ /'
if echo "$saida" | grep -q "TODOS OS TESTES SQL PASSARAM"; then
  echo "Testes SQL: $(echo "$saida" | grep -c 'ok - ') verificações passaram."
else
  echo "$saida" | grep -E "ERROR|FALHOU" >&2
  exit 1
fi

# Depois do fechamento da gravação anônima, a suíte continua passando
psql_q -f "$raiz/supabase/migrations/20261130180300_fechar_insercao_anonima.sql"
saida="$("$bin/psql" -q -f "$raiz/tests/sql/10_crm.test.sql" 2>&1 || true)"
if echo "$saida" | grep -q "TODOS OS TESTES SQL PASSARAM"; then
  echo "Testes SQL após 20261130180300: ok."
else
  echo "$saida" | grep -E "ERROR|FALHOU" >&2
  exit 1
fi
