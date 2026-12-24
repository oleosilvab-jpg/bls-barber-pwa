-- Volta a função anterior. Não apaga respostas: se já houver alguma nova gravada, para e avisa.
do $$ begin
  if exists (select 1 from public.visagismo v, jsonb_object_keys(v.diagnosis) k where k not in ('rosto', 'cabelo', 'barba', 'objetivo', 'recomendacao', 'observacoes')) then
    raise exception 'Há diagnósticos com respostas novas. Exporte antes de desfazer.';
  end if;
end $$;
alter table public.visagismo drop constraint visagismo_health_consent, drop column health_consent_at;
create or replace function public.save_visagismo_v1(
  p_organization_id uuid, p_comanda_id text, p_mgmt_client_id text, p_client_id uuid, p_attended_on date,
  p_professional_name text, p_diagnosis jsonb, p_photos jsonb default '{}'::jsonb, p_photo_consent boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_diag jsonb; v_new jsonb := jsonb_strip_nulls(coalesce(p_photos, '{}'::jsonb)); v_cur public.visagismo; v_photos jsonb;
begin
  if not private.is_org_manager(p_organization_id) then raise exception 'Só o dono ou gestor da barbearia pode registrar visagismo.'; end if;
  if p_client_id is not null and not exists (select 1 from public.clients c where c.id = p_client_id and c.organization_id = p_organization_id) then
    raise exception 'Cliente não encontrado nesta barbearia.';
  end if;
  if exists (select 1 from jsonb_each(coalesce(p_diagnosis, '{}'::jsonb)) e
             where e.key not in ('rosto', 'cabelo', 'barba', 'objetivo', 'recomendacao', 'observacoes')
                or jsonb_typeof(e.value) <> 'string' or length(e.value #>> '{}') > 1000) then
    raise exception 'Confira o diagnóstico: cada campo aceita até 1000 letras.';
  end if;
  select coalesce(jsonb_object_agg(e.key, trim(e.value)), '{}'::jsonb) into v_diag
    from jsonb_each_text(coalesce(p_diagnosis, '{}'::jsonb)) e where trim(e.value) <> '';
  if exists (select 1 from jsonb_object_keys(coalesce(p_photos, '{}'::jsonb)) k where k not in ('antes1', 'antes2', 'antes3', 'resultado'))
     or exists (select 1 from jsonb_each(v_new) e where jsonb_typeof(e.value) <> 'string'
                  or split_part(e.value #>> '{}', '/', 1) <> p_organization_id::text
                  or not exists (select 1 from storage.objects f where f.bucket_id = 'visagismo' and f.name = e.value #>> '{}')) then
    raise exception 'Foto inválida. Envie de novo.';
  end if;
  insert into public.visagismo (organization_id, comanda_id, mgmt_client_id, client_id, attended_on, created_by)
  values (p_organization_id, p_comanda_id, p_mgmt_client_id, p_client_id, p_attended_on, auth.uid())
  on conflict (organization_id, comanda_id) do nothing;
  select * into v_cur from public.visagismo where organization_id = p_organization_id and comanda_id = p_comanda_id for update;
  v_photos := jsonb_strip_nulls(v_cur.photos || coalesce(p_photos, '{}'::jsonb));
  if v_photos <> '{}'::jsonb and v_cur.photo_consent_at is null and not coalesce(p_photo_consent, false) then
    raise exception 'Confirme que o cliente autorizou guardar as fotos.';
  end if;
  update public.visagismo set mgmt_client_id = p_mgmt_client_id, client_id = p_client_id, attended_on = p_attended_on,
    professional_name = nullif(trim(p_professional_name), ''), diagnosis = v_diag, photos = v_photos, updated_at = now(),
    photo_consent_at = case when v_photos = '{}'::jsonb then null else coalesce(photo_consent_at, now()) end
  where id = v_cur.id returning id into v_id;
  return v_id;
end $$;
