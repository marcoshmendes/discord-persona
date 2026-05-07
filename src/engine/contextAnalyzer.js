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
  "já"
]);

function tokenize(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

function detectDominantTopic(messages) {
  const counts = new Map();

  for (const message of messages) {
    for (const token of tokenize(message.content || "")) {
      counts.set(token, (counts.get(token) || 0) + 1);
    }
  }

  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return sorted[0]?.[0] || "general";
}

function detectActivityLevel(messages) {
  if (messages.length >= 20) {
    return "high";
  }

  if (messages.length >= 8) {
    return "medium";
  }

  return "low";
}

function buildRecentContext(messages) {
  return messages
    .map((message) => `${message.authorName || message.agentKey || "unknown"}: ${message.content}`)
    .join("\n");
}

module.exports = {
  detectDominantTopic,
  detectActivityLevel,
  buildRecentContext
};
