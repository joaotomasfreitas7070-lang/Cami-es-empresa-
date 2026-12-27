-- =====================================================================
--  Transportes Freitas — atualização 9: fotos dos documentos de cada pessoa
--  Já aplicada a 27/12/2026. Pode correr mais do que uma vez sem problema.
--  Cofre privado: documentos/<empresa>/<pessoa>/... ; só a própria pessoa vê, envia e apaga.
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documentos', 'documentos', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "documentos: ver os meus" on storage.objects;
drop policy if exists "documentos: enviar os meus" on storage.objects;
drop policy if exists "documentos: apagar os meus" on storage.objects;
create policy "documentos: ver os meus" on storage.objects for select to authenticated
  using (bucket_id = 'documentos' and (storage.foldername(name))[2] = (select auth.uid())::text and public.e_membro_pasta((storage.foldername(name))[1]));
create policy "documentos: enviar os meus" on storage.objects for insert to authenticated
  with check (bucket_id = 'documentos' and (storage.foldername(name))[2] = (select auth.uid())::text and public.e_membro_pasta((storage.foldername(name))[1]));
create policy "documentos: apagar os meus" on storage.objects for delete to authenticated
  using (bucket_id = 'documentos' and (storage.foldername(name))[2] = (select auth.uid())::text and public.e_membro_pasta((storage.foldername(name))[1]));
