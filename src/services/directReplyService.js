const { buildGenerationMessages } = require("../llm/prompts");
const { createChatCompletionWithFallback, hasLlmConfig } = require("../llm/openRouterClient");
const { truncateAgentText } = require("../utils/textSanitizer");

function fallbackDirectReply({ persona, userMessage }) {
  if ((userMessage || "").toLowerCase().includes("ia")) {
    return "Ferramenta não substitui pensamento. Se pessoa só repete tarefa, risco sobe. Se aprende contexto, produto e julgamento, IA vira alavanca.";
  }

  return `${persona.displayName}: boa conversa começa com pergunta melhor. Me dá contexto, trade-off e o que está em jogo.`;
}

class DirectReplyService {
  constructor({
    personaRepository,
    memoryRepository,
    messageRepository,
    stateRepository,
    eventRepository,
    personaEngine,
    sendMessage,
    messageIngestionService,
    logger,
    models
  }) {
    this.personaRepository = personaRepository;
    this.memoryRepository = memoryRepository;
    this.messageRepository = messageRepository;
    this.stateRepository = stateRepository;
    this.eventRepository = eventRepository;
    this.personaEngine = personaEngine;
    this.sendMessage = sendMessage;
    this.messageIngestionService = messageIngestionService;
    this.logger = logger;
    this.models = models;
  }

  async publishReply(message, content, persona) {
    const finalContent = truncateAgentText(content, persona?.maxMessageLength);

    try {
      return await message.reply({
        content: finalContent,
        allowedMentions: {
          repliedUser: false
        }
      });
    } catch (error) {
      return this.sendMessage(message.channel, finalContent, {
        maxLength: persona?.maxMessageLength
      });
    }
  }

  async handleMention({
    message,
    persona,
    decision,
    modeOverride = null,
    triggerType = "direct_mention",
    promptTopic = "direct_mention"
  }) {
    const recentMessages = await this.messageRepository.listRecentMessagesByChannel(message.channelId, 30);
    const memories = await this.memoryRepository.getMemories();
    const mentionedUserIds = [...(message.mentions?.users?.keys() || [])]
      .filter((userId) => userId !== message.client?.user?.id);
    const personaContext = this.personaEngine.buildPersonaContext(
      persona,
      memories,
      message.channelId,
      recentMessages,
      {
        speakerId: message.author.id,
        mentionedUserIds,
        messageText: message.content
      }
    );
    const recentContext = recentMessages
      .map((entry) => `${entry.authorName || entry.agentKey}: ${entry.content}`)
      .join("\n");

    let content;

    if (hasLlmConfig()) {
      const promptMessages = buildGenerationMessages({
        personaContext,
        recentContext,
        userMessage: message.content,
        decisionMode: modeOverride || decision.mode,
        topic: promptTopic,
        summary: ""
      });

      const result = await createChatCompletionWithFallback({
        primaryModel: this.models.generation,
        temperature: 0.8,
        messages: promptMessages
      });
      content = result.content;
    } else {
      content = fallbackDirectReply({
        persona,
        userMessage: message.content
      });
    }

    const mode = modeOverride || decision.mode;
    const published = await this.publishReply(message, content.trim(), persona);
    await this.messageIngestionService.ingestAgentMessage({
      discordMessage: published,
      agentKey: persona.key,
      replyToMessageId: message.id,
      mode
    });
    await this.stateRepository.recordPublishedMessage({
      agentKey: persona.key,
      channelId: message.channelId,
      mode
    });
    await this.eventRepository.saveEvent({
      type: "agent_reply_published",
      triggerType,
      agentKey: persona.key,
      channelId: message.channelId,
      mode,
      confidence: decision.confidence,
      reason: decision.reason,
      published: true
    });

    this.logger.info("Direct reply published", {
      agentKey: persona.key,
      channelId: message.channelId
    });
  }
}

module.exports = {
  DirectReplyService
};
