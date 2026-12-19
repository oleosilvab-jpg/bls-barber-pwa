-- Desfaz: devolve a barbearia ao oleosilvab@gmail.com.
-- (original) Pedido da Talita (cartão de decisão em 18/12): a barbearia Leo Silva passa para a conta oleosilvab3@gmail.com.
-- O oleosilvab@gmail.com continua como admin BLS (allowlist), sem vínculo com a barbearia. Nada é apagado.
do $$
declare v_org uuid; v_new uuid; v_old uuid;
begin
  select id into v_org from public.organizations where slug = 'bls-barber-pro-leo-silva';
  select id into v_new from auth.users where lower(email) = 'oleosilvab@gmail.com';
  select id into v_old from auth.users where lower(email) = 'oleosilvab3@gmail.com';
  if v_org is null or v_new is null or v_old is null then raise exception 'Barbearia ou contas não encontradas.'; end if;
  update public.organization_members set user_id = v_new, joined_at = now()
   where organization_id = v_org and user_id = v_old and role = 'owner';
  if not found then raise exception 'Vínculo de dono não encontrado.'; end if;
  update public.professionals set user_id = v_new, updated_at = now()
   where organization_id = v_org and user_id = v_old;
  update public.organizations set owner_email = 'oleosilvab@gmail.com', updated_at = now() where id = v_org;
end $$;

