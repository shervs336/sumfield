-- Sumfield schema. Run once in the Supabase SQL editor (or any Postgres 15+).
-- Its own schema, with Row Level Security on and no policies: only the server's direct
-- connection can read or write it, never Supabase's public REST API.

create schema if not exists sumfield;

-- The whole game state lives in one row per room. Every move locks the row
-- (select … for update), applies the rules and writes the next version.
create table if not exists sumfield.rooms (
  code text primary key,
  state jsonb not null,
  version integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists rooms_updated on sumfield.rooms (updated_at);

-- Seats prove who a player is. The state is broadcast to everyone in the room, so the
-- per-player secret lives here, hashed, and never in the state.
create table if not exists sumfield.seats (
  code text not null references sumfield.rooms (code) on delete cascade,
  player_id text not null,
  token_hash text not null,
  last_move_at timestamptz,
  primary key (code, player_id)
);

alter table sumfield.rooms enable row level security;
alter table sumfield.seats enable row level security;
