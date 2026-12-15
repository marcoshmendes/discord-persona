const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const { paths } = require("../config/env");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  discord_message_id TEXT,
  channel_id TEXT NOT NULL,
  channel_name TEXT,
  author_id TEXT,
  author_name TEXT,
  content TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL,
  agent_key TEXT,
  mode TEXT,
  reply_to_message_id TEXT,
  mentioned_agent_keys TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_discord_id ON messages(discord_message_id) WHERE discord_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_messages_channel_created ON messages(channel_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  trigger_type TEXT,
  agent_key TEXT,
  channel_id TEXT,
  mode TEXT,
  confidence REAL,
  reason TEXT,
  blocked_by_rule TEXT,
  published INTEGER NOT NULL DEFAULT 0,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_type_created ON events(type, created_at);

CREATE TABLE IF NOT EXISTS participants (
  author_id TEXT PRIMARY KEY,
  author_name TEXT NOT NULL,
  display_name TEXT,
  first_seen_at TEXT,
  last_seen_at TEXT,
  message_count INTEGER NOT NULL DEFAULT 0,
  question_count INTEGER NOT NULL DEFAULT 0,
  mentioned_agent_count INTEGER NOT NULL DEFAULT 0,
  total_words INTEGER NOT NULL DEFAULT 0,
  keyword_counts TEXT NOT NULL DEFAULT '{}',
  channels TEXT NOT NULL DEFAULT '{}',
  traits_updated_at TEXT
);

-- source 'observed': learned from the conversations, rewritten by the
-- people memory cycle. source 'owner': told by the owner (/agent-remember).
CREATE TABLE IF NOT EXISTS participant_traits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id TEXT NOT NULL REFERENCES participants(author_id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('observed', 'owner')),
  text TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_participant_traits_author ON participant_traits(author_id, source, position);

-- Free notes for Steve: about the server, about a persona, about a channel.
CREATE TABLE IF NOT EXISTS memory_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL CHECK (scope IN ('server', 'persona', 'channel')),
  scope_key TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);

-- Small documents: the operational state (cooldowns, daily counters) and
-- one-time markers such as the legacy import.
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

let database = null;

function getDatabase() {
  if (database) {
    return database;
  }

  fs.mkdirSync(path.dirname(paths.databaseFile), { recursive: true });

  database = new DatabaseSync(paths.databaseFile);
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("PRAGMA foreign_keys = ON");
  database.exec("PRAGMA busy_timeout = 5000");
  database.exec(SCHEMA);

  return database;
}

function runInTransaction(work) {
  const db = getDatabase();
  db.exec("BEGIN");

  try {
    const result = work(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function getValue(key) {
  const row = getDatabase().prepare("SELECT value FROM kv WHERE key = ?").get(key);
  return row ? JSON.parse(row.value) : null;
}

function setValue(key, value) {
  getDatabase()
    .prepare("INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .run(key, JSON.stringify(value), new Date().toISOString());
}

module.exports = {
  getDatabase,
  runInTransaction,
  getValue,
  setValue
};
