const { truncateAgentText } = require("../../utils/textSanitizer");

async function sendMessage(channel, content, options = {}) {
  const normalized = truncateAgentText(content, options.maxLength);
  return channel.send({ content: normalized });
}

module.exports = {
  sendMessage
};
