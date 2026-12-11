-- Core schema for the Agentic Travel Planner.
-- (LangGraph's checkpoint tables are created separately by PostgresSaver.setup()).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Long-term memory: one row per remembered preference ("hotel" -> "budget, near beach").
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pref_key   TEXT NOT NULL,
  pref_value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, pref_key)
);

-- A conversation == a LangGraph thread (thread_id = conversations.id).
-- The full message history/agent state lives in the checkpoint tables.
CREATE TABLE IF NOT EXISTS conversations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL DEFAULT 'New trip',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC);

-- Saved itineraries / travel history.
CREATE TABLE IF NOT EXISTS trips (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  title           TEXT NOT NULL,
  origin          TEXT,
  destination     TEXT NOT NULL,
  start_date      DATE,
  end_date        DATE,
  travellers      INT,
  budget_limit    NUMERIC(12,2),
  estimated_total NUMERIC(12,2),
  currency        CHAR(3) NOT NULL DEFAULT 'INR',
  status          TEXT NOT NULL DEFAULT 'saved',   -- saved | completed | cancelled
  plan            JSONB NOT NULL,                  -- full snapshot: requirements, options, budget, itinerary
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_trips_user ON trips(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS schema_migrations (
  name       TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
