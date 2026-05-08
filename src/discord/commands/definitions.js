const { SlashCommandBuilder } = require("discord.js");

const commandBuilders = [
  new SlashCommandBuilder().setName("agent-status").setDescription("Mostra status do bot e personas"),
  new SlashCommandBuilder()
    .setName("agent-enable")
    .setDescription("Habilita uma persona")
    .addStringOption((option) =>
      option.setName("persona").setDescription("Chave da persona").setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("agent-disable")
    .setDescription("Desabilita uma persona")
    .addStringOption((option) =>
      option.setName("persona").setDescription("Chave da persona").setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("agent-speak")
    .setDescription("Força uma fala da persona ativa no canal atual"),
  new SlashCommandBuilder()
    .setName("agent-poll")
    .setDescription("Publica uma poll manual da persona ativa no canal atual"),
  new SlashCommandBuilder()
    .setName("agent-intro")
    .setDescription("Publica apresentação da persona ativa no canal de introductions"),
  new SlashCommandBuilder()
    .setName("agent-news")
    .setDescription("Busca e publica manualmente uma notícia relevante de IA no canal atual"),
  new SlashCommandBuilder()
    .setName("agent-silence")
    .setDescription("Silencia uma persona por minutos")
    .addStringOption((option) =>
      option.setName("persona").setDescription("Chave da persona").setRequired(true)
    )
    .addIntegerOption((option) =>
      option.setName("minutes").setDescription("Duração em minutos").setRequired(true).setMinValue(1)
    )
];

module.exports = {
  commandDefinitions: commandBuilders.map((builder) => builder.toJSON())
};
