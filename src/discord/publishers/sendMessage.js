async function sendMessage(channel, content) {
  return channel.send({ content });
}

module.exports = {
  sendMessage
};
