const MAX_PEOPLE_IN_CONTEXT = 6;
const MIN_MESSAGES_TO_COUNT_AS_REGULAR = 5;

function personName(profile) {
  if (profile.displayName && profile.displayName !== profile.authorName) {
    return `${profile.displayName} (@${profile.authorName})`;
  }

  return profile.authorName;
}

function describeRelationship(profile) {
  const mentions = profile.mentionedAgentCount || 0;

  if (mentions === 0) {
    return "nunca falou diretamente com você";
  }

  if (mentions >= 20) {
    return `fala com você com frequência (${mentions} vezes)`;
  }

  return `já falou com você ${mentions} ${mentions === 1 ? "vez" : "vezes"}`;
}

// Used only while Steve has not learned traits about someone yet.
function describeFromStats(profile, channelId) {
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

  return traits;
}

function describeParticipant(profile, channelId, isSpeaker) {
  const ownerNotes = (profile.ownerNotes || []).map((note) => note.text);
  const learnedTraits = profile.traits?.length > 0 ? profile.traits : describeFromStats(profile, channelId);
  const facts = [...ownerNotes, ...learnedTraits, describeRelationship(profile)];
  const label = isSpeaker ? `${personName(profile)}, quem está falando com você agora` : personName(profile);

  return `${label}: ${facts.join("; ")}.`;
}

function profileIsNamedInText(profile, text) {
  const normalizedText = String(text || "").toLowerCase();
  const names = [profile.displayName, profile.authorName]
    .filter(Boolean)
    .map((name) => name.toLowerCase().split(/\s+/)[0])
    .filter((name) => name.length >= 4);

  return names.some((name) => normalizedText.includes(name));
}

// People Steve should keep in mind: whoever is talking to him, whoever is
// mentioned or named in the message, then whoever spoke most recently.
function buildParticipantNotes(memories, channelId, recentMessages = [], focus = {}) {
  const profiles = memories.participant_profiles || {};
  const recentCounts = new Map();

  for (const message of recentMessages) {
    if (message.sourceType !== "human" || !message.authorId) {
      continue;
    }

    recentCounts.set(message.authorId, (recentCounts.get(message.authorId) || 0) + 1);
  }

  const recentAuthorIds = [...recentCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([authorId]) => authorId);
  const namedAuthorIds = Object.values(profiles)
    .filter((profile) => profileIsNamedInText(profile, focus.messageText))
    .map((profile) => profile.authorId);
  const orderedIds = [
    focus.speakerId,
    ...(focus.mentionedUserIds || []),
    ...namedAuthorIds,
    ...recentAuthorIds
  ].filter(Boolean);
  const uniqueIds = [...new Set(orderedIds)].slice(0, MAX_PEOPLE_IN_CONTEXT);

  return uniqueIds
    .map((authorId) => profiles[authorId])
    .filter(Boolean)
    .map((profile) => describeParticipant(profile, channelId, profile.authorId === focus.speakerId));
}

function buildQuietMembersNote(memories) {
  const quietNames = Object.values(memories.participant_profiles || {})
    .filter((profile) => (profile.messageCount || 0) >= MIN_MESSAGES_TO_COUNT_AS_REGULAR)
    .filter((profile) => !profile.mentionedAgentCount)
    .map(personName);

  if (quietNames.length === 0) {
    return [];
  }

  return [`Frequentam o server mas nunca falaram com você: ${quietNames.join(", ")}.`];
}

function buildPersonaContext(persona, memories, channelId, recentMessages = [], focus = {}) {
  const personaNotes = memories.persona_notes?.[persona.key] || [];
  const channelNotes = memories.channel_notes?.[channelId] || [];
  const participantNotes = [
    ...buildParticipantNotes(memories, channelId, recentMessages, focus),
    ...buildQuietMembersNote(memories)
  ];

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
