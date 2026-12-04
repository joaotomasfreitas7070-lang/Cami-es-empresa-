-- =====================================================================
--  Transportes Freitas — atualização 7: ponto (registo das horas)
--  Cole tudo no Supabase → SQL Editor → New query → Run (uma vez).
--  Não apaga dados.
--
--  Como funciona (e porque é difícil fazer batota):
--   • Cada pessoa marca Entrar / Pausa / Voltar / Sair no telemóvel.
--   • A HORA É A DO SERVIDOR (não a do telemóvel): mudar a hora do telemóvel não adianta.
--   • Ninguém escreve marcações diretamente: só através das funções abaixo,
--     que só aceitam "agora". Para corrigir, pede-se ao RH (fica registado).
--   • Guarda a localização de cada marcação (ou que a pessoa a recusou).
--   • Só o RH (ponto_gerir) e o patrão veem as horas de todos e aprovam correções.
-- =====================================================================

alter table public.registos drop constraint if exists registos_tipo_check;
alter table public.registos add constraint registos_tipo_check check (tipo in (
  'carrinhas', 'viagens', 'abastecimentos', 'despesas', 'custosFixos', 'ferias', 'ocorrencias',
  'salarios', 'processamentos', 'clientes', 'escalas', 'guias', 'mensagens', 'ponto'));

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
    else false
  end;
$$;

