const {
  Client,
  GatewayIntentBits,
  Partials
} = require("discord.js");
const { discord } = require("../config/env");
const { commandDefinitions } = require("./commands/definitions");

function createDiscordClient(deps) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.MessageContent
    ],
    partials: [Partials.Channel, Partials.Message, Partials.Reaction]
  });

  client.once("clientReady", async () => {
    deps.logger.info("Discord client ready", {
      user: client.user?.tag
    });

    if (discord.guildId) {
      try {
        const guild = await client.guilds.fetch(discord.guildId);
        await guild.commands.set(commandDefinitions);
        deps.logger.info("Guild commands registered", {
          guildId: discord.guildId,
          count: commandDefinitions.length
        });
      } catch (error) {
        deps.logger.warn("Guild command registration skipped", {
          guildId: discord.guildId,
          error: error.message
        });
      }
    }
  });

  client.on("messageCreate", async (message) => {
    try {
      await deps.messageListener(message);
    } catch (error) {
      deps.logger.error("messageCreate handler failed", {
        error: error.message
      });
    }
  });

  client.on("interactionCreate", async (interaction) => {
    try {
      await deps.interactionListener(interaction);
    } catch (error) {
      deps.logger.error("interactionCreate handler failed", {
        error: error.message
      });
    }
  });

  client.on("messageReactionAdd", async (reaction, user) => {
    try {
      await deps.reactionListener(reaction, user);
    } catch (error) {
      deps.logger.error("messageReactionAdd handler failed", {
        error: error.message
      });
    }
  });

  return client;
}

module.exports = {
  createDiscordClient
};
