const { getValue, setValue } = require("../storage/database");
const { dateKey, isoNow, weekKey } = require("../utils/time");

const STATE_KEY = "state";

function defaultState() {
  return {
    channels: {},
    agents: {},
    global: {
      lastSpontaneousCycleAt: null,
      lastWeeklyPollCheckAt: null,
      lastAiNewsCheckAt: null,
      lastAiNewsPublishedAt: null,
      aiNewsPostsByDate: {},
      postedAiNewsUrls: []
    }
  };
}

// The operational state (cooldowns, daily counters, posted news) is one
// small JSON document in the kv table.
async function getState() {
  const state = getValue(STATE_KEY) || defaultState();
  state.channels ||= {};
  state.agents ||= {};
  state.global ||= defaultState().global;
  return state;
}

async function saveState(state) {
  setValue(STATE_KEY, state);
}

async function updateState(mutator) {
  const state = await getState();
  const nextState = await mutator(state);
  await saveState(nextState);
  return nextState;
}

function ensureAgentChannelState(state, agentKey, channelId) {
  state.agents[agentKey] ||= { channels: {} };
  state.agents[agentKey].channels[channelId] ||= {
    lastSpokeAt: null,
    lastDirectReplyAt: null,
    lastSpontaneousAt: null,
    lastAmbientReplyAt: null
  };
  state.agents[agentKey].channels[channelId].lastSpokeAt ||= null;
  state.agents[agentKey].channels[channelId].lastDirectReplyAt ||= null;
  state.agents[agentKey].channels[channelId].lastSpontaneousAt ||= null;
  state.agents[agentKey].channels[channelId].lastAmbientReplyAt ||= null;

  state.channels[channelId] ||= {
    lastAnyAgentMessageAt: null,
    spontaneousCountsByDate: {},
    ambientReplyCountsByDate: {},
    aiNewsCountsByDate: {},
    lastWeeklyPollAt: null,
    lastWeeklyPollWeekKey: null
  };
  state.channels[channelId].lastAnyAgentMessageAt ||= null;
  state.channels[channelId].spontaneousCountsByDate ||= {};
  state.channels[channelId].ambientReplyCountsByDate ||= {};
  state.channels[channelId].aiNewsCountsByDate ||= {};
  state.channels[channelId].lastWeeklyPollAt ||= null;
  state.channels[channelId].lastWeeklyPollWeekKey ||= null;

  return {
    agentChannel: state.agents[agentKey].channels[channelId],
    channel: state.channels[channelId]
  };
}

async function recordPublishedMessage({ agentKey, channelId, mode }) {
  return updateState((state) => {
    const now = isoNow();
    const today = dateKey();
    const { agentChannel, channel } = ensureAgentChannelState(state, agentKey, channelId);

    agentChannel.lastSpokeAt = now;
    channel.lastAnyAgentMessageAt = now;

    if (mode === "direct_reply") {
      agentChannel.lastDirectReplyAt = now;
    } else if (mode === "ambient_reply") {
      agentChannel.lastAmbientReplyAt = now;
      channel.ambientReplyCountsByDate[today] ||= 0;
      channel.ambientReplyCountsByDate[today] += 1;
    } else if (mode === "ai_news") {
      channel.aiNewsCountsByDate[today] ||= 0;
      channel.aiNewsCountsByDate[today] += 1;
    } else if (mode === "weekly_poll") {
      agentChannel.lastSpontaneousAt = now;
    } else {
      agentChannel.lastSpontaneousAt = now;
      channel.spontaneousCountsByDate[today] ||= 0;
      channel.spontaneousCountsByDate[today] += 1;
    }

    return state;
  });
}

async function setLastSpontaneousCycle() {
  return updateState((state) => {
    state.global.lastSpontaneousCycleAt = isoNow();
    return state;
  });
}

async function setLastWeeklyPollCheck() {
  return updateState((state) => {
    state.global.lastWeeklyPollCheckAt = isoNow();
    return state;
  });
}

async function setLastAiNewsCheck() {
  return updateState((state) => {
    state.global.lastAiNewsCheckAt = isoNow();
    state.global.aiNewsPostsByDate ||= {};
    state.global.postedAiNewsUrls ||= [];
    return state;
  });
}

async function recordWeeklyPollPublished({ agentKey, channelId }) {
  return updateState((state) => {
    const now = isoNow();
    const { agentChannel, channel } = ensureAgentChannelState(state, agentKey, channelId);

    agentChannel.lastSpokeAt = now;
    agentChannel.lastSpontaneousAt = now;
    channel.lastAnyAgentMessageAt = now;
    channel.lastWeeklyPollAt = now;
    channel.lastWeeklyPollWeekKey = weekKey();

    return state;
  });
}

// One call per digest: the day counts one post, and every story URL is
// remembered so it never comes back in a later digest.
async function recordAiNewsPublished({ agentKey, channelId, sourceUrls = [] }) {
  return updateState((state) => {
    const now = isoNow();
    const today = dateKey();
    const { agentChannel, channel } = ensureAgentChannelState(state, agentKey, channelId);

    state.global.aiNewsPostsByDate ||= {};
    state.global.postedAiNewsUrls ||= [];
    state.global.aiNewsPostsByDate[today] ||= 0;
    state.global.aiNewsPostsByDate[today] += 1;
    state.global.lastAiNewsPublishedAt = now;
    state.global.postedAiNewsUrls = [...state.global.postedAiNewsUrls, ...sourceUrls]
      .filter(Boolean)
      .slice(-200);

    agentChannel.lastSpokeAt = now;
    channel.lastAnyAgentMessageAt = now;
    channel.aiNewsCountsByDate[today] ||= 0;

    return state;
  });
}

module.exports = {
  getState,
  saveState,
  updateState,
  recordPublishedMessage,
  setLastSpontaneousCycle,
  setLastWeeklyPollCheck,
  setLastAiNewsCheck,
  recordWeeklyPollPublished,
  recordAiNewsPublished
};
