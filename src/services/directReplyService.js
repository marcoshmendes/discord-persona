const { buildGenerationMessages } = require("../llm/prompts");
const { createChatCompletionWithFallback, hasLlmConfig } = require("../llm/openRouterClient");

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

  async handleMention({ message, persona, decision }) {
    const recentMessages = await this.messageRepository.listRecentMessagesByChannel(message.channelId, 30);
    const memories = await this.memoryRepository.getMemories();
    const personaContext = this.personaEngine.buildPersonaContext(persona, memories, message.channelId);
    const recentContext = recentMessages
      .map((entry) => `${entry.authorName || entry.agentKey}: ${entry.content}`)
      .join("\n");

    let content;

    if (hasLlmConfig()) {
      const promptMessages = buildGenerationMessages({
        personaContext,
        recentContext,
        userMessage: message.content,
        decisionMode: decision.mode,
        topic: "direct_mention",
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

    const published = await this.sendMessage(message.channel, content.trim());
    await this.messageIngestionService.ingestAgentMessage({
      discordMessage: published,
      agentKey: persona.key,
      replyToMessageId: message.id,
      mode: decision.mode
    });
    await this.stateRepository.recordPublishedMessage({
      agentKey: persona.key,
      channelId: message.channelId,
      mode: decision.mode
    });
    await this.eventRepository.saveEvent({
      type: "agent_reply_published",
      triggerType: "direct_mention",
      agentKey: persona.key,
      channelId: message.channelId,
      mode: decision.mode,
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
