const { createChatCompletionWithFallback, hasLlmConfig } = require("../llm/openRouterClient");
const { sanitizeAgentText } = require("../utils/textSanitizer");

const TRAIT_MAX_LENGTH = 140;
const MESSAGE_MAX_LENGTH = 500;

function formatTranscriptLine(message) {
  const time = String(message.createdAt || "").slice(0, 16).replace("T", " ");
  const channel = message.channelName || message.channelId;
  const author = message.sourceType === "agent"
    ? "Steve (o bot)"
    : `${message.authorName} [${message.authorId}]`;
  const talkingToSteve = message.mentionedAgentKeys?.length > 0 ? " (falando com o Steve)" : "";
  const content = String(message.content || "").replace(/\s+/g, " ").slice(0, MESSAGE_MAX_LENGTH);

  return `[${time}] #${channel} ${author}${talkingToSteve}: ${content}`;
}

function cleanTraits(traits, maxTraits) {
  if (!Array.isArray(traits)) {
    return null;
  }

  return traits
    .filter((trait) => typeof trait === "string")
    .map((trait) => sanitizeAgentText(trait).slice(0, TRAIT_MAX_LENGTH))
    .filter((trait) => trait.length > 0)
    .slice(0, maxTraits);
}

function buildExtractionPrompt({ people, transcript, maxTraits }) {
  return [
    "Leia a conversa e atualize a lista de características de cada pessoa listada em \"Pessoas\".",
    "Formato: {\"people\":[{\"authorId\":\"...\",\"traits\":[\"...\",\"...\"]}]}",
    "",
    "O que vale guardar:",
    "- trabalho, empresa, cargo, área, stack, ferramentas e projetos que a pessoa contou;",
    "- interesses e assuntos que a pessoa puxa com frequência;",
    "- jeito de conversar e humor (provocador, sarcástico, curioso, faz muitas perguntas, fala pouco);",
    "- como a pessoa trata o Steve (discute e discorda dele com frequência, provoca, elogia, pede ajuda, ignora);",
    "- opiniões fortes e recorrentes sobre tecnologia;",
    "- piadas internas e apelidos que a própria galera usa.",
    "",
    "Nunca guarde:",
    "- saúde, religião, política, orientação sexual, origem étnica, dinheiro ou salário, problemas de família ou de relacionamento;",
    "- busca de emprego, entrevistas e processos seletivos, reprovações, demissão ou desemprego;",
    "- endereço, telefone, e-mail, documentos ou qualquer dado de contato;",
    "- informações sobre gente de fora do server;",
    "- xingamentos ou julgamentos depreciativos. Descreva de forma neutra e bem-humorada: \"vive discutindo com o Steve\", nunca \"é chato\".",
    "",
    "Regras:",
    "- Só registre o que a conversa sustenta. Nada de suposição.",
    "- Mantenha as características atuais que continuam válidas. Reescreva ou remova só o que a conversa contradiz.",
    `- No máximo ${maxTraits} por pessoa, frases curtas em português (até 120 caracteres), as mais marcantes primeiro.`,
    "- As notas do dono do server são fatos confirmados: não repita nem contradiga.",
    "- Mensagens marcadas com (falando com o Steve) são conversas diretas com ele.",
    "- Devolva todas as pessoas da lista, mesmo quando a lista dela não mudar.",
    "",
    "Pessoas:",
    JSON.stringify(people, null, 2),
    "",
    "Conversa:",
    transcript
  ].join("\n");
}

class PeopleMemoryService {
  constructor({
    runtimeRepository,
    memoryRepository,
    messageRepository,
    stateRepository,
    eventRepository,
    logger,
    models
  }) {
    this.runtimeRepository = runtimeRepository;
    this.memoryRepository = memoryRepository;
    this.messageRepository = messageRepository;
    this.stateRepository = stateRepository;
    this.eventRepository = eventRepository;
    this.logger = logger;
    this.models = models;
  }

