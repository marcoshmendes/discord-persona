const { createChatCompletionWithFallback, hasLlmConfig } = require("../llm/openRouterClient");
const { detectDominantTopic, buildRecentContext } = require("../engine/contextAnalyzer");
const { weekKey } = require("../utils/time");
const { truncateAgentText } = require("../utils/textSanitizer");

function buildFallbackPoll(topic) {
  const normalized = (topic || "").toLowerCase();

  if (normalized.includes("ia") || normalized.includes("ai") || normalized.includes("agent")) {
    return {
      intro: "Pergunta da semana do SteveBot.",
      question: "Qual é maior risco de AI coding hoje?",
      answers: [
        { text: "Código sem julgamento" },
        { text: "Dependência excessiva" },
        { text: "Falsa sensação de velocidade" },
        { text: "Time parar de aprender base" }
      ]
    };
  }

  if (normalized.includes("produto") || normalized.includes("product")) {
    return {
      intro: "Pergunta da semana do SteveBot.",
      question: "O que mais destrói produto cedo?",
      answers: [
        { text: "Falta de foco" },
        { text: "Feature demais" },
        { text: "Pouco contato com usuário" },
        { text: "Métrica errada" }
      ]
    };
  }

  return {
    intro: "Pergunta da semana do SteveBot.",
    question: "O que mais acelera time técnico de verdade?",
    answers: [
      { text: "Clareza de prioridade" },
      { text: "Feedback rápido" },
      { text: "Boa documentação" },
      { text: "Autonomia com responsabilidade" }
    ]
  };
}

class WeeklyPollService {
  constructor({
    channelRepository,
    runtimeRepository,
    personaRepository,
    memoryRepository,
    messageRepository,
    eventRepository,
    stateRepository,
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
    this.messageIngestionService = messageIngestionService;
    this.logger = logger;
    this.models = models;
  }

  shouldRunNow(runtimeConfig) {
    const now = new Date();
    return now.getDay() === runtimeConfig.weeklyPoll.dayOfWeek && now.getHours() >= runtimeConfig.weeklyPoll.hour;
  }

  async buildPollWithLlm({ persona, topic, recentContext, memories }) {
    if (!hasLlmConfig()) {
      return null;
    }

    const serverProfile = (memories.server_profile || []).join("\n");
    const personaNotes = (memories.persona_notes?.[persona.key] || []).join("\n");
    const responseStyleBlock = (persona.responseStyle || []).join("\n- ");
    const goodExamplesBlock = (persona.examples?.good || []).join("\n- ");
    const badExamplesBlock = (persona.examples?.bad || []).join("\n- ");

    const result = await createChatCompletionWithFallback({
      primaryModel: this.models.generation,
      temperature: 0.8,
      responseFormat: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: persona.systemPrompt
        },
        {
          role: "user",
          content: [
            "Crie uma poll para Discord em português do Brasil.",
            "Ela deve ser curta, provocativa, clara e divertida para um server tech.",
            "Tema principal da conversa recente:",
            topic || "geral",
            "",
            `Response style:\n- ${responseStyleBlock || "none"}`,
            "",
            `Good examples:\n- ${goodExamplesBlock || "none"}`,
            "",
            `Bad examples:\n- ${badExamplesBlock || "none"}`,
            "",
            "Contexto recente do canal:",
            recentContext || "nenhum",
            "",
            "Memória do server:",
            serverProfile || "nenhuma",
            "",
            "Notas da persona:",
            personaNotes || "nenhuma",
            "",
            "Regras:",
            "- Retorne apenas JSON válido.",
            "- Formato: {\"intro\":\"...\",\"question\":\"...\",\"answers\":[{\"text\":\"...\"},{\"text\":\"...\"},{\"text\":\"...\"},{\"text\":\"...\"}]}",
            "- Exatamente 4 respostas.",
            "- Pergunta curta.",
            "- Respostas curtas, fortes e fáceis de votar.",
            "- Não use emojis.",
            "- Não faça textão.",
            "- Não invente citação."
          ].join("\n")
        }
      ]
    });

    const parsed = JSON.parse(result.content);

    if (
      !parsed ||
      typeof parsed.intro !== "string" ||
      typeof parsed.question !== "string" ||
      !Array.isArray(parsed.answers) ||
      parsed.answers.length !== 4 ||
      parsed.answers.some((answer) => !answer || typeof answer.text !== "string")
    ) {
      return null;
    }

