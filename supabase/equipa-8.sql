-- =====================================================================
--  Transportes Freitas — atualização 8: preços protegidos e verificação diária
--  Cole tudo no Supabase → SQL Editor → New query → Run (uma vez).
--  Não apaga dados. Pode correr mais do que uma vez sem problema.
--
--   • Os orçamentos, os preços dos clientes e a tabela de preços passam a ir só
--     para os telemóveis de quem pode ver preços (o site muda-os sozinho).
--   • As verificações diárias da carrinha passam a ser partilhadas com a equipa.
-- =====================================================================

alter table public.registos drop constraint if exists registos_tipo_check;
alter table public.registos add constraint registos_tipo_check check (tipo in (
  'carrinhas', 'viagens', 'abastecimentos', 'despesas', 'custosFixos', 'ferias', 'ocorrencias',
  'salarios', 'processamentos', 'clientes', 'escalas', 'guias', 'mensagens', 'ponto', 'comercial', 'verificacoes'));

-- Quem pode ver cada tipo de registo
create or replace function public.registo_ver(e uuid, t text, por uuid, d jsonb) returns boolean
language sql stable set search_path = public as $$
  select case t
    when 'carrinhas'      then true
    when 'viagens'        then por = auth.uid() or pode(e, 'viagens_ver_todas') or pode(e, 'financeiro')
    when 'abastecimentos' then por = auth.uid() or pode(e, 'abastecimentos_todos') or pode(e, 'financeiro')
    when 'despesas'       then por = auth.uid() or pode(e, 'financeiro')
    when 'custosFixos'    then pode(e, 'financeiro')
    when 'ferias'         then por = auth.uid() or pode(e, 'ferias_aprovar') or coalesce(d ->> 'estado', 'Pendente') <> 'Pendente'
    when 'ocorrencias'    then por = auth.uid() or pode(e, 'ocorrencias_gerir') or pode(e, 'carrinhas_gerir')
    when 'salarios'       then pode(e, 'salarios') or d ->> 'userId' = auth.uid()::text
    when 'processamentos' then pode(e, 'salarios')
                               or (d ->> 'userId' = auth.uid()::text and d ->> 'estado' in ('Fechado', 'Pago'))
    when 'clientes'       then pode(e, 'clientes') or pode(e, 'viagens_registar') or pode(e, 'viagens_ver_todas') or pode(e, 'financeiro')
    when 'escalas'        then true
    when 'guias'          then por = auth.uid() or d ->> 'userId' = auth.uid()::text
                               or pode(e, 'guias_fazer') or pode(e, 'guias_ver_todas')
    when 'mensagens'      then por = auth.uid() or pode(e, 'mensagens_enviar')
                               or coalesce(d -> 'para', '[]'::jsonb) ? auth.uid()::text
    -- ponto: cada um vê o seu; o RH vê o de todos
    when 'ponto'          then d ->> 'userId' = auth.uid()::text or pode(e, 'ponto_gerir')
    -- comercial: orçamentos, preços dos clientes e tabela de preços, só para quem vê preços
    when 'comercial'      then pode(e, 'precos') and (pode(e, 'clientes') or pode(e, 'financeiro') or pode(e, 'viagens_ver_todas'))
    when 'verificacoes'   then por = auth.uid() or pode(e, 'carrinhas_gerir') or pode(e, 'ocorrencias_gerir')
    else false
  end;
$$;

-- Quem pode criar/alterar/apagar cada tipo de registo
create or replace function public.registo_escrever(e uuid, t text, por uuid, d jsonb) returns boolean
language sql stable set search_path = public as $$
  select case t
    when 'carrinhas'      then pode(e, 'carrinhas_gerir')
    when 'viagens'        then pode(e, 'viagens_editar_todas') or (por = auth.uid() and pode(e, 'viagens_registar'))
    when 'abastecimentos' then pode(e, 'abastecimentos_todos') or (por = auth.uid() and pode(e, 'abastecimentos_registar'))
    when 'despesas'       then pode(e, 'financeiro') or (por = auth.uid() and pode(e, 'despesas_registar'))
    when 'custosFixos'    then pode(e, 'financeiro')
    when 'ferias'         then pode(e, 'ferias_aprovar')
                               or (por = auth.uid() and coalesce(d ->> 'estado', 'Pendente') in ('Pendente', 'Cancelado'))
    when 'ocorrencias'    then pode(e, 'ocorrencias_gerir') or pode(e, 'carrinhas_gerir')
                               or (por = auth.uid() and coalesce(d ->> 'estado', 'Aberto') = 'Aberto')
    when 'salarios'       then pode(e, 'salarios')
    when 'processamentos' then pode(e, 'salarios')
    when 'clientes'       then pode(e, 'clientes')
    when 'escalas'        then pode(e, 'escalas_gerir')
    when 'guias'          then pode(e, 'guias_fazer')
                               or (pode(e, 'guias_pedir') and (por = auth.uid() or pode(e, 'guias_ver_todas'))
                                   and coalesce(d ->> 'estado', 'Pedida') = 'Pedida')
    when 'mensagens'      then pode(e, 'mensagens_enviar')
    -- ponto: só o RH mexe diretamente (aprovar correções, acrescentar uma marcação esquecida)
    when 'ponto'          then pode(e, 'ponto_gerir')
    when 'comercial'      then pode(e, 'precos') and pode(e, case when d ->> 'id' = 'com-param' then 'financeiro' else 'clientes' end)
    when 'verificacoes'   then pode(e, 'carrinhas_gerir') or (por = auth.uid() and pode(e, 'viagens_registar'))
    else false
  end;
$$;

-- O site pergunta por esta função para saber que a atualização já foi feita
create or replace function public.versao_base() returns int language sql immutable as $$ select 8 $$;
revoke execute on function public.versao_base() from public, anon;
grant execute on function public.versao_base() to authenticated;
notify pgrst, 'reload schema';

-- Confirmar: deve mostrar 8
select public.versao_base() as "atualização";
