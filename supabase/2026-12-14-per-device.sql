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

-- The existing one-active-request-per-song index becomes one per song *per device*, so two
-- devices can ask for the same song. Requests without a device (old app versions) still share
-- one slot ('' for NULL), as before.
create unique index if not exists jobs_active_video_device on jobs (coalesce(device_id, ''), video_id)
  where status in ('queued', 'processing', 'ready');
drop index if exists jobs_active_video;

-- 4) 기기별 곡·재생목록 수 (GET /api/devices용). PostgREST 1000행 제한을 피하려고 DB에서 센다.
-- security_invoker: 보기를 부르는 사람의 권한(RLS)이 기본 표와 똑같이 적용된다.
create or replace view library_device_counts with (security_invoker = true) as
select coalesce(t.device_id, p.device_id) as device_id,
       coalesce(t.n, 0)::int as tracks,
       coalesce(p.n, 0)::int as playlists
from (select device_id, count(*) as n from library_tracks group by device_id) t
full outer join (select device_id, count(*) as n from library_playlists group by device_id) p
  on p.device_id = t.device_id;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on library_device_counts from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on library_device_counts from authenticated;
  end if;
end $$;

-- 5) 기기 이어받기: 한 트랜잭션에서 끝낸다. 중간에 실패하면 아무것도 바뀌지 않는다.
-- cur(지금 기기)에 백업이 하나라도 있으면 거절한다(방금 이어받은 백업을 지우지 않도록).
-- 오류 메시지: has_backup(P0001) · no_target(P0002). 서버가 이 메시지로 409/404를 돌려준다.
create or replace function adopt_device(cur text, target text) returns text
language plpgsql security invoker as $$
declare
  adopted text;
begin
  -- Hold off backup writes until this transaction ends, so the "no backup yet" check below
  -- cannot be passed by a sync that commits in between.
  lock table library_tracks, library_playlists in share row exclusive mode;
  if exists (select 1 from library_tracks where device_id = cur)
     or exists (select 1 from library_playlists where device_id = cur) then
    raise exception 'has_backup' using errcode = 'P0001';
  end if;

  select name into adopted from devices where id = target for update;
  if not found then
    raise exception 'no_target' using errcode = 'P0002';
  end if;

  -- A song both devices are still waiting for: keep the request that is further along
  -- (ready > processing > queued; the target's on a tie) and drop the other, so a request the PC
  -- is already working on is not cancelled. One active request per song per device, see
  -- jobs_active_video_device; a dropped request's upload folder goes in the cleanup cron's sweep.
  delete from jobs j
  using jobs c, jobs t
  where c.device_id = cur and t.device_id = target and c.video_id = t.video_id
    and c.status in ('queued', 'processing', 'ready') and t.status in ('queued', 'processing', 'ready')
    and j.id = case
      when (case c.status when 'ready' then 3 when 'processing' then 2 else 1 end)
         > (case t.status when 'ready' then 3 when 'processing' then 2 else 1 end)
      then t.id else c.id end;
  update jobs set device_id = target where device_id = cur;
  update push_subscriptions set device_id = target where device_id = cur;
  delete from devices where id = cur;
  update devices set last_seen = now() where id = target;
  return adopted;
end $$;

do $$
begin
  -- 함수는 기본으로 PUBLIC에 실행 권한이 있어 anon/authenticated만 빼도 소용없다. PUBLIC에서 먼저 뺀다.
  revoke all on function adopt_device(text, text) from public;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function adopt_device(text, text) to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function adopt_device(text, text) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function adopt_device(text, text) from authenticated;
  end if;
end $$;

-- 6) 기기 복구 코드: 설치를 지우고 다시 깔아도 자기 기기 백업을 찾는 8자 코드 (표시는 XXXX-XXXX).
-- 헷갈리는 0·O·1·I·L을 뺀 31자. 다시 실행해도 안전하고, 행은 하나도 지우지 않는다.
create or replace function gen_device_code() returns text
language plpgsql volatile security invoker as $$
declare
  chars constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  result text;
begin
  loop
    result := '';
    for i in 1..8 loop
      result := result || substr(chars, 1 + floor(random() * length(chars))::int, 1);
    end loop;
    exit when not exists (select 1 from devices where code = result);
  end loop;
  return result;
end $$;

-- 먼저 비워 둘 수 있는 칸으로 더하고, 기존 행을 채운 뒤에 기본값·not null·unique를 건다.
alter table devices add column if not exists code text;
-- 행마다 따로 채운다: 한 문장으로 하면 같은 문장 안에서 먼저 만든 코드가 중복 검사에 보이지 않는다.
do $$
declare
  r record;
begin
  for r in select id from devices where code is null loop
    update devices set code = gen_device_code() where id = r.id;
  end loop;
end $$;
alter table devices alter column code set default gen_device_code();
alter table devices alter column code set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where contype = 'u' and conrelid = 'public.devices'::regclass and conname = 'devices_code_key'
  ) then
    alter table public.devices add constraint devices_code_key unique (code);
  end if;
end $$;

do $$
begin
  revoke all on function gen_device_code() from public;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function gen_device_code() to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function gen_device_code() from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function gen_device_code() from authenticated;
  end if;
end $$;

-- PostgREST가 새 열(code)과 함수를 바로 알도록 스키마 캐시를 다시 읽게 한다.
notify pgrst, 'reload schema';
