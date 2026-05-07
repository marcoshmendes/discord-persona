const { handleAgentCommand } = require("../commands/agentCommands");

async function handleInteractionCreate(interaction, deps) {
  if (!interaction.isChatInputCommand()) {
    return;
  }

  await handleAgentCommand(interaction, deps);
}

module.exports = {
  handleInteractionCreate
};
