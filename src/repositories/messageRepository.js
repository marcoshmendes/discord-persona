const crypto = require("crypto");
const { paths } = require("../config/env");
const { appendJsonl, readJsonl } = require("../storage/files");
const { isoNow } = require("../utils/time");

async function saveMessage(message) {
  const entry = {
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

  await appendJsonl(paths.messagesFile, entry);
  return entry;
}

async function listMessages() {
  return readJsonl(paths.messagesFile);
}

async function listRecentMessagesByChannel(channelId, limit = 30) {
  const messages = await listMessages();
  return messages
    .filter((message) => message.channelId === channelId)
    .slice(-limit);
}

async function findMessageByDiscordMessageId(discordMessageId) {
  if (!discordMessageId) {
    return null;
  }

  const messages = await listMessages();
  return messages.find((message) => message.discordMessageId === discordMessageId) || null;
}

module.exports = {
  saveMessage,
  listMessages,
  listRecentMessagesByChannel,
  findMessageByDiscordMessageId
};
