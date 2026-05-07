class MessageIngestionService {
  constructor({ messageRepository }) {
    this.messageRepository = messageRepository;
  }

  async ingestDiscordMessage(message, mentionedAgentKeys) {
    return this.messageRepository.saveMessage({
      discordMessageId: message.id,
      channelId: message.channelId,
      channelName: message.channel?.name || null,
      authorId: message.author.id,
      authorName: message.author.username,
      content: message.content,
      sourceType: "human",
      mentionedAgentKeys,
      createdAt: message.createdAt.toISOString()
    });
  }

  async ingestAgentMessage({ discordMessage, agentKey, replyToMessageId, mode }) {
    return this.messageRepository.saveMessage({
      discordMessageId: discordMessage.id,
      channelId: discordMessage.channelId,
      channelName: discordMessage.channel?.name || null,
      authorId: discordMessage.author.id,
      authorName: discordMessage.author.username,
      content: discordMessage.content,
      sourceType: "agent",
      agentKey,
      replyToMessageId,
      mentionedAgentKeys: [],
      createdAt: discordMessage.createdAt.toISOString(),
      mode
    });
  }
}

module.exports = {
  MessageIngestionService
};
