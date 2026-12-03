-- =====================================================================
--  Transportes Freitas — atualização 6: nº interno e mensagens à equipa
--  Cole tudo no Supabase → SQL Editor → New query → Run (uma vez).
--  Não apaga dados.
--
--  • Cada pessoa passa a ter um nº interno (1, 2, 3…), dado sozinho quando
--    é criada. As pessoas que já existem ficam numeradas pela ordem de entrada.
--  • O RH pode enviar mensagens a todos, aos condutores ou a quem escolher
--    (pelo nome ou pelo nº interno). Chegam como notificação ao telemóvel.
-- =====================================================================

-- 1) Nº interno ------------------------------------------------------------
alter table public.membros add column if not exists numero_interno int;

-- numerar quem já existe (pela ordem em que foi criado)
with n as (
  select id, row_number() over (partition by empresa_id order by criado_em, nome) as num
    from public.membros
)
update public.membros m set numero_interno = n.num
  from n where m.id = n.id and m.numero_interno is null;

create unique index if not exists membros_numero_interno_uniq on public.membros (empresa_id, numero_interno);

-- quando se cria uma pessoa sem nº, recebe o seguinte; ao alterar, não se perde o nº
create or replace function public.membros_numero() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.numero_interno is null then
    new.numero_interno := old.numero_interno;
  end if;
  if new.numero_interno is null then
    perform pg_advisory_xact_lock(hashtext('membros_numero:' || new.empresa_id::text));
    select coalesce(max(numero_interno), 0) + 1 into new.numero_interno
      from public.membros where empresa_id = new.empresa_id;
  end if;
  return new;
end;
$$;
drop trigger if exists membros_numero on public.membros;
create trigger membros_numero before insert or update on public.membros
  for each row execute function public.membros_numero();

-- 2) Mensagens -------------------------------------------------------------
alter table public.registos drop constraint if exists registos_tipo_check;
alter table public.registos add constraint registos_tipo_check check (tipo in (
  'carrinhas', 'viagens', 'abastecimentos', 'despesas', 'custosFixos', 'ferias', 'ocorrencias',
  'salarios', 'processamentos', 'clientes', 'escalas', 'guias', 'mensagens'));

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
    -- mensagens: quem envia (RH) e as pessoas a quem foram enviadas
    when 'mensagens'      then por = auth.uid() or pode(e, 'mensagens_enviar')
                               or coalesce(d -> 'para', '[]'::jsonb) ? auth.uid()::text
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
    else false
  end;
$$;

-- O RH passa a poder enviar mensagens (o patrão pode tudo)
update public.papeis_permissoes set permissoes = array(select distinct unnest(permissoes || '{mensagens_enviar}'::text[]))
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
    (e, 'rh',            '{ferias_aprovar,pessoas_gerir,avisos_aniversarios,avisos_ferias,salarios,escalas_gerir,guias_fazer,mensagens_enviar}'),
    (e, 'contabilidade', '{financeiro,precos,viagens_ver_todas,viagens_editar_todas,abastecimentos_todos,despesas_registar,salarios,clientes}'),
    (e, 'logistica',     '{precos,viagens_registar,viagens_ver_todas,viagens_editar_todas,abastecimentos_registar,abastecimentos_todos,despesas_registar,carrinhas_gerir,ocorrencias_gerir,avisos_ferias,clientes,escalas_gerir,guias_pedir,guias_ver_todas}'),
    (e, 'condutor',      '{viagens_registar,abastecimentos_registar,guias_pedir}'),
    (e, 'mecanico',      '{abastecimentos_registar,abastecimentos_todos,despesas_registar,carrinhas_gerir,ocorrencias_gerir}'),
    (e, 'marketing',     '{viagens_ver_todas,avisos_aniversarios,clientes}');
  return e;
end;
$$;

-- Notificações: também quando chega uma mensagem
create or replace function public.registos_notificar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tipo in ('ferias', 'ocorrencias', 'processamentos', 'escalas', 'guias', 'mensagens') and not new.apagado then
    perform push_disparar(jsonb_build_object(
      'evento', 'registo', 'empresa_id', new.empresa_id, 'id', new.id, 'tipo', new.tipo, 'op', tg_op,
      'antes', case when tg_op = 'UPDATE' then old.dados ->> 'estado' end));
  end if;
  return null;
end;
$$;

-- Confirmar: cada pessoa com o seu nº
select numero_interno as "Nº", nome, papel from public.membros order by empresa_id, numero_interno;
