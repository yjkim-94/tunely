-- 기기별 보관함 분리. Supabase SQL 편집기에서 한 번 실행합니다(다시 실행해도 안전).

-- 1) 기기 목록
create table if not exists devices (
  id         text primary key,
  name       text not null default '',
  created_at timestamptz not null default now(),
  last_seen  timestamptz not null default now()
);
alter table devices enable row level security;

-- 2) 보관함 백업: 기기 번호 추가. 기존 행은 'legacy'로 남는다.
alter table library_tracks    add column if not exists device_id text not null default 'legacy';
alter table library_playlists add column if not exists device_id text not null default 'legacy';

-- 기존 기본 키를 이름과 상관없이 찾아 지우고 (device_id, ...)로 다시 건다.
do $$
declare
  r record;
begin
  for r in
    select c.conrelid::regclass as tbl, c.conname
    from pg_constraint c
    where c.contype = 'p'
      and c.conrelid in ('public.library_tracks'::regclass, 'public.library_playlists'::regclass)
      and not exists (
        select 1 from pg_attribute a
        where a.attrelid = c.conrelid and a.attnum = any (c.conkey) and a.attname = 'device_id'
      )
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;

  if not exists (
    select 1 from pg_constraint
    where contype = 'p' and conrelid = 'public.library_tracks'::regclass
  ) then
    alter table public.library_tracks add primary key (device_id, video_id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where contype = 'p' and conrelid = 'public.library_playlists'::regclass
  ) then
    alter table public.library_playlists add primary key (device_id, id);
  end if;
end $$;

-- 3) 대기열·푸시 알림: 기기 번호(NULL = 예전 요청/공용)
alter table jobs               add column if not exists device_id text;
alter table push_subscriptions add column if not exists device_id text;
create index if not exists jobs_device_id_idx on jobs (device_id);
