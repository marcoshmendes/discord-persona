function sanitizeAgentText(content) {
  return String(content || "")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\s{2,}/g, " ")
    .replace(/ ,/g, ",")
    .trim();
}

module.exports = {
  sanitizeAgentText
};
