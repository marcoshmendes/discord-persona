const crypto = require("crypto");
const { getDatabase, runInTransaction } = require("../storage/database");
const { isoNow } = require("../utils/time");

const INSERT_EVENT_SQL = `
INSERT OR IGNORE INTO events (
  id, type, trigger_type, agent_key, channel_id, mode, confidence, reason,
  blocked_by_rule, published, meta, created_at
) VALUES (
  :id, :type, :triggerType, :agentKey, :channelId, :mode, :confidence, :reason,
  :blockedByRule, :published, :meta, :createdAt
)`;

function buildEntry(event) {
  return {
    id: event.id || crypto.randomUUID(),
    type: event.type,
    triggerType: event.triggerType || null,
    agentKey: event.agentKey || null,
    channelId: event.channelId || null,
    mode: event.mode || null,
    confidence: event.confidence || null,
    reason: event.reason || null,
    blockedByRule: event.blockedByRule || null,
    published: event.published ?? false,
    meta: event.meta || {},
    createdAt: event.createdAt || isoNow()
  };
}

function toRow(entry) {
  return {
    ...entry,
    published: entry.published ? 1 : 0,
    meta: JSON.stringify(entry.meta)
  };
}

function fromRow(row) {
  return {
    id: row.id,
    type: row.type,
    triggerType: row.trigger_type,
    agentKey: row.agent_key,
    channelId: row.channel_id,
    mode: row.mode,
    confidence: row.confidence,
    reason: row.reason,
    blockedByRule: row.blocked_by_rule,
    published: row.published === 1,
    meta: JSON.parse(row.meta || "{}"),
    createdAt: row.created_at
  };
}

async function saveEvent(event) {
  const entry = buildEntry(event);
  getDatabase().prepare(INSERT_EVENT_SQL).run(toRow(entry));
  return entry;
}

function insertEvents(events) {
  return runInTransaction((db) => {
    const statement = db.prepare(INSERT_EVENT_SQL);
    let inserted = 0;

    for (const event of events) {
      inserted += Number(statement.run(toRow(buildEntry(event))).changes);
    }

    return inserted;
  });
}

async function listEvents() {
  return getDatabase()
    .prepare("SELECT * FROM events ORDER BY created_at, rowid")
    .all()
    .map(fromRow);
}

async function listEventsSince(type, createdAt) {
  return getDatabase()
    .prepare("SELECT * FROM events WHERE type = ? AND created_at >= ? ORDER BY created_at, rowid")
    .all(type, createdAt)
    .map(fromRow);
}

module.exports = {
  saveEvent,
  insertEvents,
  listEvents,
  listEventsSince
};
