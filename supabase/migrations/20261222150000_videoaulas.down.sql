-- Desfaz 20261222150000_videoaulas.sql. Apaga também as aulas cadastradas.
drop function if exists public.list_video_lessons_v1(uuid);
drop table if exists public.video_lessons;
drop function if exists private.video_lessons_touch();
