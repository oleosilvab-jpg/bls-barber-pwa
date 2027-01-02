-- Fotos do Instagram na vitrine: o profissional conecta a própria conta e escolhe quais fotos entram em "Meus trabalhos".
-- Aditiva: duas tabelas em private, duas colunas opcionais em showcase_posts e as funções instagram_*. Nada do que existe muda.
-- Fase de teste: só aparece para quem está em private.instagram_access. Quem fala com o Instagram é a função "instagram".
-- A chave de acesso fica no cofre (vault) e nunca vai para o app. Desfazer: 20270102180000_instagram_vitrine.down.sql
create table private.instagram_access (
  professional_id uuid primary key references public.professionals(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Uma linha por conta já conectada. Sem secret_id = desconectada (a linha fica para achar as fotos se pedirem a exclusão dos dados).
create table private.instagram_connections (
  id uuid primary key default gen_random_uuid(),
  professional_id uuid not null references public.professionals(id) on delete cascade,
  organization_id uuid not null,
  ig_id text not null,
  ig_user_id text not null,
  username text not null,
  secret_id uuid,
  token_expires_at timestamptz,
  token_refreshed_at timestamptz,
  connected_by uuid references auth.users(id) on delete set null,
  connected_at timestamptz not null default now(),
  unique (professional_id, ig_id)
);
create unique index instagram_connections_ativa_idx on private.instagram_connections (professional_id) where secret_id is not null;
create index instagram_connections_ig_idx on private.instagram_connections (ig_id);

alter table private.instagram_access enable row level security;
alter table private.instagram_connections enable row level security;
revoke all on private.instagram_access, private.instagram_connections from public, anon, authenticated;

-- A chave sai do cofre junto com a linha, inclusive quando o profissional é apagado.
create or replace function private.drop_instagram_secret()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.secret_id is not null and (tg_op = 'DELETE' or new.secret_id is distinct from old.secret_id) then
    delete from vault.secrets where id = old.secret_id;
  end if;
  return null;
end $$;
revoke execute on function private.drop_instagram_secret() from public, anon, authenticated;
create trigger drop_instagram_secret after update of secret_id or delete on private.instagram_connections
for each row execute function private.drop_instagram_secret();

alter table public.showcase_posts
  add column instagram_media_id text,
  add column instagram_connection_id uuid references private.instagram_connections(id) on delete set null;
create unique index showcase_posts_instagram_idx on public.showcase_posts (professional_id, instagram_media_id) where instagram_media_id is not null;
create index showcase_posts_instagram_connection_idx on public.showcase_posts (instagram_connection_id) where instagram_connection_id is not null;

-- App: o botão aparece? Só para o próprio profissional (nem o gestor nem o espelho do ADM abrem o Instagram dele).
create or replace function public.instagram_status_v1(p_organization_id uuid, p_professional_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'available', a.ok,
    'username', case when a.ok then (select c.username from private.instagram_connections c
      where c.professional_id = p_professional_id and c.secret_id is not null and c.token_expires_at > now()) end,
    'photos', case when a.ok then (select count(*) from public.showcase_posts s
      where s.professional_id = p_professional_id and s.instagram_connection_id is not null) else 0 end)
  from (select exists (
    select 1 from public.professionals p join private.instagram_access x on x.professional_id = p.id
    where p.id = p_professional_id and p.user_id = auth.uid() and private.can_manage_showcase(p_organization_id, p.id)) ok) a;
$$;
revoke execute on function public.instagram_status_v1(uuid, uuid) from public, anon;
grant execute on function public.instagram_status_v1(uuid, uuid) to authenticated;

-- Daqui para baixo, só a função "instagram" (service_role) chama.
create or replace function public.instagram_save_connection_v1(p_organization_id uuid, p_professional_id uuid, p_user_id uuid,
  p_ig_id text, p_ig_user_id text, p_username text, p_token text, p_expires_at timestamptz)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_secret uuid;
begin
  perform 1 from public.professionals p where p.id = p_professional_id and p.organization_id = p_organization_id for update;
  if not found then raise exception 'Profissional não encontrado.'; end if;
  update private.instagram_connections set secret_id = null where professional_id = p_professional_id and secret_id is not null;
  v_secret := vault.create_secret(p_token, 'instagram_' || gen_random_uuid(), 'Acesso ao Instagram de um profissional');
  insert into private.instagram_connections as c (professional_id, organization_id, ig_id, ig_user_id, username, secret_id, token_expires_at, token_refreshed_at, connected_by)
  values (p_professional_id, p_organization_id, p_ig_id, p_ig_user_id, p_username, v_secret, p_expires_at, now(), p_user_id)
  on conflict (professional_id, ig_id) do update set ig_user_id = excluded.ig_user_id, username = excluded.username, secret_id = excluded.secret_id,
    token_expires_at = excluded.token_expires_at, token_refreshed_at = now(), connected_by = excluded.connected_by, connected_at = now()
  returning c.id into v_id;
  return v_id;
end $$;

create or replace function public.instagram_get_connection_v1(p_professional_id uuid)
returns table (id uuid, token text, token_expires_at timestamptz, token_refreshed_at timestamptz, imported text[])
language sql stable security definer set search_path = '' as $$
  select c.id, s.decrypted_secret, c.token_expires_at, c.token_refreshed_at,
    coalesce((select array_agg(x.instagram_media_id) from public.showcase_posts x
              where x.professional_id = p_professional_id and x.instagram_media_id is not null), '{}')
  from private.instagram_connections c join vault.decrypted_secrets s on s.id = c.secret_id
  where c.professional_id = p_professional_id and c.token_expires_at > now();
$$;

create or replace function public.instagram_refresh_token_v1(p_connection_id uuid, p_token text, p_expires_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare v_secret uuid;
begin
  select c.secret_id into v_secret from private.instagram_connections c where c.id = p_connection_id for update;
  if v_secret is null then return; end if;
  perform vault.update_secret(v_secret, p_token);
  update private.instagram_connections set token_expires_at = p_expires_at, token_refreshed_at = now() where id = p_connection_id;
end $$;

-- Devolve null quando a foto já está na vitrine.
create or replace function public.instagram_add_post_v1(p_connection_id uuid, p_media_id text, p_image_path text, p_caption text, p_user_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; c private.instagram_connections;
begin
  select * into c from private.instagram_connections x where x.id = p_connection_id and x.secret_id is not null;
  if not found then raise exception 'Conecte o Instagram de novo.'; end if;
  perform 1 from public.professionals p where p.id = c.professional_id for update; -- mesmo limite e mesma trava do envio comum
  if (select count(*) from public.showcase_posts s where s.professional_id = c.professional_id) >= 100 then
    raise exception 'A vitrine tem até 100 fotos. Apague uma antiga para publicar outra.';
  end if;
  insert into public.showcase_posts (organization_id, professional_id, image_path, caption, created_by, instagram_media_id, instagram_connection_id)
  values (c.organization_id, c.professional_id, p_image_path, nullif(left(trim(p_caption), 300), ''), p_user_id, p_media_id, c.id)
  on conflict (professional_id, instagram_media_id) where instagram_media_id is not null do nothing
  returning id into v_id;
  return v_id;
end $$;

-- p_professional_id: desconectar pelo app. p_ig_id: aviso da Meta (o profissional tirou o acesso ou pediu a exclusão).
create or replace function public.instagram_photos_v1(p_professional_id uuid default null, p_ig_id text default null)
returns setof text language sql stable security definer set search_path = '' as $$
  select s.image_path from public.showcase_posts s join private.instagram_connections c on c.id = s.instagram_connection_id
  where c.professional_id = p_professional_id or c.ig_id = p_ig_id or c.ig_user_id = p_ig_id;
$$;

create or replace function public.instagram_disconnect_v1(p_professional_id uuid default null, p_ig_id text default null, p_delete_photos boolean default false, p_forget boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[];
begin
  select array_agg(c.id) into v_ids from private.instagram_connections c
   where c.professional_id = p_professional_id or c.ig_id = p_ig_id or c.ig_user_id = p_ig_id;
  if p_delete_photos then delete from public.showcase_posts where instagram_connection_id = any(v_ids); end if;
  if p_forget then delete from private.instagram_connections where id = any(v_ids);
  else update private.instagram_connections set secret_id = null where id = any(v_ids) and secret_id is not null; end if;
end $$;

do $$ declare f text; begin
  foreach f in array array['instagram_save_connection_v1(uuid,uuid,uuid,text,text,text,text,timestamptz)', 'instagram_get_connection_v1(uuid)',
    'instagram_refresh_token_v1(uuid,text,timestamptz)', 'instagram_add_post_v1(uuid,text,text,text,uuid)', 'instagram_photos_v1(uuid,text)', 'instagram_disconnect_v1(uuid,text,boolean,boolean)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to service_role';
  end loop;
end $$;
