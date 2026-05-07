async function handleMessageCreate(message, deps) {
  if (!message.inGuild() || message.author.bot) {
    return;
  }

  const personas = await deps.personaRepository.listPersonas();
  const botWasMentioned = message.mentions.users.has(deps.client.user.id);
  let mentionedAgentKeys = personas
    .filter((persona) => message.content.toLowerCase().includes(`@${persona.displayName.toLowerCase()}`))
    .map((persona) => persona.key);

  if (mentionedAgentKeys.length === 0 && botWasMentioned) {
    const enabledPersonas = personas.filter((persona) => persona.enabled);

    if (enabledPersonas.length === 1) {
      mentionedAgentKeys = [enabledPersonas[0].key];
    }
  }

  await deps.messageIngestionService.ingestDiscordMessage(message, mentionedAgentKeys);

  if (mentionedAgentKeys.length === 0) {
    return;
  }

  const persona = await deps.personaRepository.getPersonaByKey(mentionedAgentKeys[0]);
  const channelConfig = await deps.channelRepository.getChannelById(message.channelId);
  const runtimeConfig = await deps.runtimeRepository.getRuntimeConfig();
  const state = await deps.stateRepository.getState();

  const decision = await deps.decisionEngine.runDecisionEngine({
    persona,
    channelConfig,
    runtimeConfig,
    state,
    channelId: message.channelId,
    recentMessages: [],
    triggerType: "direct_mention",
    topic: "direct_mention",
    activityLevel: "medium",
    recentContext: "",
    summary: ""
  });

  await deps.eventRepository.saveEvent({
    type: "direct_mention_decision",
    triggerType: "direct_mention",
    agentKey: persona.key,
    channelId: message.channelId,
    mode: decision.mode,
    confidence: decision.confidence,
    reason: decision.reason,
    blockedByRule: decision.blockedByRule || null,
    published: false
  });

  if (!decision.shouldSpeak) {
    return;
  }

  await deps.directReplyService.handleMention({
    message,
    persona,
    decision
  });
}

module.exports = {
  handleMessageCreate
};
