-- ============================================================
-- Paperskeep — Postgres schema (Neon via Vercel Marketplace)
-- Apply with: node --env-file=.env.local scripts/db-apply-schema.mjs
-- Access control is in the app (lib/admin-session.ts), not the database:
-- only server code holds DATABASE_URL.
-- ============================================================

create table if not exists public.subscribers (
  id          uuid primary key default gen_random_uuid(),
  email       text not null unique,
  name        text,
  message     text,
  created_at  timestamptz not null default now()
);

-- ============================================================
-- Contact messages — submissions from the /contact form.
-- Separate from subscribers (no unique email), so a person can send
-- multiple messages and subscribers who write in aren't dropped.
-- ============================================================
create table if not exists public.contact_messages (
  id          uuid primary key default gen_random_uuid(),
  name        text,
  email       text not null,
  message     text not null,
  created_at  timestamptz not null default now()
);

create index if not exists contact_messages_created_idx
  on public.contact_messages (created_at desc);

-- ============================================================
-- Posts — the blog content, managed from the /admin panel.
-- ============================================================
create table if not exists public.posts (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique,
  title        text not null,
  excerpt      text not null default '',
  category     text not null default 'Technology',
  content      text not null default '',      -- raw Markdown/MDX body
  cover_image  text not null default '',
  tags         text[] not null default '{}',
  author       text,
  featured     boolean not null default false,
  published    boolean not null default true,
  -- Scheduled publishing: null = live as soon as `published` is true; a future
  -- timestamp holds the post back until then (enforced in lib/posts.ts).
  publish_at   timestamptz,
  date         date not null default current_date,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists posts_published_date_idx
  on public.posts (published, date desc);

-- The admin dashboard counts and lists pending posts by this column.
create index if not exists posts_publish_at_idx
  on public.posts (publish_at)
  where publish_at is not null;

-- Public listings sort newest-added first, so index that ordering too.
create index if not exists posts_published_created_at_idx
  on public.posts (published, created_at desc);

-- Keep updated_at fresh on every update.
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists posts_set_updated_at on public.posts;
create trigger posts_set_updated_at
  before update on public.posts
  for each row execute function public.set_updated_at();

-- ============================================================
-- Analytics — ONE counter row per page (not one row per view).
-- Each visit increments the counter. A post's row is auto-removed
-- when the post is deleted (post_id FK, ON DELETE CASCADE).
-- ============================================================

create table if not exists public.page_stats (
  path        text primary key,                                   -- e.g. /articles/my-post
  post_id     uuid references public.posts(id) on delete cascade, -- null for non-post pages
  views       bigint not null default 0,
  updated_at  timestamptz not null default now()
);

create index if not exists page_stats_post_idx on public.page_stats (post_id);
create index if not exists page_stats_views_idx on public.page_stats (views desc);

-- ============================================================
-- EV charging stations — powers the public /ev-map page.
-- Seeded from sri_lanka_ev_charging_stations.csv (see
-- `npm run db:seed:ev`). Read-only for the public key; every
-- write goes through the service-role seed script.
-- ============================================================
create table if not exists public.ev_stations (
  id               uuid primary key default gen_random_uuid(),
  station_id       text unique not null,        -- e.g. SL-0001
  station_name     text not null,
  operator_network text,
  district         text,
  province         text,
  address          text,
  charger_level    text,                        -- e.g. "DC Fast"
  connector_types  text,                        -- e.g. "CCS2, CHAdeMO"
  power_kw         text,                        -- kept as text ("30 kW"); some rows blank
  latitude         double precision,
  longitude        double precision,
  maps_link        text,
  access           text,
  status           text default 'active',
  source           text,
  last_verified    date,
  added_phase      text,
  -- 'exact'       — coordinates from the operator or a mapped OSM POI
  -- 'approximate' — geocoded to the street/area only; good enough to find the
  --                 neighbourhood, not to navigate the last 500 m
  geo_precision    text default 'exact'
);

-- Supports the bounds-filtered viewport query the map will move to once the
-- table grows past a few thousand rows (see the TODO in components/ev/EvMap.tsx).
create index if not exists ev_stations_geo_idx
  on public.ev_stations (latitude, longitude);

