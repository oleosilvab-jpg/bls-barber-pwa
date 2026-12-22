-- Videoaulas para assinantes: a equipe BLS cadastra links do YouTube no ADM e as barbearias com a mensalidade
-- em dia assistem na aba Gestão. A tabela só é lida direto pela equipe BLS; o assinante recebe a lista pela função,
-- que confere o papel (dono ou gestor) e a mensalidade a cada chamada.
-- Limite conhecido: um vídeo "não listado" no YouTube abre para quem tiver o link, fora do controle do app.
-- Aditiva: não altera tabelas nem funções existentes. Desfazer: 20261222150000_videoaulas.down.sql

create table if not exists public.video_lessons (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 120),
  description text check (description is null or length(description) <= 1000),
  category text not null check (category in ('app', 'gestao', 'corte', 'vendas_marketing')),
  youtube_id text not null unique check (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  position integer not null default 0 check (position between 0 and 9999),
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function private.video_lessons_touch()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists video_lessons_touch on public.video_lessons;
create trigger video_lessons_touch before update on public.video_lessons
for each row execute function private.video_lessons_touch();

alter table public.video_lessons enable row level security;
revoke all on public.video_lessons from public, anon, authenticated;
grant select, insert, update, delete on public.video_lessons to authenticated;
drop policy if exists "BLS admin manages video lessons" on public.video_lessons;
create policy "BLS admin manages video lessons" on public.video_lessons for all to authenticated
  using ((select private.is_bls_admin())) with check ((select private.is_bls_admin()));

-- Aulas publicadas, para o dono ou gestor de uma barbearia (ou barbeiro a domicílio) com a mensalidade em dia.
create or replace function public.list_video_lessons_v1(p_organization_id uuid)
returns table (id uuid, title text, description text, category text, youtube_id text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (private.is_org_manager(p_organization_id)
          and exists (select 1 from public.organizations o where o.id = p_organization_id and o.segment = 'barber')) then
    raise exception 'As videoaulas são só para o dono ou gestor da barbearia.' using errcode = '42501';
  end if;
  if not private.org_access_active(p_organization_id) then
    raise exception 'As videoaulas são só para assinantes. Renove a mensalidade para assistir.' using errcode = '42501';
  end if;
  return query
    select v.id, v.title, v.description, v.category, v.youtube_id
    from public.video_lessons v where v.published
    order by v.position, v.created_at, v.id;
end;
$$;
revoke execute on function public.list_video_lessons_v1(uuid) from public, anon;
grant execute on function public.list_video_lessons_v1(uuid) to authenticated;
