-- Visagismo como ferramenta: o dono ou gestor liga em Minha Conta. Desligado por padrão.
-- Aditivo: só uma coluna nova. O acesso segue o que app_settings já tem (a equipe lê, o gestor muda).
-- Desligar esconde a ferramenta; o que já foi registrado continua na ficha do cliente.
-- Desfazer: 20261224020000_visagismo_ferramenta.down.sql
alter table public.app_settings add column visagismo_enabled boolean not null default false;
