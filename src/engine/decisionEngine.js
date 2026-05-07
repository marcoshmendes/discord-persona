const { openRouter } = require("../config/env");
const { createChatCompletionWithFallback } = require("../llm/openRouterClient");
const { buildDecisionPrompt } = require("../llm/prompts");
const { weightedChoice } = require("../utils/random");
const { dateKey, minutesSince } = require("../utils/time");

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

  if (triggerType === "spontaneous") {
    if (recentMessages.length < runtimeConfig.limits.minRecentMessagesForSpontaneous) {
      return { blocked: true, reason: "not_enough_recent_messages", mode: "silence" };
    }

    const agentState = personaState?.channels?.[channelId];
    const channelState = state.channels?.[channelId];
    const samePersonaCooldown = persona.cooldownMinutes || runtimeConfig.limits.samePersonaPerChannelCooldownMinutes;
    const anyAgentCooldown = runtimeConfig.limits.anyAgentPerChannelCooldownMinutes;
    const dailyLimit = channelConfig.maxSpontaneousPerDay || runtimeConfig.limits.maxSpontaneousPerChannelPerDay;
    const todayCount = channelState?.spontaneousCountsByDate?.[dateKey()] || 0;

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

  return { blocked: false };
}

function heuristicDecision({ persona, runtimeConfig, activityLevel }) {
  const weights = { ...getWeights(persona, runtimeConfig) };

  if (activityLevel === "high") {
    weights.silence = Math.max(weights.silence || 0, 0.85);
    weights.new_topic = 0;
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
        return {
          shouldSpeak: llm.shouldSpeak,
          mode: llm.mode,
          confidence: llm.confidence || 0.6,
          reason: llm.reason || "llm_decision"
        };
      }
    } catch (error) {
      return {
        ...heuristicDecision(input),
        reason: "llm_failed_fallback_heuristic",
        meta: { error: error.message }
      };
    }
  }

  return heuristicDecision(input);
}

module.exports = {
  runDecisionEngine
};
