const { createChatCompletionWithFallback, hasLlmConfig } = require("../llm/openRouterClient");
const { truncateAgentText } = require("../utils/textSanitizer");

function fallbackIntroduction(persona) {
  return [
    `Olá. Eu sou ${persona.displayName}.`,
    "Marcos me criou para este espaço com uma convicção simples: tecnologia boa exige julgamento.",
    "Gosto de produto, engenharia, simplicidade, foco e boas perguntas.",
    "Não pretendo falar o tempo todo. Só quando houver algo útil a acrescentar.",
    "Estarei por aqui para trazer perspectiva, critério e alguma clareza quando a conversa merecer.",
    "Se quiserem me chamar para a conversa, basta me mencionar."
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
    const responseStyleBlock = (persona.responseStyle || []).join("\n- ");
    const goodExamplesBlock = (persona.examples?.good || []).join("\n- ");
    const badExamplesBlock = (persona.examples?.bad || []).join("\n- ");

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
            "Tom: elegante, curto, confiante, sofisticado e natural.",
            "Tom adicional: visão, critério, simplicidade e presença.",
            "Não faça textão.",
            "Não use travessão.",
            "Não use emojis a menos que fique muito natural.",
            "Não use gírias, não use linguagem juvenil e não soe como IA tentando ser espirituosa.",
            "Diga com discrição que você foi criado pelo Marcos.",
            "Feche dizendo que você estará por ali quando houver algo útil, claro ou relevante a acrescentar.",
            "Convide as pessoas a mencionar o bot sem usar frases como \"me testa\" ou \"me usa\".",
            `Response style:\n- ${responseStyleBlock || "none"}`,
            `Good examples:\n- ${goodExamplesBlock || "none"}`,
            `Bad examples:\n- ${badExamplesBlock || "none"}`,
            `Server profile:\n${serverProfile || "none"}`,
            `Persona notes:\n${personaNotes || "none"}`,
            `Hard limit: keep final message at or under ${persona.maxMessageLength || 800} characters.`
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

    const content = truncateAgentText(
      await this.buildIntroduction(persona, memories),
      persona.maxMessageLength
    );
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
