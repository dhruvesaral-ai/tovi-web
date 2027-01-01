-- Tovi PostgreSQL + pgvector schema
-- Run once as a user with CREATE EXTENSION privilege (or superuser for pgvector):
--   psql "$DATABASE_URL" -f scripts/schema.sql

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  phone TEXT UNIQUE,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  name TEXT NOT NULL DEFAULT 'Friend',
  preferred_language TEXT NOT NULL DEFAULT 'hinglish',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'other',
  subject TEXT NOT NULL,
  summary TEXT NOT NULL,
  raw_text TEXT NOT NULL,
  keywords TEXT[] NOT NULL DEFAULT '{}',
  photo_url TEXT,
  -- Unfixed dimension allows storing vectors from gemini-embedding-2 (or other models)
  -- without breaking if embedding size changes later.
  embedding vector,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_memories_user_updated
  ON memories (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_memories_keywords_gin
  ON memories USING GIN (keywords);

CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  speak_text TEXT NOT NULL,
  trigger_at_iso TIMESTAMPTZ NOT NULL,
  repeat TEXT NOT NULL DEFAULT 'none' CHECK (repeat IN ('none', 'daily', 'weekly')),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'taken', 'missed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reminders_user_trigger
  ON reminders (user_id, trigger_at_iso ASC);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  text TEXT NOT NULL,
  intent TEXT,
  mode TEXT NOT NULL DEFAULT 'demo' CHECK (mode IN ('gemini', 'demo')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_user_created
  ON conversations (user_id, created_at DESC);
