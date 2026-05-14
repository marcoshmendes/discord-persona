const { buildGenerationMessages } = require("../llm/prompts");
const { createChatCompletionWithFallback, hasLlmConfig } = require("../llm/openRouterClient");
const { buildRecentContext, detectActivityLevel, detectDominantTopic } = require("../engine/contextAnalyzer");
const { randomBetween } = require("../utils/random");

function fallbackSpontaneousMessage({ persona, mode, topic }) {
  if (mode === "new_topic") {
    return "Pergunta honesta: quantas decisões de produto aqui nascem de necessidade real, e quantas de ansiedade de parecer que time está produzindo?";
  }

  if (mode === "reflection") {
    return `Em ${topic}, o ponto central talvez seja menos velocidade e mais qualidade de decisão. Se isso ajuda a construir, revisar e operar melhor, aí existe avanço real.`;
  }

  return `Em ${topic}, quase sempre problema não é falta de feature. É falta de foco.`;
}

class SpontaneousAgentService {
  constructor({
    channelRepository,
    runtimeRepository,
    personaRepository,
    memoryRepository,
    messageRepository,
    eventRepository,
    stateRepository,
    decisionEngine,
    personaEngine,
    sendMessage,
    messageIngestionService,
    logger,
    models
  }) {
    this.channelRepository = channelRepository;
    this.runtimeRepository = runtimeRepository;
    this.personaRepository = personaRepository;
    this.memoryRepository = memoryRepository;
    this.messageRepository = messageRepository;
    this.eventRepository = eventRepository;
    this.stateRepository = stateRepository;
    this.decisionEngine = decisionEngine;
    this.personaEngine = personaEngine;
    this.sendMessage = sendMessage;
    this.messageIngestionService = messageIngestionService;
    this.logger = logger;
    this.models = models;
  }

  async runCycle(client, options = {}) {
    const runtimeConfig = await this.runtimeRepository.getRuntimeConfig();
    const channels = (await this.channelRepository.listChannels()).filter((channel) => channel.allowSpontaneous);
    const personas = (await this.personaRepository.listPersonas()).filter((persona) => persona.enabled);
    const state = await this.stateRepository.getState();

    await this.stateRepository.setLastSpontaneousCycle();

    if (channels.length === 0 || personas.length === 0) {
      return;
    }

    const channelConfig = options.channelId
      ? channels.find((channel) => channel.channelId === options.channelId)
      : channels[randomBetween(0, channels.length - 1)];

    if (!channelConfig) {
      return;
    }

    const discordChannel = await client.channels.fetch(channelConfig.channelId).catch(() => null);

    if (!discordChannel || !discordChannel.isTextBased()) {
      await this.eventRepository.saveEvent({
        type: "spontaneous_cycle_skipped",
        triggerType: "spontaneous",
        channelId: channelConfig.channelId,
        blockedByRule: "channel_unavailable"
      });
      return;
    }

    const persona = options.personaKey
      ? await this.personaRepository.getPersonaByKey(options.personaKey)
      : personas[0];

    if (!persona) {
      return;
    }

    const recentMessages = await this.messageRepository.listRecentMessagesByChannel(
      channelConfig.channelId,
      runtimeConfig.messageHistoryLimit
    );

    const topic = detectDominantTopic(recentMessages);
    const activityLevel = detectActivityLevel(recentMessages);
    const recentContext = buildRecentContext(recentMessages);

    const decision = await this.decisionEngine.runDecisionEngine({
      persona,
      channelConfig,
      runtimeConfig,
      state,
      channelId: channelConfig.channelId,
      recentMessages,
      triggerType: "spontaneous",
      topic,
      activityLevel,
      recentContext,
      summary: ""
    });

    await this.eventRepository.saveEvent({
      type: "spontaneous_decision",
      triggerType: "spontaneous",
      agentKey: persona.key,
      channelId: channelConfig.channelId,
      mode: decision.mode,
      confidence: decision.confidence,
      reason: decision.reason,
      blockedByRule: decision.blockedByRule || null,
      published: false
    });

    if (!decision.shouldSpeak && !options.force) {
      return;
    }

    const memories = await this.memoryRepository.getMemories();
    const personaContext = this.personaEngine.buildPersonaContext(
      persona,
      memories,
      channelConfig.channelId,
      recentMessages
    );

    let content;

    if (hasLlmConfig()) {
      const messages = buildGenerationMessages({
        personaContext,
        recentContext,
        userMessage: "",
        decisionMode: decision.mode === "silence" ? "reflection" : decision.mode,
        topic,
        summary: ""
      });

      const result = await createChatCompletionWithFallback({
        primaryModel: this.models.generation,
        temperature: 0.85,
        messages
      });
      content = result.content;
    } else {
      content = fallbackSpontaneousMessage({
        persona,
        mode: decision.mode === "silence" ? "reflection" : decision.mode,
        topic
      });
    }

    const published = await this.sendMessage(discordChannel, content.trim(), {
      maxLength: persona.maxMessageLength
    });
    await this.messageIngestionService.ingestAgentMessage({
      discordMessage: published,
      agentKey: persona.key,
      replyToMessageId: null,
      mode: decision.mode
    });
    await this.stateRepository.recordPublishedMessage({
      agentKey: persona.key,
      channelId: channelConfig.channelId,
      mode: decision.mode === "direct_reply" ? "direct_reply" : "reflection"
    });
    await this.eventRepository.saveEvent({
      type: "spontaneous_message_published",
      triggerType: "spontaneous",
      agentKey: persona.key,
      channelId: channelConfig.channelId,
      mode: decision.mode,
      confidence: decision.confidence,
      reason: decision.reason,
      published: true
    });

    this.logger.info("Spontaneous message published", {
      agentKey: persona.key,
      channelId: channelConfig.channelId,
      mode: decision.mode
    });
  }
}

module.exports = {
  SpontaneousAgentService
};
