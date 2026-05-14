const { openRouter } = require("../config/env");
const { createChatCompletionWithFallback } = require("../llm/openRouterClient");
const { buildDecisionPrompt } = require("../llm/prompts");
const { weightedChoice } = require("../utils/random");
const { currentHourInTimezone, dateKey, isHourWithinWindow, minutesSince } = require("../utils/time");

function parseJsonSafely(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

function getWeights(persona, runtimeConfig) {
  return persona.weights || runtimeConfig.spontaneousWeights || {};
}

function allowedModesForTrigger(triggerType) {
  if (triggerType === "spontaneous") {
    return new Set(["short_comment", "reflection", "silence"]);
  }

  if (triggerType === "ambient_question") {
    return new Set(["direct_reply", "silence"]);
  }

  return new Set(["direct_reply", "short_comment", "reflection", "silence"]);
}

function normalizeDecision(triggerType, decision) {
  const allowedModes = allowedModesForTrigger(triggerType);
  const mode = allowedModes.has(decision.mode) ? decision.mode : "silence";

  return {
    ...decision,
    mode,
    shouldSpeak: mode !== "silence" && Boolean(decision.shouldSpeak)
  };
}

function isHotConversation(recentMessages, runtimeConfig) {
  const hotConfig = runtimeConfig.hotConversation;

  if (!hotConfig?.enabled) {
    return false;
  }

  const windowMinutes = hotConfig.windowMinutes || 30;
  const minMessages = hotConfig.minMessages || 8;
  const minHumanMessages = hotConfig.minHumanMessages || 6;
  const recentWindowMessages = recentMessages.filter(
    (message) => minutesSince(message.createdAt) <= windowMinutes
  );
  const recentHumanMessages = recentWindowMessages.filter(
    (message) => message.sourceType !== "agent"
  );

  return recentWindowMessages.length >= minMessages
    && recentHumanMessages.length >= minHumanMessages;
}

function checkDeterministicGuards({ persona, channelConfig, runtimeConfig, state, channelId, recentMessages, triggerType }) {
  if (!persona?.enabled) {
    return { blocked: true, reason: "persona_disabled", mode: "silence" };
  }

  const personaState = state.agents?.[persona.key];

  if (personaState?.silencedUntil && new Date(personaState.silencedUntil).getTime() > Date.now()) {
    return { blocked: true, reason: "persona_silenced", mode: "silence" };
  }

  if (!channelConfig) {
    return { blocked: true, reason: "channel_not_configured", mode: "silence" };
  }

  if (triggerType === "direct_mention" && !channelConfig.allowMentions) {
    return { blocked: true, reason: "mentions_disabled", mode: "silence" };
  }

  if (triggerType === "spontaneous" && !channelConfig.allowSpontaneous) {
    return { blocked: true, reason: "spontaneous_disabled", mode: "silence" };
  }

  if (triggerType === "ambient_question" && !runtimeConfig.ambientReplies?.enabled) {
    return { blocked: true, reason: "ambient_replies_disabled", mode: "silence" };
  }

  if (triggerType === "spontaneous") {
    const activeHours = runtimeConfig.spontaneousActiveHours;

    if (activeHours) {
      const timezone = runtimeConfig.timezone || "UTC";
      const currentHour = currentHourInTimezone(timezone);

      if (!isHourWithinWindow(currentHour, activeHours.start, activeHours.end)) {
        return { blocked: true, reason: "outside_spontaneous_hours", mode: "silence" };
      }
    }

    if (recentMessages.length < runtimeConfig.limits.minRecentMessagesForSpontaneous) {
      return { blocked: true, reason: "not_enough_recent_messages", mode: "silence" };
    }

    const agentState = personaState?.channels?.[channelId];
    const channelState = state.channels?.[channelId];
    const lastMessage = recentMessages[recentMessages.length - 1];
    const hotConversation = isHotConversation(recentMessages, runtimeConfig);
    const samePersonaCooldown = hotConversation
      ? (runtimeConfig.hotConversation.samePersonaCooldownMinutes || persona.cooldownMinutes || runtimeConfig.limits.samePersonaPerChannelCooldownMinutes)
      : (persona.cooldownMinutes || runtimeConfig.limits.samePersonaPerChannelCooldownMinutes);
    const anyAgentCooldown = hotConversation
      ? (runtimeConfig.hotConversation.anyAgentCooldownMinutes || runtimeConfig.limits.anyAgentPerChannelCooldownMinutes)
      : runtimeConfig.limits.anyAgentPerChannelCooldownMinutes;
    const dailyLimit = channelConfig.maxSpontaneousPerDay || runtimeConfig.limits.maxSpontaneousPerChannelPerDay;
    const todayCount = channelState?.spontaneousCountsByDate?.[dateKey()] || 0;

    if (lastMessage?.sourceType === "agent" && lastMessage?.agentKey === persona.key) {
      return { blocked: true, reason: "same_persona_last_message", mode: "silence" };
    }

    if (minutesSince(agentState?.lastSpontaneousAt) < samePersonaCooldown) {
      return { blocked: true, reason: "same_persona_cooldown", mode: "silence" };
    }

    if (minutesSince(channelState?.lastAnyAgentMessageAt) < anyAgentCooldown) {
      return { blocked: true, reason: "channel_agent_cooldown", mode: "silence" };
    }

    if (todayCount >= dailyLimit) {
      return { blocked: true, reason: "channel_daily_limit", mode: "silence" };
    }
  }

  if (triggerType === "ambient_question") {
    if (recentMessages.length < (runtimeConfig.limits.minRecentMessagesForAmbientReply || 5)) {
      return { blocked: true, reason: "not_enough_recent_messages", mode: "silence" };
    }

    const agentState = personaState?.channels?.[channelId];
    const channelState = state.channels?.[channelId];
    const samePersonaCooldown = runtimeConfig.limits.samePersonaAmbientReplyCooldownMinutes || 240;
    const anyAgentCooldown = runtimeConfig.limits.anyAgentPerChannelCooldownMinutes || 30;
    const dailyLimit = runtimeConfig.limits.maxAmbientRepliesPerChannelPerDay || 1;
    const todayCount = channelState?.ambientReplyCountsByDate?.[dateKey()] || 0;

    if (minutesSince(agentState?.lastAmbientReplyAt) < samePersonaCooldown) {
      return { blocked: true, reason: "ambient_reply_cooldown", mode: "silence" };
    }

    if (minutesSince(channelState?.lastAnyAgentMessageAt) < anyAgentCooldown) {
      return { blocked: true, reason: "channel_agent_cooldown", mode: "silence" };
    }

    if (todayCount >= dailyLimit) {
      return { blocked: true, reason: "ambient_reply_daily_limit", mode: "silence" };
    }
  }

  return { blocked: false };
}

function heuristicDecision({ persona, runtimeConfig, activityLevel, triggerType }) {
  if (triggerType === "ambient_question") {
    const probability = runtimeConfig.ambientReplies?.probability ?? 0.12;
    const shouldSpeak = Math.random() < probability;

    return {
      shouldSpeak,
      mode: shouldSpeak ? "direct_reply" : "silence",
      confidence: shouldSpeak ? 0.58 : 0.72,
      reason: "heuristic_ambient_question"
    };
  }

  const weights = { ...getWeights(persona, runtimeConfig) };
  weights.new_topic = 0;

  if (activityLevel === "high") {
    weights.silence = Math.max(weights.silence || 0, 0.85);
  }

  if (activityLevel === "low") {
    weights.reflection = Math.max(weights.reflection || 0, 0.12);
  }

  const mode = weightedChoice(weights) || "silence";

  return {
    shouldSpeak: mode !== "silence",
    mode,
    confidence: mode === "silence" ? 0.7 : 0.62,
    reason: `heuristic_${activityLevel}`
  };
}

async function llmDecision({ persona, topic, activityLevel, recentContext, summary, triggerType }) {
  if (!openRouter.apiKey || !openRouter.decisionModel) {
    return null;
  }

  const prompt = buildDecisionPrompt({
    persona,
    topic,
    activityLevel,
    recentContext,
    summary,
    triggerType
  });

  const result = await createChatCompletionWithFallback({
    primaryModel: openRouter.decisionModel,
    temperature: 0.2,
    responseFormat: { type: "json_object" },
    messages: [{ role: "user", content: prompt }]
  });

  return parseJsonSafely(result.content);
}

async function runDecisionEngine(input) {
  const guard = checkDeterministicGuards(input);

  if (guard.blocked) {
    return {
      shouldSpeak: false,
      mode: guard.mode,
      confidence: 0.99,
      reason: guard.reason,
      blockedByRule: guard.reason
    };
  }

  if (input.triggerType === "direct_mention") {
    return {
      shouldSpeak: true,
      mode: "direct_reply",
      confidence: 0.99,
      reason: "direct_mention"
    };
  }

  if (input.runtimeConfig.decisionProvider !== "heuristic") {
    try {
      const llm = await llmDecision(input);

      if (llm && typeof llm.shouldSpeak === "boolean" && llm.mode) {
        return normalizeDecision(input.triggerType, {
          shouldSpeak: llm.shouldSpeak,
          mode: llm.mode,
          confidence: llm.confidence || 0.6,
          reason: llm.reason || "llm_decision"
        });
      }
    } catch (error) {
      return {
        ...heuristicDecision(input),
        reason: "llm_failed_fallback_heuristic",
        meta: { error: error.message }
      };
    }
  }

  return normalizeDecision(input.triggerType, heuristicDecision(input));
}

module.exports = {
  runDecisionEngine
};
