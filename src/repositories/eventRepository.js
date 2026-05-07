const crypto = require("crypto");
const { paths } = require("../config/env");
const { appendJsonl, readJsonl } = require("../storage/files");
const { isoNow } = require("../utils/time");

async function saveEvent(event) {
  const entry = {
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

  await appendJsonl(paths.agentEventsFile, entry);
  return entry;
}

async function listEvents() {
  return readJsonl(paths.agentEventsFile);
}

module.exports = {
  saveEvent,
  listEvents
};
