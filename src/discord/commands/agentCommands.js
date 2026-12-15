const fs = require("fs/promises");
const path = require("path");
const { paths } = require("../../config/env");

const DISCORD_MESSAGE_LIMIT = 1900;

function memberDisplayName(interaction, optionName) {
  const member = interaction.options.getMember(optionName);
  const user = interaction.options.getUser(optionName, true);
  return member?.displayName || user.globalName || user.username;
}

function formatProfileForOwner(profile, displayName) {
  if (!profile) {
    return `Não sei nada de ${displayName} ainda.`;
  }

  const ownerNotes = (profile.ownerNotes || []).map((note) => `- ${note.text}`);
  const traits = (profile.traits || []).map((trait) => `- ${trait}`);
  const lines = [
    `**${displayName}** (@${profile.authorName})`,
    `Mensagens: ${profile.messageCount || 0}, falou com o Steve: ${profile.mentionedAgentCount || 0} vezes, visto pela última vez: ${String(profile.lastSeenAt || "-").slice(0, 10)}`,
    "",
    "**Notas suas**",
    ownerNotes.length > 0 ? ownerNotes.join("\n") : "- nenhuma",
    "",
    "**O que ele percebeu nas conversas**",
    traits.length > 0 ? traits.join("\n") : "- nada ainda"
  ];
  const content = lines.join("\n");

  return content.length > DISCORD_MESSAGE_LIMIT ? `${content.slice(0, DISCORD_MESSAGE_LIMIT)}...` : content;
}

async function getDefaultPersonaKey(personaRepository) {
  const personas = await personaRepository.listPersonas();
  const enabled = personas.filter((persona) => persona.enabled);
  return enabled[0]?.key || personas[0]?.key || "steve";
}

async function isAdminInteraction(interaction, runtimeConfig) {
  if (!interaction.inGuild()) {
    return false;
  }

  const adminsConfig = runtimeConfig.admins || {};
  const allowedUserIds = adminsConfig.userIds || [];
  const allowedRoleIds = adminsConfig.roleIds || [];

  if (adminsConfig.allowGuildOwner && interaction.guild.ownerId === interaction.user.id) {
    return true;
  }

  if (
    adminsConfig.allowAdministratorPermission &&
    interaction.memberPermissions?.has("Administrator")
  ) {
    return true;
  }

  if (allowedUserIds.includes(interaction.user.id)) {
    return true;
  }

  const memberRoleIds = interaction.member?.roles?.cache?.map((role) => role.id) || [];
  return memberRoleIds.some((roleId) => allowedRoleIds.includes(roleId));
}

async function updatePersonaEnabled(personaKey, enabled) {
  const filePath = path.join(paths.personasDir, `${personaKey}.json`);
  const raw = await fs.readFile(filePath, "utf8");
  const persona = JSON.parse(raw);
  persona.enabled = enabled;
  await fs.writeFile(filePath, JSON.stringify(persona, null, 2));
  return persona;
}

async function silencePersona({ personaKey, minutes, stateRepository }) {
  return stateRepository.updateState((state) => {
    state.agents[personaKey] ||= { channels: {} };
    const until = new Date(Date.now() + minutes * 60 * 1000).toISOString();
    state.agents[personaKey].silencedUntil = until;
    return state;
  });
}