    return {
      intro: parsed.intro.trim(),
      question: parsed.question.trim(),
      answers: parsed.answers.map((answer) => ({
        text: answer.text.trim().slice(0, 55)
      }))
    };
  }

  async buildPollData({ persona, topic, recentContext }) {
    if (!hasLlmConfig()) {
      return null;
    }

    const memories = await this.memoryRepository.getMemories();

    try {
      return await this.buildPollWithLlm({
        persona,
        topic,
        recentContext,
        memories
      });
    } catch (error) {
      this.logger.warn("LLM poll generation failed", {
        error: error.message
      });
      return null;
    }
  }

  async publishPoll({ client, channelConfig, persona, runtimeConfig, force = false }) {
    const state = await this.stateRepository.getState();
    const currentWeek = weekKey();
    const channelState = state.channels?.[channelConfig.channelId];

    if (!force && channelState?.lastWeeklyPollWeekKey === currentWeek) {
      return false;
    }

    const discordChannel = await client.channels.fetch(channelConfig.channelId).catch(() => null);

    if (!discordChannel || !discordChannel.isTextBased()) {
      return false;
    }

    const recentMessages = await this.messageRepository.listRecentMessagesByChannel(
      channelConfig.channelId,
      runtimeConfig.messageHistoryLimit
    );
    const topic = detectDominantTopic(recentMessages);
    const recentContext = buildRecentContext(recentMessages);
    const pollData = await this.buildPollData({
      persona,
      topic,
      recentContext
    });

    if (!pollData) {
      await this.eventRepository.saveEvent({
        type: force ? "manual_poll_skipped" : "weekly_poll_skipped",
        triggerType: force ? "manual_poll" : "weekly_poll",
        agentKey: persona.key,
        channelId: channelConfig.channelId,
        mode: "weekly_poll",
        published: false,
        reason: "llm_unavailable_or_failed"
      });
      return false;
    }

    try {
      const published = await discordChannel.send({
        content: truncateAgentText(pollData.intro, persona.maxMessageLength),
        poll: {
          question: {
            text: pollData.question
          },
          answers: pollData.answers,
          duration: runtimeConfig.weeklyPoll.durationHours,
          allowMultiselect: false
        }
      });

      await this.messageIngestionService.ingestAgentMessage({
        discordMessage: published,
        agentKey: persona.key,
        replyToMessageId: null,
        mode: "weekly_poll"
      });
      await this.stateRepository.recordWeeklyPollPublished({
        agentKey: persona.key,
        channelId: channelConfig.channelId
      });
      await this.eventRepository.saveEvent({
        type: force ? "manual_poll_published" : "weekly_poll_published",
        triggerType: force ? "manual_poll" : "weekly_poll",
        agentKey: persona.key,
        channelId: channelConfig.channelId,
        mode: "weekly_poll",
        published: true,
        reason: `topic_${topic}`
      });

      this.logger.info(force ? "Manual poll published" : "Weekly poll published", {
        channelId: channelConfig.channelId,
        topic
      });

      return true;
    } catch (error) {
      await this.eventRepository.saveEvent({
        type: force ? "manual_poll_failed" : "weekly_poll_failed",
        triggerType: force ? "manual_poll" : "weekly_poll",
        agentKey: persona.key,
        channelId: channelConfig.channelId,
        mode: "weekly_poll",
        published: false,
        reason: "discord_poll_failed",
        meta: {
          error: error.message
        }
      });

      this.logger.warn(force ? "Manual poll failed" : "Weekly poll failed", {
        channelId: channelConfig.channelId,
        error: error.message
      });

      return false;
    }
  }

  async publishManualPoll(client, { personaKey, channelId }) {
    const runtimeConfig = await this.runtimeRepository.getRuntimeConfig();
    const channelConfig = await this.channelRepository.getChannelById(channelId);
    const persona = await this.personaRepository.getPersonaByKey(personaKey);

    if (!channelConfig?.allowWeeklyPoll || !persona?.enabled) {
      return false;
    }

    return this.publishPoll({
      client,
      channelConfig,
      persona,
      runtimeConfig,
      force: true
    });
  }

  async runCycle(client) {
    const runtimeConfig = await this.runtimeRepository.getRuntimeConfig();

    if (!runtimeConfig.weeklyPoll?.enabled) {
      return;
    }

    await this.stateRepository.setLastWeeklyPollCheck();

    if (!this.shouldRunNow(runtimeConfig)) {
      return;
    }

    const channels = (await this.channelRepository.listChannels()).filter((channel) => channel.allowWeeklyPoll);
    const personas = (await this.personaRepository.listPersonas()).filter((persona) => persona.enabled);
    if (channels.length === 0 || personas.length === 0) {
      return;
    }

    const persona = personas[0];

    for (const channelConfig of channels) {
      await this.publishPoll({
        client,
        channelConfig,
        persona,
        runtimeConfig
      });
    }
  }
}

module.exports = {
  WeeklyPollService
};
