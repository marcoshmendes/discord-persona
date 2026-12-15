// Discord caps a message at 2000 characters.
const DISCORD_MESSAGE_LIMIT = 1900;

// Discord shows consecutive messages from the same author glued together and
// trims leading blank lines, so a continuation message starts with a line
// holding only a zero-width space: it renders as the blank line between
// blocks that the split removed.
const CONTINUATION_SPACER = "​\n";

// Joins text blocks into as few messages as fit, splitting between blocks,
// never inside one.
function packBlocksIntoMessages(blocks, limit = DISCORD_MESSAGE_LIMIT) {
  const messages = [];
  let current = "";

  for (const block of blocks) {
    const joined = current ? `${current}\n\n${block}` : block;

    if (joined.length > limit && current) {
      messages.push(current);
      current = `${CONTINUATION_SPACER}${block}`;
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
