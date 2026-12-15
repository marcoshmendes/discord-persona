// Discord caps a message at 2000 characters.
const DISCORD_MESSAGE_LIMIT = 1900;

// Joins text blocks into as few messages as fit, splitting between blocks,
// never inside one.
function packBlocksIntoMessages(blocks, limit = DISCORD_MESSAGE_LIMIT) {
  const messages = [];
  let current = "";

  for (const block of blocks) {
    const joined = current ? `${current}\n\n${block}` : block;

    if (joined.length > limit && current) {
      messages.push(current);
      current = block;
    } else {
      current = joined;
    }
  }

  if (current) {
    messages.push(current);
  }

  return messages;
}

module.exports = {
  DISCORD_MESSAGE_LIMIT,
  packBlocksIntoMessages
};
