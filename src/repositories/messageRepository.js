const crypto = require("crypto");
const { getDatabase, runInTransaction } = require("../storage/database");
const { isoNow } = require("../utils/time");

const INSERT_MESSAGE_SQL = `
INSERT OR IGNORE INTO messages (
  id, discord_message_id, channel_id, channel_name, author_id, author_name, content,
  source_type, agent_key, mode, reply_to_message_id, mentioned_agent_keys, created_at
) VALUES (
  :id, :discordMessageId, :channelId, :channelName, :authorId, :authorName, :content,
  :sourceType, :agentKey, :mode, :replyToMessageId, :mentionedAgentKeys, :createdAt
)`;

function buildEntry(message) {
  return {
    id: message.id || crypto.randomUUID(),
    discordMessageId: message.discordMessageId || null,
    channelId: message.channelId,
    channelName: message.channelName || null,
    authorId: message.authorId || null,
    authorName: message.authorName || null,
    content: message.content || "",
    sourceType: message.sourceType || "human",
    agentKey: message.agentKey || null,
    mode: message.mode || null,
    replyToMessageId: message.replyToMessageId || null,
    mentionedAgentKeys: message.mentionedAgentKeys || [],
    createdAt: message.createdAt || isoNow()
  };
}

function toRow(entry) {
  return {
    ...entry,
    mentionedAgentKeys: JSON.stringify(entry.mentionedAgentKeys)
  };
}

function fromRow(row) {
  return {
    id: row.id,
    discordMessageId: row.discord_message_id,
    channelId: row.channel_id,
    channelName: row.channel_name,
    authorId: row.author_id,
    authorName: row.author_name,
    content: row.content,
    sourceType: row.source_type,
    agentKey: row.agent_key,
    mode: row.mode,
    replyToMessageId: row.reply_to_message_id,
    mentionedAgentKeys: JSON.parse(row.mentioned_agent_keys || "[]"),
    createdAt: row.created_at
  };
}

async function saveMessage(message) {
  const entry = buildEntry(message);
  getDatabase().prepare(INSERT_MESSAGE_SQL).run(toRow(entry));
  return entry;
}

// Bulk insert for imports. Messages already stored (same id or same Discord
// message id) are skipped. Returns how many were new.
function insertMessages(messages) {
  return runInTransaction((db) => {
    const statement = db.prepare(INSERT_MESSAGE_SQL);
    let inserted = 0;

    for (const message of messages) {
      inserted += Number(statement.run(toRow(buildEntry(message))).changes);
    }

    return inserted;
  });
}

async function listMessages() {
  return getDatabase()
    .prepare("SELECT * FROM messages ORDER BY created_at, rowid")
    .all()
    .map(fromRow);
}

async function listMessagesAfter(createdAt) {
  if (!createdAt) {
    return listMessages();
  }

  return getDatabase()
    .prepare("SELECT * FROM messages WHERE created_at > ? ORDER BY created_at, rowid")
    .all(createdAt)
    .map(fromRow);
}

async function listRecentMessagesByChannel(channelId, limit = 30) {
  return getDatabase()
    .prepare("SELECT * FROM messages WHERE channel_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?")
    .all(channelId, limit)
    .map(fromRow)
    .reverse();
}

async function findMessageByDiscordMessageId(discordMessageId) {
  if (!discordMessageId) {
    return null;
  }

  const row = getDatabase().prepare("SELECT * FROM messages WHERE discord_message_id = ?").get(discordMessageId);
  return row ? fromRow(row) : null;
}

module.exports = {
  saveMessage,
  insertMessages,
  listMessages,
  listMessagesAfter,
  listRecentMessagesByChannel,
  findMessageByDiscordMessageId
};
