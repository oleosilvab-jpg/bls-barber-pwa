-- Equipe na página da barbearia: foto e texto de apresentação de cada barbeiro, no catálogo público.
-- O arquivo da foto fica no bucket "showcase", na pasta do próprio barbeiro, com as mesmas permissões da vitrine.
-- Quem edita: o dono/gestor, para qualquer barbeiro; o barbeiro da equipe, só o próprio (private.can_manage_showcase).
-- Desfazer: 20261222023330_perfil_do_barbeiro.down.sql
alter table public.professionals
  add column if not exists photo_path text check (char_length(photo_path) <= 200),
  add column if not exists bio text check (char_length(bio) <= 200);

create or replace function public.set_professional_bio_v1(p_professional_id uuid, p_bio text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_bio text := nullif(trim(p_bio), '');
begin
  if char_length(v_bio) > 200 then raise exception 'O texto precisa ter até 200 letras.'; end if;
  update public.professionals p set bio = v_bio, updated_at = now()
   where p.id = p_professional_id and private.can_manage_showcase(p.organization_id, p.id);
  if not found then raise exception 'Você não pode editar este barbeiro.'; end if;
end $$;
revoke execute on function public.set_professional_bio_v1(uuid, text) from public, anon;
grant execute on function public.set_professional_bio_v1(uuid, text) to authenticated;

create or replace function public.set_professional_photo_v1(p_professional_id uuid, p_photo_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select p.organization_id into v_org from public.professionals p
   where p.id = p_professional_id and private.can_manage_showcase(p.organization_id, p.id);
  if not found then raise exception 'Você não pode editar este barbeiro.'; end if;
  if p_photo_path is not null and (
       split_part(p_photo_path, '/', 1) <> v_org::text
       or split_part(p_photo_path, '/', 2) <> p_professional_id::text
       or not exists (select 1 from storage.objects f where f.bucket_id = 'showcase' and f.name = p_photo_path)) then
    raise exception 'Foto inválida. Envie de novo.';
  end if;
  update public.professionals p set photo_path = p_photo_path, updated_at = now() where p.id = p_professional_id;
end $$;
revoke execute on function public.set_professional_photo_v1(uuid, text) from public, anon;
grant execute on function public.set_professional_photo_v1(uuid, text) to authenticated;

do $$
declare
  v_def text := pg_get_functiondef('public.get_public_booking_catalog(text)'::regprocedure);
  v_old text := $x$'professional_type', p.professional_type$x$;
begin
  if position($x$'photo_path', p.photo_path$x$ in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) then raise exception 'Trecho não encontrado: %', v_old; end if;
  execute replace(v_def, v_old, v_old || $x$,
        'photo_path', p.photo_path, 'bio', p.bio$x$);
end $$;
