class MessageIngestionService {
  constructor({ messageRepository, memoryRepository }) {
    this.messageRepository = messageRepository;
    this.memoryRepository = memoryRepository;
  }

  async ingestDiscordMessage(message, mentionedAgentKeys) {
    const saved = await this.messageRepository.saveMessage({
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

    if (this.memoryRepository?.updateParticipantProfile) {
      await this.memoryRepository.updateParticipantProfile({
        authorId: message.author.id,
        authorName: message.author.username,
        displayName: message.member?.displayName || message.author.globalName || null,
        channelId: message.channelId,
        content: message.content,
        createdAt: message.createdAt.toISOString(),
        mentionedAgentKeys
      });
    }

    return saved;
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
