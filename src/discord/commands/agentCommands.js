const fs = require("fs/promises");
const path = require("path");
const { paths } = require("../../config/env");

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

  if (commandName === "agent-news") {
    await interaction.reply({
      content: "Buscando uma notícia relevante de IA para este canal.",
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
      content: "Notícia publicada neste canal.",
      ephemeral: true
    });
  }
}

module.exports = {
  handleAgentCommand
};
