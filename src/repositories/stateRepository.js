const { paths } = require("../config/env");
const { readJson, writeJson } = require("../storage/files");
const { dateKey, isoNow, weekKey } = require("../utils/time");

async function getState() {
  return readJson(paths.stateFile, {
    channels: {},
    agents: {},
    global: {
      lastSpontaneousCycleAt: null,
      lastWeeklyPollCheckAt: null
    }
  });
}

async function saveState(state) {
  await writeJson(paths.stateFile, state);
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
    lastSpontaneousAt: null
  };

  state.channels[channelId] ||= {
    lastAnyAgentMessageAt: null,
    spontaneousCountsByDate: {},
    lastWeeklyPollAt: null,
    lastWeeklyPollWeekKey: null
  };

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

module.exports = {
  getState,
  saveState,
  updateState,
  recordPublishedMessage,
  setLastSpontaneousCycle,
  setLastWeeklyPollCheck,
  recordWeeklyPollPublished
};
