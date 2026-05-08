const { sanitizeAgentText } = require("../../utils/textSanitizer");

async function sendMessage(channel, content) {
  return channel.send({ content: sanitizeAgentText(content) });
}

module.exports = {
  sendMessage
};
