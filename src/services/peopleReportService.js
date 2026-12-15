const { createChatCompletionWithFallback, hasLlmConfig } = require("../llm/openRouterClient");
const { sanitizeAgentText, truncateAgentText } = require("../utils/textSanitizer");
const { packBlocksIntoMessages } = require("../utils/discordMessages");

const MIN_MESSAGES_FOR_REPORT = 5;
const SUMMARY_MAX_LENGTH = 500;

function personName(profile) {
  return profile.displayName || profile.authorName;
}

function formatDate(isoString) {
  if (!isoString) {
    return "-";
  }

  const [year, month, day] = isoString.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

function statsLine(profile) {
  return [
    `@${profile.authorName}`,
    `${profile.messageCount || 0} mensagens`,
    `falou com o Steve ${profile.mentionedAgentCount || 0}x`,
    `última vez ${formatDate(profile.lastSeenAt)}`
  ].join(" · ");
}

function fallbackSummary(profile) {
  const facts = [
    ...(profile.ownerNotes || []).map((note) => note.text),
    ...(profile.traits || [])
  ];

  return facts.length > 0 ? facts.join("; ") : "Ainda não aprendi nada sobre essa pessoa.";
}

// The owner's view of the people Steve knows: one short summary per person,
// most active first. Only for the owner's private channel (/people).
class PeopleReportService {
  constructor({ memoryRepository, logger, models }) {
    this.memoryRepository = memoryRepository;
    this.logger = logger;
    this.models = models;
  }

  async writeSummaries(profiles) {
    if (!hasLlmConfig() || profiles.length === 0) {
      return {};
    }

    const result = await createChatCompletionWithFallback({
      primaryModel: this.models.generation,
      temperature: 0.5,
      responseFormat: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: [
            "Você é o Steve, bot de um server de Discord de amigos devs, contando ao dono do server o que sabe de cada pessoa.",
            "Escreva em português do Brasil. Pode ter um toque do seu humor arrogante e elegante, mas nunca depreciativo.",
            "Use só as informações dadas. Não invente nada. Retorne apenas JSON válido."
          ].join(" ")
        },
        {
          role: "user",
          content: [
            "Para cada pessoa, escreva um resumo de 2 a 3 frases (até 400 caracteres): quem ela é no server, do que gosta, como conversa e como se relaciona com você.",
            "Formato: {\"people\":[{\"authorId\":\"...\",\"summary\":\"...\"}]}",
            "Sem travessão, sem emojis.",
            "",
            JSON.stringify({
              people: profiles.map((profile) => ({
                authorId: profile.authorId,
                name: personName(profile),
                messageCount: profile.messageCount || 0,
                timesTalkedToSteve: profile.mentionedAgentCount || 0,
                firstSeen: formatDate(profile.firstSeenAt),
                lastSeen: formatDate(profile.lastSeenAt),
                ownerNotes: (profile.ownerNotes || []).map((note) => note.text),
                traits: profile.traits || []
              }))
            }, null, 2)
          ].join("\n")
        }
      ]
    });

    try {
      const parsed = JSON.parse(result.content);
      const summaries = {};

      for (const person of parsed?.people || []) {
        if (person?.authorId && typeof person.summary === "string") {
          summaries[person.authorId] = truncateAgentText(sanitizeAgentText(person.summary), SUMMARY_MAX_LENGTH);
        }
      }

      return summaries;
    } catch (error) {
      this.logger.warn("People report summaries returned invalid JSON", {
        error: error.message
      });
      return {};
    }
  }

  async buildReport() {
    const memories = await this.memoryRepository.getMemories();
    const allProfiles = Object.values(memories.participant_profiles || {})
      .sort((a, b) => (b.messageCount || 0) - (a.messageCount || 0));
    const reported = allProfiles.filter((profile) => {
      const hasNotes = (profile.traits || []).length > 0 || (profile.ownerNotes || []).length > 0;
      return hasNotes || (profile.messageCount || 0) >= MIN_MESSAGES_FOR_REPORT;
    });
    const quiet = allProfiles.filter((profile) => !reported.includes(profile));

    if (reported.length === 0) {
      return ["Ainda não conheço ninguém por aqui."];
    }

    const summaries = await this.writeSummaries(reported);
    const blocks = reported.map((profile) => {
      const summary = summaries[profile.authorId] || fallbackSummary(profile);
      return `**${personName(profile)}**\n-# ${statsLine(profile)}\n${summary}`;
    });

    if (quiet.length > 0) {
      blocks.push(`-# Com pouca conversa: ${quiet.map(personName).join(", ")}`);
    }

    return packBlocksIntoMessages([`## Quem é quem (${reported.length} pessoas)`, ...blocks]);
  }
}

module.exports = {
  PeopleReportService
};