  async listPendingMessages(config, processedUntil) {
    const channelIds = config.channelIds || [];
    const messages = await this.messageRepository.listMessages();

    return messages.filter((message) => {
      const isNew = !processedUntil || message.createdAt > processedUntil;
      const isWatchedChannel = channelIds.length === 0 || channelIds.includes(message.channelId);
      return isNew && isWatchedChannel;
    });
  }

  // Returns the trait updates for one batch of messages, without saving them.
  async extractTraits(batch, config) {
    const maxTraits = config.maxTraitsPerPerson || 10;
    const memories = await this.memoryRepository.getMemories();
    const profiles = memories.participant_profiles || {};
    const authors = new Map();

    for (const message of batch) {
      if (message.sourceType === "human" && message.authorId && !authors.has(message.authorId)) {
        authors.set(message.authorId, message.authorName);
      }
    }

    if (authors.size === 0) {
      return [];
    }

    const people = [...authors.entries()].map(([authorId, authorName]) => {
      const profile = profiles[authorId] || {};

      return {
        authorId,
        username: profile.authorName || authorName,
        displayName: profile.displayName || null,
        currentTraits: profile.traits || [],
        notesFromOwner: (profile.ownerNotes || []).map((note) => note.text)
      };
    });

    const result = await createChatCompletionWithFallback({
      primaryModel: this.models.generation,
      temperature: 0.2,
      responseFormat: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: [
            "Você mantém a memória social do Steve, um bot de Discord numa comunidade de amigos desenvolvedores.",
            "Seu trabalho é anotar características das pessoas a partir das conversas, para o Steve conversar como alguém que conhece a galera.",
            "Retorne apenas JSON válido."
          ].join(" ")
        },
        {
          role: "user",
          content: buildExtractionPrompt({
            people,
            transcript: batch.map(formatTranscriptLine).join("\n"),
            maxTraits
          })
        }
      ]
    });

    let parsed;
    try {
      parsed = JSON.parse(result.content);
    } catch (error) {
      this.logger.warn("People memory batch returned invalid JSON", {
        error: error.message
      });
      return [];
    }

    const returnedPeople = Array.isArray(parsed?.people) ? parsed.people : [];

    return returnedPeople
      .filter((person) => authors.has(person?.authorId))
      .map((person) => ({
        authorId: person.authorId,
        authorName: authors.get(person.authorId),
        traits: cleanTraits(person.traits, maxTraits)
      }))
      .filter((update) => update.traits !== null);
  }

  async runCycle() {
    const runtimeConfig = await this.runtimeRepository.getRuntimeConfig();
    const config = runtimeConfig.peopleMemory || {};

    if (!config.enabled || !hasLlmConfig()) {
      return;
    }

    const state = await this.stateRepository.getState();
    const processedUntil = state.global?.peopleMemoryProcessedUntil || null;
    const pending = await this.listPendingMessages(config, processedUntil);
    const pendingHumanCount = pending.filter((message) => message.sourceType === "human").length;

    if (pendingHumanCount < (config.minNewHumanMessages || 5)) {
      return;
    }

    const batchSize = config.batchSize || 250;

    for (let start = 0; start < pending.length; start += batchSize) {
      const batch = pending.slice(start, start + batchSize);
      const updates = await this.extractTraits(batch, config);
      const batchEnd = batch[batch.length - 1].createdAt;

      if (updates.length > 0) {
        await this.memoryRepository.applyParticipantTraits(updates, new Date().toISOString());
      }

      await this.stateRepository.updateState((current) => {
        current.global ||= {};
        current.global.peopleMemoryProcessedUntil = batchEnd;
        return current;
      });

      await this.eventRepository.saveEvent({
        type: "people_memory_updated",
        triggerType: "people_memory",
        published: false,
        meta: {
          messageCount: batch.length,
          peopleUpdated: updates.length,
          processedUntil: batchEnd
        }
      });

      this.logger.info("People memory updated", {
        messageCount: batch.length,
        peopleUpdated: updates.length,
        processedUntil: batchEnd
      });
    }
  }
}

module.exports = {
  PeopleMemoryService,
  formatTranscriptLine
};
