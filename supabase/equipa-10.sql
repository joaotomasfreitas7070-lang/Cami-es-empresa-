-- =====================================================================
--  Transportes Freitas — atualização 10: segurança reforçada
--  Já aplicada a 27/12/2026. Pode correr mais do que uma vez. Não apaga dados.
--   • Só existe uma empresa: um estranho com conta já não consegue criar outra.
--   • Quem não tem sessão não tem acesso a nenhuma tabela nem função.
--   • Cada pessoa só recebe os dados pessoais dos colegas de que precisa.
--   • Faturas, guias e fotos: só as vê quem pode ver o registo a que pertencem.
--   • Ninguém muda o seu próprio papel (só quem gere permissões).
-- =====================================================================

-- 1. Uma só empresa
create or replace function public.so_uma_empresa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from empresas) then raise exception 'O acesso é só por convite. Peça ao patrão para o adicionar.'; end if;
  return new;
end; $$;
drop trigger if exists so_uma_empresa on public.empresas;
create trigger so_uma_empresa before insert on public.empresas for each row execute function public.so_uma_empresa();

-- 2. Sem sessão não há acesso a nada
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
revoke all on public.push_config, public.push_enviados, public.passkey_desafios from authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on function public.e_membro(uuid), public.pode(uuid, text), public.e_membro_pasta(text),
  public.registo_ver(uuid, text, uuid, jsonb), public.registo_escrever(uuid, text, uuid, jsonb),
  public.criar_empresa(text, text, jsonb), public.aceitar_convites(), public.push_chave_publica(),
  public.atualizar_meu_perfil(text, date, text), public.atualizar_meus_documentos(date, text, date, date, date) to authenticated;
revoke execute on function public.registos_notificar(), public.so_uma_empresa() from authenticated;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from public, anon;
alter function public.versao_base() set search_path = public;

-- 3. Dados pessoais dos colegas
create or replace function public.equipa_lista(e uuid) returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
declare gere boolean; docs boolean;
begin
  if not e_membro(e) then return; end if;
  gere := pode(e, 'pessoas_gerir') or pode(e, 'permissoes_gerir');
  docs := gere or pode(e, 'escalas_gerir');
  return query select case when gere or m.user_id = auth.uid() then to_jsonb(m)
    else to_jsonb(m)
      || jsonb_build_object('contacto_emergencia', null, 'data_entrada', null)
      -- os colegas veem o dia do aniversário, não o ano
      || case when m.data_nascimento is null or pode(e, 'avisos_aniversarios') then '{}'::jsonb
         else jsonb_build_object('data_nascimento', '1904' || to_char(m.data_nascimento, '-MM-DD')) end
      || case when docs then '{}'::jsonb else jsonb_build_object('carta_validade', null, 'carta_categorias', null,
           'cqm_validade', null, 'tacografo_validade', null, 'exame_medico_validade', null) end
    end from membros m where m.empresa_id = e;
end; $$;
revoke execute on function public.equipa_lista(uuid) from public, anon;
grant execute on function public.equipa_lista(uuid) to authenticated;
drop policy if exists "membros ver" on public.membros;
create policy "membros ver" on public.membros for select to authenticated
  using (user_id = (select auth.uid()) or pode(empresa_id, 'pessoas_gerir') or pode(empresa_id, 'permissoes_gerir'));

-- 4. Ninguém muda o seu próprio papel
create or replace function public.membros_papel() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.papel is distinct from old.papel and old.user_id is not null and old.user_id = auth.uid()
     and not pode(old.empresa_id, 'permissoes_gerir') then
    raise exception 'Não pode mudar o seu próprio papel.';
  end if;
  return new;
end; $$;
revoke execute on function public.membros_papel() from public, anon;
drop trigger if exists membros_papel on public.membros;
create trigger membros_papel before update on public.membros for each row execute function public.membros_papel();

-- 5. Ficheiros
update storage.buckets set public = false, file_size_limit = 26214400, allowed_mime_types = array['image/*', 'application/pdf'] where id = 'faturas';
create or replace function public.pode_pasta(pasta text, p text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin return pode(pasta::uuid, p); exception when others then return false; end; $$;
revoke execute on function public.pode_pasta(text, text) from public, anon;
grant execute on function public.pode_pasta(text, text) to authenticated;
drop policy if exists "faturas: enviar as minhas" on storage.objects;
drop policy if exists "faturas: alterar as minhas" on storage.objects;
drop policy if exists "empresa: ver ficheiros" on storage.objects;
drop policy if exists "empresa: apagar ficheiros" on storage.objects;
-- a pesquisa em "registos" passa pelas regras de quem pede: só encontra registos que a pessoa pode ver
create policy "empresa: ver ficheiros" on storage.objects for select to authenticated
  using (bucket_id = 'faturas' and public.e_membro_pasta((storage.foldername(name))[1]) and (
    owner_id = (select auth.uid())::text
    or public.pode_pasta((storage.foldername(name))[1], 'financeiro')
    or public.pode_pasta((storage.foldername(name))[1], 'viagens_editar_todas')
    or ((storage.foldername(name))[2] = 'guias' and public.pode_pasta((storage.foldername(name))[1], 'guias_fazer'))
    or exists (select 1 from public.registos r where r.empresa_id::text = (storage.foldername(objects.name))[1]
               and not r.apagado and strpos(r.dados::text, objects.name) > 0)));
create policy "empresa: apagar ficheiros" on storage.objects for delete to authenticated
  using (bucket_id = 'faturas' and public.e_membro_pasta((storage.foldername(name))[1]) and (
    owner_id = (select auth.uid())::text
    or public.pode_pasta((storage.foldername(name))[1], 'financeiro')
    or public.pode_pasta((storage.foldername(name))[1], 'viagens_editar_todas')
    or ((storage.foldername(name))[2] = 'guias' and public.pode_pasta((storage.foldername(name))[1], 'guias_fazer'))));
notify pgrst, 'reload schema';