async function handleAgentCommand(interaction, deps) {
  const runtimeConfig = await deps.runtimeRepository.getRuntimeConfig();

  if (!(await isAdminInteraction(interaction, runtimeConfig))) {
    await interaction.reply({
      content: "Sem permissão para administrar persona.",
      ephemeral: true
    });
    return;
  }

  const commandName = interaction.commandName;

  if (commandName === "people") {
    if (interaction.channelId !== runtimeConfig.ownerChannelId) {
      await interaction.reply({
        content: "Esse comando só funciona no canal privado do dono.",
        ephemeral: true
      });
      return;
    }

    await interaction.deferReply();

    const reportMessages = await deps.peopleReportService.buildReport();
    await interaction.editReply({
      content: reportMessages[0],
      allowedMentions: { parse: [] }
    });

    for (const content of reportMessages.slice(1)) {
      await interaction.followUp({
        content,
        allowedMentions: { parse: [] }
      });
    }
    return;
  }

  if (commandName === "agent-status") {
    const personas = await deps.personaRepository.listPersonas();
    const state = await deps.stateRepository.getState();
    const summary = personas
      .map((persona) => {
        const silencedUntil = state.agents?.[persona.key]?.silencedUntil || "ativo";
        return `- ${persona.key}: enabled=${persona.enabled} silenceUntil=${silencedUntil}`;
      })
      .join("\n");

    await interaction.reply({
      content: `Status atual:\n${summary || "nenhuma persona"}`,
      ephemeral: true
    });
    return;
  }

  if (commandName === "agent-enable") {
    const personaKey = interaction.options.getString("persona", true);
    const persona = await updatePersonaEnabled(personaKey, true);
    await interaction.reply({
      content: `${persona.displayName} habilitado.`,
      ephemeral: true
    });
    return;
  }

  if (commandName === "agent-disable") {
    const personaKey = interaction.options.getString("persona", true);
    const persona = await updatePersonaEnabled(personaKey, false);
    await interaction.reply({
      content: `${persona.displayName} desabilitado.`,
      ephemeral: true
    });
    return;
  }

  if (commandName === "agent-silence") {
    const personaKey = interaction.options.getString("persona", true);
    const minutes = interaction.options.getInteger("minutes", true);
    await silencePersona({
      personaKey,
      minutes,
      stateRepository: deps.stateRepository
    });
    await interaction.reply({
      content: `${personaKey} silenciado por ${minutes} min.`,
      ephemeral: true
    });
    return;
  }

  if (commandName === "agent-speak") {
    const personaKey = await getDefaultPersonaKey(deps.personaRepository);
    await interaction.reply({
      content: `Forçando fala de ${personaKey} neste canal.`,
      ephemeral: true
    });
    await deps.spontaneousAgentService.runCycle(interaction.client, {
      force: true,
      personaKey,
      channelId: interaction.channelId
    });
    return;
  }

  if (commandName === "agent-poll") {
    const personaKey = await getDefaultPersonaKey(deps.personaRepository);
    await interaction.reply({
      content: `Publicando poll manual de ${personaKey} neste canal.`,
      ephemeral: true
    });
    await deps.weeklyPollService.publishManualPoll(interaction.client, {
      personaKey,
      channelId: interaction.channelId
    });
    return;
  }

  if (commandName === "agent-intro") {
    const personaKey = await getDefaultPersonaKey(deps.personaRepository);
    await interaction.reply({
      content: `Publicando apresentação de ${personaKey} no canal de introductions.`,
      ephemeral: true
    });
    await deps.introductionService.publishIntroduction(interaction.client, {
      personaKey
    });
    return;
  }

  if (commandName === "agent-profile") {
    const user = interaction.options.getUser("pessoa", true);
    const memories = await deps.memoryRepository.getMemories();
    const profile = memories.participant_profiles?.[user.id];

    await interaction.reply({
      content: formatProfileForOwner(profile, memberDisplayName(interaction, "pessoa")),
      ephemeral: true
    });
    return;
  }

  if (commandName === "agent-remember") {
    const user = interaction.options.getUser("pessoa", true);
    const text = interaction.options.getString("nota", true).trim();
    const displayName = memberDisplayName(interaction, "pessoa");

    await deps.memoryRepository.addOwnerNote({
      authorId: user.id,
      authorName: user.username,
      displayName,
      text,
      createdAt: new Date().toISOString()
    });
    await interaction.reply({
      content: `Anotado sobre ${displayName}: ${text}`,
      ephemeral: true
    });
    return;
  }

  if (commandName === "agent-forget") {
    const user = interaction.options.getUser("pessoa", true);
    const displayName = memberDisplayName(interaction, "pessoa");
    const forgotten = await deps.memoryRepository.forgetParticipant(user.id);

    await interaction.reply({
      content: forgotten
        ? `Esqueci o que tinha aprendido sobre ${displayName}.`
        : `Não tinha nada guardado sobre ${displayName}.`,
      ephemeral: true
    });
    return;
  }

  if (commandName === "agent-news") {
    await interaction.reply({
      content: "Montando o resumo de notícias de IA para este canal.",
      ephemeral: true
    });

    const published = await deps.aiNewsService.publishManualNews(interaction.client, {
      channelId: interaction.channelId
    });

    if (!published) {
      await interaction.followUp({
        content: "Nenhuma notícia forte o suficiente apareceu agora.",
        ephemeral: true
      });
      return;
    }

    await interaction.followUp({
      content: "Resumo publicado neste canal.",
      ephemeral: true
    });
  }
}

module.exports = {
  handleAgentCommand
};
