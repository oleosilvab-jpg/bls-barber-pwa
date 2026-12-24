-- Visagismo: diagnóstico completo (tipo de cabelo, gostos, imagem desejada, rotina, saúde capilar, investimento).
-- Aditivo: coluna nova para a autorização das respostas de saúde e a mesma save_visagismo_v1, que passa a aceitar as respostas novas.
-- Continua valendo para o app antigo. Quem acessa não muda: o resumo do barbeiro não mostra as respostas de saúde.
-- Desfazer: 20261224065000_visagismo_diagnostico.down.sql
-- Saúde é dado sensível: só fica guardada com a autorização do cliente. p_photo_consent cobre as fotos e estas respostas.
alter table public.visagismo add column health_consent_at timestamptz,
  add constraint visagismo_health_consent check (not (diagnosis ?| array['saude', 'saude_detalhes']) or health_consent_at is not null);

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
  if exists (select 1 from jsonb_each(coalesce(p_diagnosis, '{}'::jsonb)) e where not coalesce(case jsonb_typeof(e.value)
      when 'string' then length(e.value #>> '{}') <= 1000 and e.key in ('servico', 'rosto', 'cabelo', 'cabelo_tipo', 'cabelo_cor', 'cabelo_brancos', 'barba', 'barba_cor', 'barba_brancos', 'gosta', 'nao_gosta', 'objetivo', 'imagem',
        'atividade', 'arruma', 'tempo_arrumar', 'saude_detalhes', 'invest_tempo', 'invest_retorno', 'invest_dinheiro', 'recomendacao', 'observacoes')
      when 'array' then e.key in ('caracteristicas', 'vestimenta', 'usa', 'saude') and jsonb_array_length(e.value) <= 20
        and not exists (select 1 from jsonb_array_elements(e.value) x where jsonb_typeof(x.value) <> 'string' or length(x.value #>> '{}') > 60)
      else false end, false)) then
    raise exception 'Confira o diagnóstico: cada campo aceita até 1000 letras.';
  end if;
  select coalesce(jsonb_object_agg(e.key, case jsonb_typeof(e.value) when 'string' then to_jsonb(trim(e.value #>> '{}')) else e.value end), '{}'::jsonb) into v_diag
    from jsonb_each(coalesce(p_diagnosis, '{}'::jsonb)) e where e.value <> '[]'::jsonb and trim(e.value #>> '{}') <> '';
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
  if v_diag ?| array['saude', 'saude_detalhes'] and v_cur.health_consent_at is null and not coalesce(p_photo_consent, false) then
    raise exception 'Confirme que o cliente autorizou guardar as respostas de saúde.';
  end if;
  update public.visagismo set mgmt_client_id = p_mgmt_client_id, client_id = p_client_id, attended_on = p_attended_on,
    professional_name = nullif(trim(p_professional_name), ''), diagnosis = v_diag, photos = v_photos, updated_at = now(),
    photo_consent_at = case when v_photos = '{}'::jsonb then null else coalesce(photo_consent_at, now()) end,
    health_consent_at = case when v_diag ?| array['saude', 'saude_detalhes'] then coalesce(health_consent_at, now()) end
  where id = v_cur.id returning id into v_id;
  return v_id;
end $$;
