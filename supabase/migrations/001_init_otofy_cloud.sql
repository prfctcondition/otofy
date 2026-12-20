-- Otofy Cloud Sync: Deduplicated Global Track Catalog + Compact Delta Sync Schema
-- Applied to Supabase project: apgmxbcqllgzhfbroqwn (eu-north-1)

create table if not exists public.global_tracks (
  id integer generated always as identity primary key,
  source smallint not null check (source in (1, 2)),
  source_id text not null,
  title text not null,
  artist text not null,
  artists text[],
  album text not null default '',
  duration_sec smallint not null default 0,
  artwork_url text,
  artist_browse_id text,
  album_browse_id text,
  external_url text,
  updated_at timestamptz not null default now(),
  unique (source, source_id)
);

create table if not exists public.user_sync_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  current_rev bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.user_playlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null,
  title text not null,
  description text,
  artwork_url text,
  gradient_from text,
  gradient_to text,
  is_pinned boolean not null default false,
  position smallint not null default 0,
  rev bigint not null default 1,
  deleted_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (user_id, client_id)
);

create index if not exists idx_user_playlists_user_rev
  on public.user_playlists (user_id, rev);

create table if not exists public.user_playlist_tracks (
  user_id uuid not null references auth.users(id) on delete cascade,
  playlist_client_id text not null,
  track_id integer not null references public.global_tracks(id) on delete cascade,
  position smallint not null default 0,
  added_at integer not null default 0,
  rev bigint not null default 1,
  deleted_at timestamptz,
  primary key (user_id, playlist_client_id, track_id)
);

create index if not exists idx_user_playlist_tracks_user_rev
  on public.user_playlist_tracks (user_id, rev);

create table if not exists public.user_library_entities (
  user_id uuid not null references auth.users(id) on delete cascade,
  entity_type smallint not null check (entity_type in (1, 2)),
  entity_key text not null,
  payload jsonb not null default '{}'::jsonb,
  rev bigint not null default 1,
  deleted_at timestamptz,
  primary key (user_id, entity_type, entity_key)
);

create index if not exists idx_user_library_entities_user_rev
  on public.user_library_entities (user_id, rev);

alter table public.global_tracks enable row level security;
alter table public.user_sync_state enable row level security;
alter table public.user_playlists enable row level security;
alter table public.user_playlist_tracks enable row level security;
alter table public.user_library_entities enable row level security;

create policy "global_tracks_select_authenticated"
  on public.global_tracks for select
  to authenticated
  using (true);

create policy "user_sync_state_own"
  on public.user_sync_state for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "user_playlists_own"
  on public.user_playlists for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "user_playlist_tracks_own"
  on public.user_playlist_tracks for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "user_library_entities_own"
  on public.user_library_entities for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
