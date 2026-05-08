const { paths } = require("../config/env");
const { readJson, writeJson } = require("../storage/files");

const STOPWORDS = new Set([
  "de",
  "da",
  "do",
  "das",
  "dos",
  "a",
  "o",
  "e",
  "é",
  "em",
  "um",
  "uma",
  "pra",
  "para",
  "que",
  "na",
  "no",
  "com",
  "os",
  "as",
  "se",
  "por",
  "mas",
  "ou",
  "como",
  "isso",
  "essa",
  "esse",
  "mais",
  "menos",
  "muito",
  "sobre"
]);

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 4 && !STOPWORDS.has(token));
}

function looksLikeQuestion(text) {
  const normalized = String(text || "").trim().toLowerCase();
  return normalized.includes("?")
    || /^(como|qual|quais|por que|porque|vale|compensa|algu[eé]m|tem|d[aá] pra)\b/.test(normalized);
}

function sortObjectEntriesByValue(object) {
  return Object.entries(object || {}).sort((a, b) => b[1] - a[1]);
}

async function getMemories() {
  return readJson(paths.memoriesFile, {
    server_profile: [],
    persona_notes: {},
    channel_notes: {},
    participant_profiles: {}
  });
}

async function saveMemories(memories) {
  await writeJson(paths.memoriesFile, memories);
}

async function updateParticipantProfile({ authorId, authorName, channelId, content, createdAt, mentionedAgentKeys = [] }) {
  if (!authorId || !authorName || !content) {
    return null;
  }

  const memories = await getMemories();
  memories.participant_profiles ||= {};

  const profile = memories.participant_profiles[authorId] || {
    authorId,
    authorName,
    firstSeenAt: createdAt,
    lastSeenAt: createdAt,
    messageCount: 0,
    questionCount: 0,
    mentionedAgentCount: 0,
    totalWords: 0,
    keywordCounts: {},
    channels: {}
  };

  profile.authorName = authorName;
  profile.lastSeenAt = createdAt;
  profile.messageCount += 1;
  profile.totalWords += String(content).trim().split(/\s+/).filter(Boolean).length;

  if (looksLikeQuestion(content)) {
    profile.questionCount += 1;
  }

  if (mentionedAgentKeys.length > 0) {
    profile.mentionedAgentCount += 1;
  }

  profile.channels[channelId] ||= {
    messageCount: 0,
    lastSeenAt: createdAt
  };
  profile.channels[channelId].messageCount += 1;
  profile.channels[channelId].lastSeenAt = createdAt;

  for (const token of tokenize(content)) {
    profile.keywordCounts[token] = (profile.keywordCounts[token] || 0) + 1;
  }

  profile.keywordCounts = Object.fromEntries(sortObjectEntriesByValue(profile.keywordCounts).slice(0, 40));
  memories.participant_profiles[authorId] = profile;

  await saveMemories(memories);
  return profile;
}

module.exports = {
  getMemories,
  saveMemories,
  updateParticipantProfile
};
