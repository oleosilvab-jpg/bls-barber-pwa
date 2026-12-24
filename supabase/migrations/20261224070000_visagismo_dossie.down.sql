-- Volta ao diagnóstico sem projeto nem dossiê. Não apaga nada preenchido: se já houver projeto ou foto nova, para e avisa.
do $$ begin
  if exists (select 1 from public.visagismo where project <> '{}'::jsonb or dossier_at is not null or image_choice_at is not null or photos ?| array['depois2', 'depois3', 'termo']) then
    raise exception 'Há projetos, dossiês ou escolhas de imagem gravados. Exporte antes de desfazer.';
  end if;
end $$;
drop function public.save_visagismo_v2(uuid, text, text, uuid, date, text, jsonb, jsonb, boolean, boolean, boolean);
drop function public.get_visagismo_dossier_v1(uuid), public.list_my_visagismos_v1(), public.release_visagismo_v1(uuid, uuid, boolean),
  public.get_visagismo_account_v1(uuid), public.finish_visagismo_v1(uuid), public.save_visagismo_project_v1(uuid, jsonb), public.list_visagismo_summary_v1(uuid, uuid);
create or replace function private.can_read_visagismo_file(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_manage_visagismo_file(p_name) or exists (
    select 1 from public.visagismo v
    where v.organization_id::text = split_part(p_name, '/', 1) and v.photos ->> 'resultado' = p_name
      and private.can_view_visagismo_summary(v.organization_id, private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id)));
$$;
create or replace function public.list_visagismo_summary_v1(p_organization_id uuid, p_client_id uuid default null)
returns table (id uuid, client_id uuid, client_name text, attended_on date, professional_name text, face_shape text, recommendation text, result_path text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.is_org_manager(p_organization_id)
          or (private.is_org_member(p_organization_id) and private.member_can(p_organization_id, 'view_visagismo'))) then
    raise exception 'Só a equipe autorizada da barbearia pode ver o visagismo.';
  end if;
  return query
    select v.id, c.id, c.name, v.attended_on, v.professional_name, v.diagnosis ->> 'rosto', v.diagnosis ->> 'recomendacao', v.photos ->> 'resultado'
    from public.visagismo v
    join public.clients c on c.id = private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id)
    where v.organization_id = p_organization_id and (p_client_id is null or c.id = p_client_id)
      and private.can_view_visagismo_summary(p_organization_id, c.id)
    order by v.attended_on desc, v.created_at desc limit 500;
end $$;
revoke execute on function public.list_visagismo_summary_v1(uuid, uuid) from public, anon;
grant execute on function public.list_visagismo_summary_v1(uuid, uuid) to authenticated;
drop function private.visagismo_account(uuid, uuid);
drop table private.visagismo_accounts;
alter table public.visagismo drop constraint visagismo_photo_consent, drop column project, drop column dossier_at, drop column allow_archive, drop column allow_promo, drop column image_choice_at,
  add constraint visagismo_check check (photos = '{}'::jsonb or photo_consent_at is not null);
