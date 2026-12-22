-- Vitrine de trabalhos: cada profissional publica fotos dos seus trabalhos (Minha Conta) e o cliente vê no app.
-- Aditivo: tabela showcase_posts, bucket público "showcase" (arquivos "<org>/<profissional>/<arquivo>") e as funções *_showcase_*.
-- Quem publica: o dono/gestor (e a equipe BLS, no espelho do ADM) para qualquer profissional; o barbeiro da equipe, só para si.
-- Desfazer: 20261222120000_vitrine_trabalhos.down.sql
create table public.showcase_posts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  professional_id uuid not null,
  image_path text not null unique check (char_length(image_path) <= 200),
  caption text check (char_length(caption) <= 300),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (professional_id, organization_id) references public.professionals(id, organization_id) on delete cascade,
  check (split_part(image_path, '/', 1) = organization_id::text and split_part(image_path, '/', 2) = professional_id::text)
);
create index showcase_posts_professional_idx on public.showcase_posts (professional_id, created_at desc);
create index showcase_posts_organization_idx on public.showcase_posts (organization_id, created_at desc);
-- Sem política: leitura e escrita só pelas funções abaixo.
alter table public.showcase_posts enable row level security;
revoke all on public.showcase_posts from public, anon, authenticated;

create or replace function private.can_manage_showcase(p_organization_id uuid, p_professional_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.professionals p
    where p.id = p_professional_id and p.organization_id = p_organization_id
      and (private.can_manage_org(p_organization_id)
           or (p.active and p.user_id = auth.uid() and private.is_org_member(p_organization_id)))
  );
$$;
revoke execute on function private.can_manage_showcase(uuid, uuid) from public, anon;
grant execute on function private.can_manage_showcase(uuid, uuid) to authenticated;

create or replace function private.can_manage_showcase_file(p_object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.professionals p
    where p.organization_id::text = split_part(p_object_name, '/', 1)
      and p.id::text = split_part(p_object_name, '/', 2)
      and private.can_manage_showcase(p.organization_id, p.id)
  );
$$;
revoke execute on function private.can_manage_showcase_file(text) from public, anon;
grant execute on function private.can_manage_showcase_file(text) to authenticated;

-- O app reduz a foto antes de enviar; 3 MB é só o teto do servidor.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('showcase', 'showcase', true, 3145728, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy "Showcase upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'showcase' and private.can_manage_showcase_file(name));
-- O Storage só apaga o arquivo que a conta também consegue ler.
create policy "Showcase read own" on storage.objects for select to authenticated
  using (bucket_id = 'showcase' and private.can_manage_showcase_file(name));
create policy "Showcase delete" on storage.objects for delete to authenticated
  using (bucket_id = 'showcase' and private.can_manage_showcase_file(name));

-- Público: fotos da barbearia (ou de um profissional), mais novas primeiro. Segue a mesma regra de disponibilidade do catálogo.
create or replace function public.get_public_showcase_v1(
  p_organization_slug text, p_professional_id uuid default null, p_limit integer default 30, p_offset integer default 0)
returns table (id uuid, professional_id uuid, professional_name text, image_path text, caption text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.professional_id, p.display_name, s.image_path, s.caption, s.created_at
  from public.organizations o
  join public.showcase_posts s on s.organization_id = o.id
  join public.professionals p on p.id = s.professional_id and p.active
  where o.slug = lower(trim(p_organization_slug))
    and o.status = 'active' and o.segment = 'barber' and private.is_org_bookable(o.id)
    and (p_professional_id is null or s.professional_id = p_professional_id)
  order by s.created_at desc, s.id
  limit least(greatest(coalesce(p_limit, 30), 1), 60) offset greatest(coalesce(p_offset, 0), 0);
$$;
revoke execute on function public.get_public_showcase_v1(text, uuid, integer, integer) from public;
grant execute on function public.get_public_showcase_v1(text, uuid, integer, integer) to anon, authenticated;

create or replace function public.list_my_showcase_v1(p_organization_id uuid, p_professional_id uuid)
returns table (id uuid, image_path text, caption text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_manage_showcase(p_organization_id, p_professional_id) then raise exception 'Você não pode ver esta vitrine.'; end if;
  return query select s.id, s.image_path, s.caption, s.created_at from public.showcase_posts s
    where s.professional_id = p_professional_id order by s.created_at desc, s.id;
end $$;
revoke execute on function public.list_my_showcase_v1(uuid, uuid) from public, anon;
grant execute on function public.list_my_showcase_v1(uuid, uuid) to authenticated;

create or replace function public.add_showcase_post_v1(p_organization_id uuid, p_professional_id uuid, p_image_path text, p_caption text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_caption text := nullif(trim(p_caption), '');
begin
  if not private.can_manage_showcase(p_organization_id, p_professional_id) then raise exception 'Você não pode publicar nesta vitrine.'; end if;
  if char_length(v_caption) > 300 then raise exception 'A legenda precisa ter até 300 letras.'; end if;
  if split_part(p_image_path, '/', 1) is distinct from p_organization_id::text
     or split_part(p_image_path, '/', 2) is distinct from p_professional_id::text
     or not exists (select 1 from storage.objects f where f.bucket_id = 'showcase' and f.name = p_image_path) then
    raise exception 'Foto inválida. Envie de novo.';
  end if;
  -- Trava o profissional para o limite valer também com envios ao mesmo tempo.
  perform 1 from public.professionals p where p.id = p_professional_id for update;
  if (select count(*) from public.showcase_posts s where s.professional_id = p_professional_id) >= 100 then
    raise exception 'A vitrine tem até 100 fotos. Apague uma antiga para publicar outra.';
  end if;
  insert into public.showcase_posts (organization_id, professional_id, image_path, caption, created_by)
  values (p_organization_id, p_professional_id, p_image_path, v_caption, auth.uid()) returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.add_showcase_post_v1(uuid, uuid, text, text) from public, anon;
grant execute on function public.add_showcase_post_v1(uuid, uuid, text, text) to authenticated;

create or replace function public.update_showcase_caption_v1(p_post_id uuid, p_caption text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_caption text := nullif(trim(p_caption), '');
begin
  if char_length(v_caption) > 300 then raise exception 'A legenda precisa ter até 300 letras.'; end if;
  update public.showcase_posts s set caption = v_caption
   where s.id = p_post_id and private.can_manage_showcase(s.organization_id, s.professional_id);
  if not found then raise exception 'Foto não encontrada.'; end if;
end $$;
revoke execute on function public.update_showcase_caption_v1(uuid, text) from public, anon;
grant execute on function public.update_showcase_caption_v1(uuid, text) to authenticated;

create or replace function public.delete_showcase_post_v1(p_post_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.showcase_posts s
   where s.id = p_post_id and private.can_manage_showcase(s.organization_id, s.professional_id);
  if not found then raise exception 'Foto não encontrada.'; end if;
end $$;
revoke execute on function public.delete_showcase_post_v1(uuid) from public, anon;
grant execute on function public.delete_showcase_post_v1(uuid) to authenticated;
