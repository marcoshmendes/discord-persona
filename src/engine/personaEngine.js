function buildParticipantNotes(memories, channelId, recentMessages = []) {
  const profiles = memories.participant_profiles || {};
  const recentCounts = new Map();

  for (const message of recentMessages) {
    if (message.sourceType !== "human" || !message.authorId) {
      continue;
    }

    recentCounts.set(message.authorId, (recentCounts.get(message.authorId) || 0) + 1);
  }

  return [...recentCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([authorId]) => profiles[authorId])
    .filter(Boolean)
    .map((profile) => {
      const channelStats = profile.channels?.[channelId];
      const topKeywords = Object.entries(profile.keywordCounts || {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([keyword]) => keyword);
      const avgWords = profile.messageCount > 0 ? profile.totalWords / profile.messageCount : 0;
      const traits = [];

      if (topKeywords.length > 0) {
        traits.push(`fala bastante sobre ${topKeywords.join(", ")}`);
      }

      if (profile.questionCount >= 3 || profile.questionCount / Math.max(profile.messageCount, 1) >= 0.25) {
        traits.push("costuma fazer perguntas com frequência");
      }

      if (avgWords >= 18) {
        traits.push("costuma escrever mensagens longas");
      } else if (avgWords > 0 && avgWords <= 7) {
        traits.push("costuma ser breve");
      }

      if (channelStats?.messageCount >= 10) {
        traits.push("é uma presença recorrente neste canal");
      }

      if (traits.length === 0) {
        return `${profile.authorName}: participante frequente deste canal.`;
      }

      return `${profile.authorName}: ${traits.join("; ")}.`;
    });
}

function buildPersonaContext(persona, memories, channelId, recentMessages = []) {
  const personaNotes = memories.persona_notes?.[persona.key] || [];
  const channelNotes = memories.channel_notes?.[channelId] || [];
  const participantNotes = buildParticipantNotes(memories, channelId, recentMessages);

  return {
    systemPrompt: persona.systemPrompt,
    persona,
    memories: {
      serverProfile: memories.server_profile || [],
      personaNotes,
      channelNotes,
      participantNotes
    }
  };
}

module.exports = {
  buildPersonaContext
};