-- Marcar o ponto AGORA (hora do servidor). Só aceita a sequência certa:
-- Entrar → (Pausa → Voltar)… → Sair
create or replace function public.marcar_ponto(p_empresa uuid, p_acao text,
  p_lat double precision default null, p_lng double precision default null,
  p_precisao double precision default null, p_local text default null, p_nota text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m public.membros; ult record; v_id text; d jsonb; anterior text;
begin
  if auth.uid() is null then raise exception 'Sem sessão iniciada'; end if;
  select * into m from public.membros where empresa_id = p_empresa and user_id = auth.uid();
  if not found then raise exception 'Não pertence a esta empresa'; end if;
  if p_acao not in ('entrada', 'pausa', 'retoma', 'saida') then raise exception 'Ação inválida'; end if;

  select r.dados ->> 'acao' as acao, (r.dados ->> 'em')::timestamptz as em into ult
    from public.registos r
   where r.empresa_id = p_empresa and r.tipo = 'ponto' and not r.apagado
     and r.dados ->> 'userId' = auth.uid()::text and coalesce(r.dados ->> 'estado', 'Aprovado') = 'Aprovado'
     and r.dados ->> 'acao' in ('entrada', 'pausa', 'retoma', 'saida')
   order by (r.dados ->> 'em')::timestamptz desc limit 1;
  anterior := ult.acao;
  -- turno esquecido aberto há mais de 16 h: deixa começar outro (o RH vê o que ficou sem saída)
  if anterior is not null and anterior <> 'saida' and now() - ult.em > interval '16 hours' then anterior := null; end if;

  if p_acao = 'entrada' and coalesce(anterior, 'saida') <> 'saida' then raise exception 'Já marcou a entrada'; end if;
  if p_acao = 'pausa'  and coalesce(anterior, '') not in ('entrada', 'retoma') then raise exception 'Não está a trabalhar'; end if;
  if p_acao = 'retoma' and coalesce(anterior, '') <> 'pausa' then raise exception 'Não está em pausa'; end if;
  if p_acao = 'saida'  and coalesce(anterior, '') not in ('entrada', 'retoma', 'pausa') then raise exception 'Ainda não marcou a entrada'; end if;

  v_id := 'ponto-' || replace(gen_random_uuid()::text, '-', '');
  d := jsonb_build_object(
    'id', v_id, 'userId', auth.uid(), 'membroId', m.id, 'nome', m.nome, 'acao', p_acao,
    'em', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'lat', p_lat, 'lng', p_lng, 'precisao', p_precisao,
    'local', case when p_lat is not null then 'ok' else coalesce(nullif(p_local, ''), 'indisponivel') end,
    'nota', nullif(left(trim(coalesce(p_nota, '')), 200), ''), 'estado', 'Aprovado');
  insert into public.registos (empresa_id, id, tipo, dados) values (p_empresa, v_id, 'ponto', d);
  return d;
end;
$$;

-- Esqueceu-se de marcar? Pede a correção (fica "por aprovar" até o RH decidir)
create or replace function public.pedir_correcao_ponto(p_empresa uuid, p_acao text, p_quando timestamptz, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.membros; v_id text; d jsonb;
begin
  if auth.uid() is null then raise exception 'Sem sessão iniciada'; end if;
  select * into m from public.membros where empresa_id = p_empresa and user_id = auth.uid();
  if not found then raise exception 'Não pertence a esta empresa'; end if;
  if p_acao not in ('entrada', 'pausa', 'retoma', 'saida') then raise exception 'Ação inválida'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'Diga o motivo'; end if;
  if p_quando > now() or p_quando < now() - interval '31 days' then raise exception 'Data fora do prazo (até 31 dias para trás)'; end if;
  v_id := 'ponto-' || replace(gen_random_uuid()::text, '-', '');
  d := jsonb_build_object(
    'id', v_id, 'userId', auth.uid(), 'membroId', m.id, 'nome', m.nome, 'acao', p_acao,
    'em', to_char(p_quando at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'pedidoEm', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'local', 'correcao', 'correcao', true, 'motivo', left(trim(p_motivo), 300), 'estado', 'Pendente');
  insert into public.registos (empresa_id, id, tipo, dados) values (p_empresa, v_id, 'ponto', d);
  return d;
end;
$$;

revoke execute on function public.marcar_ponto(uuid, text, double precision, double precision, double precision, text, text) from public, anon;
revoke execute on function public.pedir_correcao_ponto(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.marcar_ponto(uuid, text, double precision, double precision, double precision, text, text) to authenticated;
grant execute on function public.pedir_correcao_ponto(uuid, text, timestamptz, text) to authenticated;

-- O RH passa a gerir o ponto (o patrão pode tudo)
update public.papeis_permissoes set permissoes = array(select distinct unnest(permissoes || '{ponto_gerir}'::text[]))
 where papel = 'rh';

-- Empresas novas já vêm com esta permissão
create or replace function public.criar_empresa(p_nome text, p_meu_nome text, p_parametros jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare e uuid;
begin
  if auth.uid() is null then raise exception 'Sem sessão iniciada'; end if;
  insert into empresas (nome, parametros) values (p_nome, coalesce(p_parametros, '{}'::jsonb)) returning id into e;
  perform set_config('app.sistema', '1', true);
  insert into membros (empresa_id, user_id, email, nome, papel)
    values (e, auth.uid(), coalesce(auth.jwt() ->> 'email', ''), p_meu_nome, 'patrao');
  perform set_config('app.sistema', '', true);
  insert into papeis_permissoes (empresa_id, papel, permissoes) values
    (e, 'rh',            '{ferias_aprovar,pessoas_gerir,avisos_aniversarios,avisos_ferias,salarios,escalas_gerir,guias_fazer,mensagens_enviar,ponto_gerir}'),
    (e, 'contabilidade', '{financeiro,precos,viagens_ver_todas,viagens_editar_todas,abastecimentos_todos,despesas_registar,salarios,clientes}'),
    (e, 'logistica',     '{precos,viagens_registar,viagens_ver_todas,viagens_editar_todas,abastecimentos_registar,abastecimentos_todos,despesas_registar,carrinhas_gerir,ocorrencias_gerir,avisos_ferias,clientes,escalas_gerir,guias_pedir,guias_ver_todas}'),
    (e, 'condutor',      '{viagens_registar,abastecimentos_registar,guias_pedir}'),
    (e, 'mecanico',      '{abastecimentos_registar,abastecimentos_todos,despesas_registar,carrinhas_gerir,ocorrencias_gerir}'),
    (e, 'marketing',     '{viagens_ver_todas,avisos_aniversarios,clientes}');
  return e;
end;
$$;

-- Notificações: pedidos de correção do ponto (ao RH) e a resposta (à pessoa)
create or replace function public.registos_notificar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not new.apagado and (new.tipo in ('ferias', 'ocorrencias', 'processamentos', 'escalas', 'guias', 'mensagens')
      or (new.tipo = 'ponto' and new.dados ->> 'correcao' = 'true')) then
    perform push_disparar(jsonb_build_object(
      'evento', 'registo', 'empresa_id', new.empresa_id, 'id', new.id, 'tipo', new.tipo, 'op', tg_op,
      'antes', case when tg_op = 'UPDATE' then old.dados ->> 'estado' end));
  end if;
  return null;
end;
$$;

-- Confirmar: deve mostrar as 2 funções novas
select proname as "função criada" from pg_proc where proname in ('marcar_ponto', 'pedir_correcao_ponto');
