-- Avaliação do cliente depois da comanda (1 a 5 estrelas e comentário opcional), mostrada na vitrine do barbeiro.
-- Finalizar a comanda conclui o agendamento (status completed); a partir daí o cliente com conta no app vê o pedido de avaliação.
-- Uma avaliação por visita: serviços do mesmo dia com o mesmo profissional contam como uma só.
-- Aditiva: não altera agendamentos, comanda nem funções existentes. Desfazer: 20261222020000_avaliacoes.down.sql

create table if not exists public.appointment_reviews (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null,
  organization_id uuid not null,
  professional_id uuid not null,
  client_user_id uuid not null references auth.users (id) on delete cascade,
  visit_date date not null,
  rating smallint not null check (rating between 1 and 5),
  comment text check (comment is null or length(comment) between 1 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (appointment_id, organization_id) references public.appointments (id, organization_id) on delete cascade,
  foreign key (professional_id, organization_id) references public.professionals (id, organization_id) on delete cascade,
  unique (client_user_id, professional_id, visit_date)
);
create index if not exists appointment_reviews_public_idx on public.appointment_reviews (organization_id, professional_id, created_at desc);
create index if not exists appointment_reviews_appointment_idx on public.appointment_reviews (appointment_id);
-- Leitura e gravação só pelas funções abaixo.
alter table public.appointment_reviews enable row level security;
revoke all on public.appointment_reviews from public, anon, authenticated;

-- Visitas concluídas do cliente logado: as já avaliadas e as que ainda pode avaliar (até 30 dias depois de concluir).
create or replace function public.get_my_reviews_v1()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Entre na sua conta para avaliar.' using errcode = '42501'; end if;
  return (
    with visitas as (
      select a.organization_id, a.professional_id, (a.starts_at at time zone 'America/Sao_Paulo')::date as dia,
             array_agg(a.id order by a.starts_at, a.id) as ids, min(a.starts_at) as inicio,
             string_agg(s.name, ' + ' order by a.starts_at, a.id) as servicos,
             max(coalesce((select max(h.changed_at) from public.appointment_change_history h
                           where h.appointment_id = a.id and h.new_status = 'completed'), a.starts_at)) as concluida
      from public.clients c
      join public.appointments a on a.client_id = c.id and a.organization_id = c.organization_id
      join public.organizations o on o.id = a.organization_id and o.segment = 'barber'
      left join public.services s on s.id = a.service_id
      where c.auth_user_id = auth.uid() and a.status = 'completed'
        and not exists (select 1 from public.organization_members m
                        where m.organization_id = a.organization_id and m.user_id = auth.uid() and m.status = 'active')
      group by 1, 2, 3
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'appointment_ids', to_jsonb(v.ids), 'organization_name', o.name, 'professional_name', p.display_name,
             'service_name', v.servicos, 'starts_at', v.inicio, 'rating', r.rating, 'comment', r.comment)
             order by v.inicio desc), '[]'::jsonb)
    from visitas v
    join public.organizations o on o.id = v.organization_id
    join public.professionals p on p.id = v.professional_id
    left join public.appointment_reviews r
      on r.client_user_id = auth.uid() and r.professional_id = v.professional_id and r.visit_date = v.dia
    where r.id is not null or v.concluida > now() - interval '30 days'
  );
end;
$$;

-- Envia ou altera a avaliação de uma visita concluída do próprio cliente.
create or replace function public.submit_review_v1(p_appointment_id uuid, p_rating integer, p_comment text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_a public.appointments%rowtype;
  v_comment text := nullif(trim(coalesce(p_comment, '')), '');
begin
  if auth.uid() is null then raise exception 'Entre na sua conta para avaliar.' using errcode = '42501'; end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'Escolha de 1 a 5 estrelas.' using errcode = '22023'; end if;
  if length(v_comment) > 500 then raise exception 'O comentário pode ter até 500 letras.' using errcode = '22023'; end if;
  -- As mesmas regras da lista: visita própria, concluída, dentro do prazo e fora da própria equipe.
  if not exists (select 1 from jsonb_array_elements(public.get_my_reviews_v1()) x
                 where x -> 'appointment_ids' ? p_appointment_id::text) then
    raise exception 'Este atendimento não está disponível para avaliação.' using errcode = '42501';
  end if;
  select * into v_a from public.appointments where id = p_appointment_id;
  insert into public.appointment_reviews (appointment_id, organization_id, professional_id, client_user_id, visit_date, rating, comment)
  values (v_a.id, v_a.organization_id, v_a.professional_id, auth.uid(), (v_a.starts_at at time zone 'America/Sao_Paulo')::date, p_rating, v_comment)
  on conflict (client_user_id, professional_id, visit_date)
  do update set appointment_id = excluded.appointment_id, rating = excluded.rating, comment = excluded.comment, updated_at = now();
end;
$$;

-- Avaliações públicas de uma barbearia ou de um profissional. Do cliente, só o primeiro nome aparece.
create or replace function public.get_public_reviews_v1(p_organization_slug text, p_professional_id uuid default null,
  p_limit integer default 10, p_offset integer default 0)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with todas as (
    select r.id, r.rating, r.comment, r.created_at, p.display_name, s.name as servico,
           split_part(trim(c.name), ' ', 1) as autor
    from public.organizations o
    join public.appointment_reviews r on r.organization_id = o.id
    join public.appointments a on a.id = r.appointment_id and a.status = 'completed'
    join public.professionals p on p.id = r.professional_id
    join public.clients c on c.id = a.client_id
    left join public.services s on s.id = a.service_id
    where o.slug = lower(trim(p_organization_slug)) and o.status = 'active' and o.segment = 'barber'
      and private.is_org_bookable(o.id)
      and (p_professional_id is null or r.professional_id = p_professional_id)
  )
  select jsonb_build_object(
    'count', (select count(*) from todas),
    'average', (select round(avg(rating), 1) from todas),
    'reviews', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'rating', t.rating, 'comment', t.comment, 'author', t.autor,
               'professional_name', t.display_name, 'service_name', t.servico, 'created_at', t.created_at)
               order by t.created_at desc, t.id)
      from (select * from todas order by created_at desc, id
            limit least(greatest(coalesce(p_limit, 10), 1), 50) offset greatest(coalesce(p_offset, 0), 0)) t
    ), '[]'::jsonb));
$$;

revoke execute on function public.get_my_reviews_v1(), public.submit_review_v1(uuid, integer, text),
  public.get_public_reviews_v1(text, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.get_my_reviews_v1(), public.submit_review_v1(uuid, integer, text) to authenticated;
grant execute on function public.get_public_reviews_v1(text, uuid, integer, integer) to anon, authenticated;
