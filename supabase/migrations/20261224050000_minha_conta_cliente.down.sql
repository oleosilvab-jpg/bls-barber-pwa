-- Desfaz a Minha conta do cliente. Volte o app antes. Guarda o que os clientes preencheram em private.minha_conta_desfeita.
-- Os arquivos e o bucket client-photos ficam: apague pelo painel do Supabase, se quiser.
create table if not exists private.minha_conta_desfeita as
  select id, contact_email, address, number, neighborhood, city, photo_path, now() as saved_at from public.profiles;
alter table private.minha_conta_desfeita enable row level security;
revoke all on private.minha_conta_desfeita from public, anon, authenticated;
do $$ begin
  execute replace(pg_get_functiondef('public.claim_client_emails_v1(text)'::regprocedure), 'q.kind, coalesce(pr.contact_email, u.email)::text,', 'q.kind, u.email::text,');
end $$;
drop function if exists public.set_my_photo_v1(text);
drop function if exists public.save_my_account_v1(text, text, text, text, text, text, text);
drop function if exists public.get_my_account_v1();
drop policy if exists "Client photo upload" on storage.objects;
drop policy if exists "Client photo read own" on storage.objects;
drop policy if exists "Client photo delete own" on storage.objects;
alter table public.profiles drop column if exists contact_email, drop column if exists address, drop column if exists number,
  drop column if exists neighborhood, drop column if exists city, drop column if exists photo_path;
