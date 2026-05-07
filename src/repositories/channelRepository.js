const { paths } = require("../config/env");
const { readJson } = require("../storage/files");

async function getChannelsConfig() {
  return readJson(paths.channelsConfig, { channels: [] });
}

async function listChannels() {
  const config = await getChannelsConfig();
  return config.channels || [];
}

async function getChannelById(channelId) {
  const channels = await listChannels();
  return channels.find((channel) => channel.channelId === channelId) || null;
}

module.exports = {
  listChannels,
  getChannelById
};
