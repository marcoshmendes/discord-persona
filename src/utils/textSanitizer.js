function sanitizeAgentText(content) {
  return String(content || "")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\s{2,}/g, " ")
    .replace(/ ,/g, ",")
    .trim();
}

function truncateAgentText(content, maxLength) {
  const normalized = sanitizeAgentText(content);

  if (!Number.isInteger(maxLength) || maxLength <= 0 || normalized.length <= maxLength) {
    return normalized;
  }

  if (maxLength <= 3) {
    return normalized.slice(0, maxLength);
  }

  const hardLimit = maxLength - 3;
  const sliced = normalized.slice(0, hardLimit);
  const lastSpace = sliced.lastIndexOf(" ");
  const cutoff = lastSpace >= Math.floor(hardLimit * 0.6) ? lastSpace : hardLimit;

  return `${sliced.slice(0, cutoff).trim()}...`;
}

module.exports = {
  sanitizeAgentText,
  truncateAgentText
};
