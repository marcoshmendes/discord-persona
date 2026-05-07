async function handleMessageReactionAdd(reaction, user, deps) {
  await deps.reactionService.maybeReactToReaction(reaction, user);
}

module.exports = {
  handleMessageReactionAdd
};
