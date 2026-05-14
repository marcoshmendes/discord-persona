const { buildRecentContext, detectActivityLevel, detectDominantTopic } = require("../../engine/contextAnalyzer");

function looksLikeAmbientQuestion(content) {
  const normalized = String(content || "").trim().toLowerCase();
  return normalized.includes("?")
    || /^(como|qual|quais|por que|porque|vale|compensa|tem|algu[eé]m|d[aá] pra)\b/.test(normalized);
}

async function getReplyTargetAgentKey(message, deps) {
  const replyToMessageId = message.reference?.messageId;

  if (!replyToMessageId) {
    return null;
  }

  const referencedMessage = await deps.messageRepository.findMessageByDiscordMessageId(replyToMessageId);
  return referencedMessage?.sourceType === "agent" ? referencedMessage.agentKey : null;
}

async function handleMessageCreate(message, deps) {
  if (!message.inGuild() || message.author.bot) {
    return;
  }

  const channelConfig = await deps.channelRepository.getChannelById(message.channelId);

  const personas = await deps.personaRepository.listPersonas();
  const botWasMentioned = message.mentions.users.has(deps.client.user.id);
  const replyTargetAgentKey = await getReplyTargetAgentKey(message, deps);
  let mentionedAgentKeys = personas
    .filter((persona) => message.content.toLowerCase().includes(`@${persona.displayName.toLowerCase()}`))
    .map((persona) => persona.key);

  if (mentionedAgentKeys.length === 0 && replyTargetAgentKey) {
    mentionedAgentKeys = [replyTargetAgentKey];
  }

  if (mentionedAgentKeys.length === 0 && botWasMentioned) {
    const enabledPersonas = personas.filter((persona) => persona.enabled);

    if (enabledPersonas.length === 1) {
      mentionedAgentKeys = [enabledPersonas[0].key];
    }
  }

  await deps.messageIngestionService.ingestDiscordMessage(message, mentionedAgentKeys);

  if (mentionedAgentKeys.length === 0) {
    if (channelConfig?.allowReactions) {
      await deps.reactionService.maybeReactToMessage(message);
    }

    if (!channelConfig?.allowObservation) {
      return;
    }

    if (!looksLikeAmbientQuestion(message.content)) {
      return;
    }

    const enabledPersonas = personas.filter((persona) => persona.enabled);
    const persona = enabledPersonas[0];

    if (!persona) {
      return;
    }
    const runtimeConfig = await deps.runtimeRepository.getRuntimeConfig();
    const state = await deps.stateRepository.getState();
    const recentMessages = await deps.messageRepository.listRecentMessagesByChannel(
      message.channelId,
      runtimeConfig.messageHistoryLimit
    );
    const decision = await deps.decisionEngine.runDecisionEngine({
      persona,
      channelConfig,
      runtimeConfig,
      state,
      channelId: message.channelId,
      recentMessages,
      triggerType: "ambient_question",
      topic: detectDominantTopic(recentMessages),
      activityLevel: detectActivityLevel(recentMessages),
      recentContext: buildRecentContext(recentMessages),
      summary: ""
    });

    await deps.eventRepository.saveEvent({
      type: "ambient_question_decision",
      triggerType: "ambient_question",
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
      decision,
      modeOverride: "ambient_reply",
      triggerType: "ambient_question",
      promptTopic: "ambient_question"
    });
    return;
  }

  const persona = await deps.personaRepository.getPersonaByKey(mentionedAgentKeys[0]);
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
