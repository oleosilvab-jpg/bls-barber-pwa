-- Impressão digital do schema (rodar em produção e no local; os resultados precisam ser iguais).
with f as (select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' k,
                  md5(pg_get_functiondef(p.oid)) h, md5(coalesce(p.proacl::text,'')) acl
           from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prokind='f'),
pol as (select schemaname||'.'||tablename||'.'||policyname k, md5(concat_ws('|',permissive,roles::text,cmd,qual,with_check)) h from pg_policies where schemaname in ('public','private')),
con as (select conrelid::regclass::text||'.'||conname k, md5(pg_get_constraintdef(c.oid)) h from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname in ('public','private')),
idx as (select indexrelid::regclass::text k, md5(pg_get_indexdef(indexrelid)) h from pg_index i join pg_class c on c.oid=i.indrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','private')),
col as (select table_schema||'.'||table_name k, md5(string_agg(column_name||':'||data_type||':'||coalesce(column_default,'')||':'||is_nullable, ',' order by ordinal_position)) h from information_schema.columns where table_schema in ('public','private') group by 1),
tg as (select c.relname||'.'||t.tgname k, md5(pg_get_triggerdef(t.oid)) h from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','private','auth')),
gr as (select table_schema||'.'||table_name||'.'||grantee k, md5(string_agg(privilege_type, ',' order by privilege_type)) h from information_schema.role_table_grants where table_schema in ('public','private') and grantee in ('anon','authenticated') group by 1),
cg as (select table_schema||'.'||table_name||'.'||grantee k, md5(string_agg(column_name||privilege_type, ',' order by column_name, privilege_type)) h from information_schema.column_privileges where table_schema in ('public','private') and grantee in ('anon','authenticated') group by 1)
select 'functions' kind, count(*) n, md5(string_agg(k||h, ',' order by k)) digest from f
union all select 'function_acl', count(*), md5(string_agg(k||acl, ',' order by k)) from f
union all select 'policies', count(*), md5(string_agg(k||h, ',' order by k)) from pol
union all select 'constraints', count(*), md5(string_agg(k||h, ',' order by k)) from con
union all select 'indexes', count(*), md5(string_agg(k||h, ',' order by k)) from idx
union all select 'columns', count(*), md5(string_agg(k||h, ',' order by k)) from col
union all select 'triggers', count(*), md5(string_agg(k||h, ',' order by k)) from tg
union all select 'table_grants', count(*), md5(string_agg(k||h, ',' order by k)) from gr
union all select 'column_grants', count(*), md5(string_agg(k||h, ',' order by k)) from cg
order by 1;
