-- =====================================================================
--  Transportes Freitas — atualização 11: cópia automática todas as sextas-feiras
--  Já aplicada a 27/12/2026. Pode correr mais do que uma vez. Não apaga dados.
--  Guarda as últimas 26 cópias em "copias"; só quem gere permissões (patrão) as vê.
-- =====================================================================
create table if not exists public.copias (
  id bigint generated always as identity primary key,
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  criada timestamptz not null default now(),
  registos int not null,
  dados jsonb not null
);
create index if not exists copias_empresa_idx on public.copias (empresa_id, criada desc);
alter table public.copias enable row level security;
revoke all on public.copias from anon, authenticated;
grant select on public.copias to authenticated;
drop policy if exists "copias ver" on public.copias;
create policy "copias ver" on public.copias for select to authenticated using (pode(empresa_id, 'permissoes_gerir'));

create or replace function public.fazer_copias() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into copias (empresa_id, registos, dados)
  select e.id, (select count(*) from registos r where r.empresa_id = e.id and not r.apagado),
    jsonb_build_object('empresa', to_jsonb(e),
      'membros', (select jsonb_agg(to_jsonb(m)) from membros m where m.empresa_id = e.id),
      'papeis', (select jsonb_agg(to_jsonb(p)) from papeis_permissoes p where p.empresa_id = e.id),
      'registos', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'tipo', r.tipo, 'criado_por', r.criado_por, 'dados', r.dados)), '[]') from registos r where r.empresa_id = e.id and not r.apagado))
  from empresas e;
  get diagnostics n = row_count;
  delete from copias c where c.id in (select id from (select id, row_number() over (partition by empresa_id order by criada desc) k from copias) x where k > 26);
  return n;
end; $$;
revoke execute on function public.fazer_copias() from public, anon, authenticated;
select cron.schedule('freitas-copia-sexta', '0 22 * * 5', 'select public.fazer_copias()');
