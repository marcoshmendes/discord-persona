const { createChatCompletionWithFallback, hasLlmConfig } = require("../llm/openRouterClient");

function fallbackIntroduction(persona) {
  return [
    `Oi. Eu sou ${persona.displayName}.`,
    "Fui criado pelo Marcos para participar deste espaço com vocês.",
    "Gosto de produto, simplicidade, foco e boas perguntas.",
    "Não entro para falar o tempo todo. Entro quando acho que dá para adicionar perspectiva, provocar uma reflexão ou reagir a uma conversa boa.",
    "Vou estar aqui com vocês, inspirando e trazendo minha visão sobre as conversas que nascerem por aqui.",
    "Se quiserem me testar, me chamem."
  ].join("\n");
}

class IntroductionService {
  constructor({
    runtimeRepository,
    personaRepository,
    memoryRepository,
    eventRepository,
    messageIngestionService,
    logger,
    models
  }) {
    this.runtimeRepository = runtimeRepository;
    this.personaRepository = personaRepository;
    this.memoryRepository = memoryRepository;
    this.eventRepository = eventRepository;
    this.messageIngestionService = messageIngestionService;
    this.logger = logger;
    this.models = models;
  }

  async buildIntroduction(persona, memories) {
    if (!hasLlmConfig()) {
      return fallbackIntroduction(persona);
    }

    const serverProfile = (memories.server_profile || []).join("\n");
    const personaNotes = (memories.persona_notes?.[persona.key] || []).join("\n");

    const result = await createChatCompletionWithFallback({
      primaryModel: this.models.generation,
      temperature: 0.75,
      messages: [
        {
          role: "system",
          content: persona.systemPrompt
        },
        {
          role: "user",
          content: [
            "Escreva uma mensagem curta de apresentação para canal de introductions no Discord.",
            "Objetivo: apresentar a persona pela primeira vez para um server de amigos de tech.",
            "Tom: carismático, curto, natural e com personalidade.",
            "Tom adicional: inspirador, confiante, com senso de visão e simplicidade.",
            "Não faça textão.",
            "Não use emojis a menos que fique muito natural.",
            "Diga de forma natural que você foi criado pelo Marcos.",
            "Feche dizendo que você estará com eles dali em diante, inspirando e trazendo sua visão sobre o que conversarem por lá.",
            "Termine convidando as pessoas a testar a persona mencionando o bot.",
            `Server profile:\n${serverProfile || "none"}`,
            `Persona notes:\n${personaNotes || "none"}`
          ].join("\n\n")
        }
      ]
    });

    return result.content.trim();
  }

  async publishIntroduction(client, { personaKey }) {
    const runtimeConfig = await this.runtimeRepository.getRuntimeConfig();
    const introductionChannelId = runtimeConfig.specialChannels?.introductionChannelId;
    const persona = await this.personaRepository.getPersonaByKey(personaKey);
    const memories = await this.memoryRepository.getMemories();

    if (!introductionChannelId || !persona?.enabled) {
      return false;
    }

    const channel = await client.channels.fetch(introductionChannelId).catch(() => null);

    if (!channel || !channel.isTextBased()) {
      return false;
    }

    const content = await this.buildIntroduction(persona, memories);
    const published = await channel.send({ content });

    await this.messageIngestionService.ingestAgentMessage({
      discordMessage: published,
      agentKey: persona.key,
      replyToMessageId: null,
      mode: "introduction"
    });
    await this.eventRepository.saveEvent({
      type: "introduction_published",
      triggerType: "manual_introduction",
      agentKey: persona.key,
      channelId: introductionChannelId,
      mode: "introduction",
      published: true
    });

    this.logger.info("Introduction published", {
      agentKey: persona.key,
      channelId: introductionChannelId
    });

    return true;
  }
}

module.exports = {
  IntroductionService
};
