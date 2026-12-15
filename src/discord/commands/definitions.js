const { PermissionFlagsBits, SlashCommandBuilder } = require("discord.js");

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
    .setDescription("Publica agora o resumo de notícias de IA no canal atual"),
  // Hidden from members without Administrator; the handler also requires
  // the owner and runtime.ownerChannelId.
  new SlashCommandBuilder()
    .setName("people")
    .setDescription("Resumo do que o Steve sabe de cada participante")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder()
    .setName("agent-profile")
    .setDescription("Mostra o que o Steve sabe de uma pessoa")
    .addUserOption((option) =>
      option.setName("pessoa").setDescription("Quem").setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("agent-remember")
    .setDescription("Ensina ao Steve um fato sobre uma pessoa")
    .addUserOption((option) =>
      option.setName("pessoa").setDescription("Quem").setRequired(true)
    )
    .addStringOption((option) =>
      option.setName("nota").setDescription("O que ele deve saber").setRequired(true).setMaxLength(200)
    ),
  new SlashCommandBuilder()
    .setName("agent-forget")
    .setDescription("Apaga o que o Steve aprendeu sobre uma pessoa")
    .addUserOption((option) =>
      option.setName("pessoa").setDescription("Quem").setRequired(true)
    ),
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
