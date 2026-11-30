-- Depois que o site novo está no ar (functions/api/lead.js usando registrar_lead),
-- o visitante anônimo não precisa mais gravar direto na tabela `leads`.
-- Todo cadastro público passa pelas funções que validam os dados:
--   registrar_lead (landing pages) e request_floor_plan (planta baixa).

drop policy if exists "publico cria leads" on public.leads;
revoke insert on public.leads from anon;
