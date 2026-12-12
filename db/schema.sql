-- ============================================================================
-- Badya University · The Missing Masterpiece — full database schema (Neon Postgres)
--
-- Run once in the Neon SQL Editor of a FRESH database (see START-HERE.md).
-- Every statement is idempotent: re-running the file is safe.
--
-- Mirrors the original Arkan Plaza hunt rules one-for-one:
--   18 stops · 2 acts · 5 crews · three dare difficulties · one Double token
--   per crew · Nice List creativity bonuses · three secret missions ·
--   Elf-Workshop-style bonus round after 12 stops · finish-order bonuses.
--
-- ALL scoring and review transitions are enforced by triggers, exactly like
-- the original build. The browser talks to Vercel Functions (see api/), which
-- hold the database URL. Nothing secret is exposed to players.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Core tables
-- ---------------------------------------------------------------------------
create table if not exists public.teams (
  id text primary key,
  name text not null,
  color text not null default '#1f4e79',
  mascot text not null default '',
  god text not null default '',          -- "art mentor" for the crew
  chant text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  team_id text not null references public.teams(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists players_team_idx on public.players (team_id);

create table if not exists public.settings (
  key text primary key,
  value text not null
);

create table if not exists public.art_stops (
  team_id text not null references public.teams(id) on delete cascade,
  stop_number integer not null check (stop_number between 1 and 18),
  riddle_solved boolean not null default false,
  dare_done boolean not null default false,
  attempts integer not null default 0,
  lat double precision,
  lng double precision,
  solved_at timestamptz,
  completed_at timestamptz,
  media_url text,
  media_type text,
  host_status text,
  host_comment text,
  submitted_at timestamptz,
  dare_rejections integer not null default 0 check (dare_rejections between 0 and 3),
  creativity_points integer not null default 0 check (creativity_points between 0 and 3),
  dare_level integer not null default 1 check (dare_level between 1 and 3),
  dare_choice_locked boolean not null default false,
  dare_legacy boolean not null default false,
  primary key (team_id, stop_number)
);

create table if not exists public.score_events (
  id uuid primary key default gen_random_uuid(),
  team_id text not null references public.teams(id) on delete cascade,
  stop_number integer check (stop_number between 1 and 18),
  points integer not null default 0,
  description text,
  created_at timestamptz not null default now()
);
create index if not exists score_events_created_idx on public.score_events (created_at desc);

create table if not exists public.game_meta (
  team_id text primary key references public.teams(id) on delete cascade,
  free_hints_left integer not null default 1,
  gauntlet_card integer,
  gauntlet_done boolean not null default false,
  gauntlet_ms integer,
  finished boolean not null default false,
  updated_at timestamptz not null default now(),
  double_stop integer check (double_stop between 1 and 18)
);

create table if not exists public.finishes (
  finish_order serial primary key,
  team_id text not null unique references public.teams(id) on delete cascade,
  finished_at timestamptz not null default now()
);

-- Secret missions (identical rules to the original "Christmas missions").
create table if not exists public.secret_missions (
  team_id text not null references public.teams(id) on delete cascade,
  mission_id integer not null check (mission_id between 1 and 3),
  host_status text not null default 'pending',
  dare_rejections integer not null default 0 check (dare_rejections between 0 and 3),
  media_url text not null,
  media_type text not null check (media_type in ('image','video')),
  host_comment text,
  submitted_at timestamptz not null default clock_timestamp(),
  primary key(team_id,mission_id)
);

-- Host video requests ("The Curator's Broadcast") + crew responses.
create table if not exists public.host_broadcasts (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 120),
  instructions text not null check (length(trim(instructions)) between 1 and 3000),
  video_url text not null check (video_url like 'https://%'),
  points integer not null default 10 check (points between 1 and 100),
  duration_seconds integer check (duration_seconds between 60 and 3600),
  state text not null default 'draft' check (state in ('draft','active','ended')),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  deadline_at timestamptz,
  ended_at timestamptz,
  check ((state='draft' and started_at is null and deadline_at is null and ended_at is null)
      or (state='active' and started_at is not null and ended_at is null)
      or (state='ended' and started_at is not null and ended_at>=started_at))
);
create unique index if not exists one_live_host_broadcast on public.host_broadcasts(state) where state='active';

create table if not exists public.broadcast_responses (
  broadcast_id uuid not null references public.host_broadcasts(id) on delete cascade,
  team_id text not null references public.teams(id) on delete cascade,
  host_status text not null default 'pending' check (host_status in ('pending','approved','denied','failed','declined')),
  dare_rejections integer not null default 0 check (dare_rejections between 0 and 3),
  media_url text,
  media_type text check (media_type in ('image','video')),
  host_comment text,
  submitted_at timestamptz not null default clock_timestamp(),
  primary key(broadcast_id,team_id)
);

alter table public.score_events add column if not exists broadcast_id uuid;
create unique index if not exists one_broadcast_award_per_team on public.score_events(broadcast_id,team_id) where broadcast_id is not null;

-- ---------------------------------------------------------------------------
-- Presentation seeds
-- ---------------------------------------------------------------------------
-- Badya University crews (art movements). Stable ids preserve saved progress,
-- proof URLs and scores even if names or colours change later.
insert into public.teams (id, name, color, mascot, god, chant) values
  ('sapphire_scarabs', 'Azure Frescoes',   '#1f4e79', '🎨 Palette',   'The Fresco Master',  'Blue on blue, pigment true — Azure Frescoes, we paint you!'),
  ('crimson_cobras',   'Crimson Impastos', '#a93240', '🖌️ Brush',     'The Impasto Rebel',  'Thick paint, thicker pride — Crimson Impastos, brush aside!'),
  ('emerald_ibises',   'Verdant Sculptors','#246347', '🗿 Chisel',    'The Bronze Founder', 'Stone and bronze, form and line — Verdant Sculptors, divine!'),
  ('golden_jackals',   'Golden Mosaics',   '#94701d', '🔶 Tessera',   'The Gold Leaf Guild','Tesserae shine, gold leaves glow — Golden Mosaics, steal the show!'),
  ('violet_vultures',  'Violet Impressionists', '#7d3c98', '🎭 Beret', 'The Light Chaser',   'Light and haze, a violet blur — Violet Impressionists, we were here!')
on conflict (id) do update set name=excluded.name, color=excluded.color, mascot=excluded.mascot, god=excluded.god, chant=excluded.chant;

-- Host PIN (used by join.html + game.html). Default PIN: palette
insert into public.settings (key, value) values
  ('roster_locked', 'false'),
  ('host_pin_sha256', encode(sha256('palette'::bytea), 'hex'))
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Stop review guard: same transition rules as the original hunt
-- ---------------------------------------------------------------------------
create or replace function public.guard_art_dare() returns trigger language plpgsql set search_path=public as $$
begin
  if TG_OP='INSERT' then
    if coalesce(NEW.host_status,'')<>'' or NEW.dare_done or NEW.dare_rejections<>0 or NEW.creativity_points<>0
       or NEW.dare_choice_locked or NEW.dare_legacy then
      raise exception 'Create an unsolved stop before submitting proof';
    end if;
    return NEW;
  end if;
  if NEW.team_id<>OLD.team_id or NEW.stop_number<>OLD.stop_number then raise exception 'Stop identity cannot change'; end if;
  NEW.dare_rejections:=OLD.dare_rejections;
  if OLD.host_status in ('approved','failed') then
    if NEW is distinct from OLD then raise exception 'This dare is closed'; end if;
    return NEW;
  end if;
  if NEW.host_status='pending' then
    if OLD.host_status='pending' then raise exception 'Proof is already awaiting review'; end if;
    if not NEW.riddle_solved or OLD.dare_rejections>=3 or nullif(NEW.media_url,'') is null or NEW.media_type not in ('image','video') then
      raise exception 'Solve the riddle and submit valid proof while attempts remain';
    end if;
    NEW.submitted_at:=clock_timestamp(); NEW.host_comment:=null; NEW.creativity_points:=0; NEW.dare_done:=false;
  elsif NEW.host_status in ('approved','denied') then
    if OLD.host_status is distinct from 'pending' then raise exception 'Only pending proof can be reviewed'; end if;
    if NEW.media_url is distinct from OLD.media_url or NEW.media_type is distinct from OLD.media_type then raise exception 'Review the submitted proof, not replacement media'; end if;
    if NEW.host_status='denied' then
      if nullif(trim(NEW.host_comment),'') is null then raise exception 'Explain the rejection to the team'; end if;
      NEW.dare_rejections:=OLD.dare_rejections+1;
      NEW.creativity_points:=0; NEW.dare_done:=false;
      if NEW.dare_rejections>=3 then NEW.host_status:='failed'; NEW.completed_at:=now(); end if;
    else
      NEW.dare_done:=true; NEW.completed_at:=now();
      if NEW.creativity_points not between 0 and 3 or (NEW.stop_number not in (2,8,14) and NEW.creativity_points<>0) then raise exception 'Nice List bonuses apply only at venues 2, 8 and 14'; end if;
    end if;
  else
    if NEW.host_status is distinct from OLD.host_status or NEW.dare_done or NEW.creativity_points<>OLD.creativity_points then raise exception 'Invalid dare transition'; end if;
  end if;
  return NEW;
end $$;
drop trigger if exists art_dare_guard on public.art_stops;
create trigger art_dare_guard before insert or update on public.art_stops for each row execute function public.guard_art_dare();

create or replace function public.guard_art_dare_level() returns trigger language plpgsql set search_path=public as $$
begin
  if TG_OP='INSERT' then
    NEW.dare_choice_locked:=false; NEW.dare_legacy:=false;
    return NEW;
  end if;
  if NEW.dare_legacy is distinct from OLD.dare_legacy then raise exception 'Legacy dare identity cannot change'; end if;
  if OLD.dare_choice_locked and NEW.dare_level<>OLD.dare_level then raise exception 'Your dare choice is locked for all three attempts'; end if;
  NEW.dare_choice_locked:=OLD.dare_choice_locked;
  if NEW.host_status='pending' and OLD.host_status is distinct from 'pending' then
    if not OLD.dare_legacy and NEW.media_type is distinct from 'video' then raise exception 'Submit a video showing the performance checklist'; end if;
    NEW.dare_choice_locked:=true;
  end if;
  return NEW;
end $$;
drop trigger if exists art_level_guard on public.art_stops;
create trigger art_level_guard before insert or update on public.art_stops for each row execute function public.guard_art_dare_level();

-- One approved-dare award per stop, even if an old cached tab tries to award again.
create unique index if not exists one_approved_art_dare_award on public.score_events(team_id,stop_number)
  where description = 'Stop '||stop_number||' dare approved';

-- Score approval, Double and Nice List bonuses in the same transaction as review.
create or replace function public.score_art_dare() returns trigger language plpgsql set search_path=public as $$
declare pts integer;
begin
  if NEW.host_status='approved' and OLD.host_status='pending' then
    pts:=(case when NEW.stop_number<=12 then 5 else 8 end)+((NEW.dare_level-1)*5);
    insert into public.score_events(team_id,stop_number,points,description) values(NEW.team_id,NEW.stop_number,pts,'Stop '||NEW.stop_number||' dare approved');
    if exists(select 1 from public.game_meta where team_id=NEW.team_id and double_stop=NEW.stop_number) then
      insert into public.score_events(team_id,stop_number,points,description) values(NEW.team_id,NEW.stop_number,pts,'Curator''s Golden Double — dare points only');
    end if;
    if NEW.creativity_points>0 then
      insert into public.score_events(team_id,stop_number,points,description) values(NEW.team_id,NEW.stop_number,NEW.creativity_points,'Gallery Wall creativity bonus');
    end if;
  end if;
  return NEW;
end $$;
drop trigger if exists art_dare_score on public.art_stops;
create trigger art_dare_score after update on public.art_stops for each row execute function public.score_art_dare();

-- The one Golden Double token per crew.
create or replace function public.reserve_art_double(p_team text,p_stop integer) returns void language plpgsql set search_path=public as $$
declare chosen integer;
begin
  perform pg_advisory_xact_lock(hashtext('art-double-'||p_team));
  select double_stop into chosen from public.game_meta where team_id=p_team for update;
  if not found then raise exception 'Choose your crew first'; end if;
  if chosen is not null then raise exception 'Your Double token has already been used'; end if;
  if p_stop not between 1 and 18 or p_stop is null then raise exception 'Invalid stop'; end if;
  if not exists(select 1 from public.settings where key='hunt_started_at' and value<>'') then raise exception 'Wait for the host to start'; end if;
  if exists(select 1 from public.game_meta where team_id=p_team and finished) then raise exception 'Your hunt is finished'; end if;
  if exists(select 1 from public.art_stops where team_id=p_team and stop_number=p_stop and riddle_solved) then raise exception 'Choose Double before revealing the dare'; end if;
  update public.game_meta set double_stop=p_stop,updated_at=now() where team_id=p_team;
end $$;
create or replace function public.lock_double_on_reveal() returns trigger language plpgsql set search_path=public as $$
begin
  if NEW.riddle_solved and not OLD.riddle_solved then perform pg_advisory_xact_lock(hashtext('art-double-'||NEW.team_id)); end if;
  return NEW;
end $$;
drop trigger if exists art_double_reveal_lock on public.art_stops;
create trigger art_double_reveal_lock before update on public.art_stops for each row execute function public.lock_double_on_reveal();
create or replace function public.guard_art_double() returns trigger language plpgsql set search_path=public as $$
begin
  if OLD.double_stop is not null and NEW.double_stop is distinct from OLD.double_stop then raise exception 'Double token cannot be moved or refunded'; end if;
  if OLD.double_stop is null and NEW.double_stop is not null then
    perform pg_advisory_xact_lock(hashtext('art-double-'||NEW.team_id));
    if exists(select 1 from public.art_stops where team_id=NEW.team_id and stop_number=NEW.double_stop and riddle_solved) then raise exception 'Choose Double before revealing the dare'; end if;
  end if;
  return NEW;
end $$;
drop trigger if exists art_double_guard on public.game_meta;
create trigger art_double_guard before update on public.game_meta for each row execute function public.guard_art_double();

-- Secret missions: one original attempt + two retries, +3 once on approval.
create or replace function public.guard_secret_mission() returns trigger language plpgsql set search_path=public as $$
begin
  if TG_OP='INSERT' then
    if NEW.host_status<>'pending' or NEW.dare_rejections<>0 then raise exception 'Submit a mission for host review first'; end if;
  else
    if NEW.team_id<>OLD.team_id or NEW.mission_id<>OLD.mission_id then raise exception 'Mission identity cannot change'; end if;
    if OLD.host_status in ('approved','failed') then raise exception 'This mission is closed'; end if;
    NEW.dare_rejections:=OLD.dare_rejections;
    if NEW.host_status='pending' and OLD.host_status='denied' then
      NEW.host_comment:=null; NEW.submitted_at:=clock_timestamp();
    elsif OLD.host_status='pending' and NEW.host_status in ('approved','denied') then
      if NEW.media_url is distinct from OLD.media_url or NEW.media_type is distinct from OLD.media_type then raise exception 'Review the submitted mission proof'; end if;
      if NEW.host_status='denied' then
        if nullif(trim(NEW.host_comment),'') is null then raise exception 'Explain the rejection'; end if;
        NEW.dare_rejections:=OLD.dare_rejections+1;
        if NEW.dare_rejections>=3 then NEW.host_status:='failed'; end if;
      end if;
    else raise exception 'Mission is awaiting review or closed'; end if;
  end if;
  if NEW.host_status='pending' then
    if nullif(NEW.media_url,'') is null then raise exception 'Upload mission proof'; end if;
    if not exists(select 1 from public.settings where key='hunt_started_at' and value<>'') then raise exception 'Wait for the start'; end if;
    if exists(select 1 from public.finishes where team_id=NEW.team_id) then raise exception 'Submit missions before finishing'; end if;
  end if;
  return NEW;
end $$;
drop trigger if exists secret_mission_guard on public.secret_missions;
create trigger secret_mission_guard before insert or update on public.secret_missions for each row execute function public.guard_secret_mission();
create or replace function public.score_secret_mission() returns trigger language plpgsql set search_path=public as $$
begin
  if NEW.host_status='approved' and OLD.host_status='pending' then
    insert into public.score_events(team_id,points,description) values(NEW.team_id,3,'Secret mission '||NEW.mission_id||' approved');
  end if;
  return NEW;
end $$;
drop trigger if exists secret_mission_score on public.secret_missions;
create trigger secret_mission_score after update on public.secret_missions for each row execute function public.score_secret_mission();
-- Full-game reset clears missions too, without touching the roster.
create or replace function public.reset_secret_missions() returns trigger language plpgsql set search_path=public as $$
begin delete from public.secret_missions where team_id=OLD.team_id; return OLD; end $$;
drop trigger if exists secret_mission_reset on public.game_meta;
create trigger secret_mission_reset after delete on public.game_meta for each row execute function public.reset_secret_missions();

-- ---------------------------------------------------------------------------
-- Host broadcasts and the server-enforced pause
-- ---------------------------------------------------------------------------
create or replace function public.broadcast_is_open(b public.host_broadcasts) returns boolean language sql stable set search_path=public as $$
 select b.state='active' and b.started_at<=clock_timestamp() and (b.deadline_at is null or b.deadline_at>clock_timestamp());
$$;
create or replace function public.require_unpaused_hunt() returns void language plpgsql set search_path=public as $$
begin
 perform pg_advisory_xact_lock_shared(hashtext('art-host-broadcast'));
 if exists(select 1 from public.host_broadcasts b where public.broadcast_is_open(b)) then
  raise exception 'The Curator''s Broadcast is active. Normal play resumes when the host ends it or the deadline passes.';
 end if;
end $$;
create or replace function public.guard_host_broadcast() returns trigger language plpgsql set search_path=public as $$
begin
 perform pg_advisory_xact_lock(hashtext('art-host-broadcast'));
 if TG_OP='INSERT' then
  if NEW.state<>'draft' then raise exception 'Prepare a draft before broadcasting'; end if;
  return NEW;
 end if;
 if NEW.id<>OLD.id or NEW.created_at<>OLD.created_at then raise exception 'Broadcast identity cannot change'; end if;
 if OLD.state<>'draft' and (NEW.title<>OLD.title or NEW.instructions<>OLD.instructions or NEW.video_url<>OLD.video_url or NEW.points<>OLD.points or NEW.duration_seconds is distinct from OLD.duration_seconds) then
  raise exception 'A launched request and its points are fixed for every crew';
 end if;
 if OLD.state='draft' and NEW.state='active' then
  if not exists(select 1 from public.settings where key='hunt_started_at' and value<>'') then raise exception 'Start the hunt before broadcasting'; end if;
  if exists(select 1 from public.host_broadcasts b where b.id<>NEW.id and public.broadcast_is_open(b)) then raise exception 'End the current broadcast first'; end if;
  NEW.started_at:=clock_timestamp(); NEW.ended_at:=null;
  NEW.deadline_at:=case when NEW.duration_seconds is null then null else NEW.started_at+make_interval(secs=>NEW.duration_seconds) end;
 elsif OLD.state='active' and NEW.state='ended' then
  NEW.started_at:=OLD.started_at; NEW.deadline_at:=OLD.deadline_at;
  NEW.ended_at:=least(clock_timestamp(),coalesce(OLD.deadline_at,clock_timestamp()));
 elsif NEW.state=OLD.state then
  NEW.started_at:=OLD.started_at; NEW.deadline_at:=OLD.deadline_at; NEW.ended_at:=OLD.ended_at;
 else raise exception 'Invalid broadcast lifecycle';
 end if;
 return NEW;
end $$;
drop trigger if exists host_broadcast_guard on public.host_broadcasts;
create trigger host_broadcast_guard before insert or update on public.host_broadcasts for each row execute function public.guard_host_broadcast();
create or replace function public.start_host_broadcast(p_id uuid) returns void language plpgsql set search_path=public as $$
begin
 perform pg_advisory_xact_lock(hashtext('art-host-broadcast'));
 update public.host_broadcasts set state='ended' where state='active' and deadline_at<=clock_timestamp();
 update public.host_broadcasts set state='active' where id=p_id and state='draft';
 if not found then raise exception 'This draft was already launched or removed'; end if;
end $$;
create or replace function public.end_host_broadcast(p_id uuid) returns void language plpgsql set search_path=public as $$
begin
 perform pg_advisory_xact_lock(hashtext('art-host-broadcast'));
 update public.host_broadcasts set state='ended' where id=p_id and state='active';
end $$;
create or replace function public.guard_broadcast_response() returns trigger language plpgsql set search_path=public as $$
declare b public.host_broadcasts; needs_open boolean;
begin
 perform pg_advisory_xact_lock_shared(hashtext('art-host-broadcast'));
 select * into b from public.host_broadcasts where id=NEW.broadcast_id;
 if not found then raise exception 'Broadcast not found'; end if;
 needs_open:=false;
 if TG_OP='INSERT' then
  if NEW.host_status not in ('pending','declined') or NEW.dare_rejections<>0 then raise exception 'Submit proof for review or decline without penalty'; end if;
  needs_open:=true; NEW.host_comment:=null; NEW.submitted_at:=clock_timestamp();
 else
  if NEW.broadcast_id<>OLD.broadcast_id or NEW.team_id<>OLD.team_id then raise exception 'Response identity cannot change'; end if;
  NEW.dare_rejections:=OLD.dare_rejections;
  if OLD.host_status in ('approved','failed','declined') then raise exception 'This crew''s response is closed'; end if;
  if OLD.host_status='denied' and NEW.host_status in ('pending','declined') then
   needs_open:=true; NEW.host_comment:=null; NEW.submitted_at:=clock_timestamp();
  elsif OLD.host_status='pending' and NEW.host_status in ('approved','denied') then
   if NEW.media_url is distinct from OLD.media_url or NEW.media_type is distinct from OLD.media_type then raise exception 'Review the actual submitted proof'; end if;
   NEW.submitted_at:=OLD.submitted_at;
   if NEW.host_status='denied' then
    if nullif(trim(NEW.host_comment),'') is null then raise exception 'Add feedback before rejecting'; end if;
    NEW.dare_rejections:=OLD.dare_rejections+1;
    if NEW.dare_rejections>=3 then NEW.host_status:='failed'; end if;
   end if;
  else raise exception 'Response is already waiting for review or closed'; end if;
 end if;
 if needs_open and not public.broadcast_is_open(b) then raise exception 'This broadcast has ended; new submissions and retries are closed'; end if;
 if NEW.host_status='pending' and (nullif(NEW.media_url,'') is null or NEW.media_url not like 'https://%' or NEW.media_type is null) then raise exception 'Upload photo or video proof'; end if;
 if NEW.host_status='declined' then NEW.media_url:=null; NEW.media_type:=null; end if;
 return NEW;
end $$;
drop trigger if exists broadcast_response_guard on public.broadcast_responses;
create trigger broadcast_response_guard before insert or update on public.broadcast_responses for each row execute function public.guard_broadcast_response();
create or replace function public.score_broadcast_response() returns trigger language plpgsql set search_path=public as $$
begin
 if OLD.host_status='pending' and NEW.host_status='approved' then
  insert into public.score_events(team_id,points,description,broadcast_id)
   select NEW.team_id,b.points,'The Curator''s Broadcast: '||b.title,b.id from public.host_broadcasts b where b.id=NEW.broadcast_id;
 end if;
 return NEW;
end $$;
drop trigger if exists broadcast_response_score on public.broadcast_responses;
create trigger broadcast_response_score after update on public.broadcast_responses for each row execute function public.score_broadcast_response();

-- Server-side pause also protects stale clients and in-flight uploads. Host proof reviews remain available.
create or replace function public.guard_normal_play_during_broadcast() returns trigger language plpgsql set search_path=public as $$
declare block_action boolean:=true;
begin
 if TG_TABLE_NAME='art_stops' and TG_OP='UPDATE' then
  block_action:=not(coalesce(OLD.host_status,'')='pending' and coalesce(NEW.host_status,'') in ('approved','denied'));
 elsif TG_TABLE_NAME='game_meta' then
  if TG_OP='INSERT' then block_action:=NEW.gauntlet_card is not null or NEW.gauntlet_done or NEW.finished or NEW.double_stop is not null;
  else block_action:=NEW.gauntlet_card is distinct from OLD.gauntlet_card or NEW.gauntlet_done is distinct from OLD.gauntlet_done or NEW.gauntlet_ms is distinct from OLD.gauntlet_ms or NEW.finished is distinct from OLD.finished or NEW.double_stop is distinct from OLD.double_stop or NEW.free_hints_left is distinct from OLD.free_hints_left;
  end if;
 elsif TG_TABLE_NAME='secret_missions' and TG_OP='UPDATE' then
  block_action:=not(OLD.host_status='pending' and NEW.host_status in ('approved','denied'));
 elsif TG_TABLE_NAME='score_events' then block_action:=NEW.description like 'Hint at stop %' and NEW.points<0;
 end if;
 if block_action then perform public.require_unpaused_hunt(); end if;
 return NEW;
end $$;
drop trigger if exists art_broadcast_stop_pause on public.art_stops;
create trigger art_broadcast_stop_pause before insert or update on public.art_stops for each row execute function public.guard_normal_play_during_broadcast();
drop trigger if exists art_broadcast_meta_pause on public.game_meta;
create trigger art_broadcast_meta_pause before insert or update on public.game_meta for each row execute function public.guard_normal_play_during_broadcast();
drop trigger if exists art_broadcast_mission_pause on public.secret_missions;
create trigger art_broadcast_mission_pause before insert or update on public.secret_missions for each row execute function public.guard_normal_play_during_broadcast();
drop trigger if exists art_broadcast_finish_pause on public.finishes;
create trigger art_broadcast_finish_pause before insert on public.finishes for each row execute function public.guard_normal_play_during_broadcast();
drop trigger if exists art_broadcast_hint_pause on public.score_events;
create trigger art_broadcast_hint_pause before insert on public.score_events for each row execute function public.guard_normal_play_during_broadcast();
