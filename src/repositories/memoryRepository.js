const { paths } = require("../config/env");
const { readJson } = require("../storage/files");

async function getMemories() {
  return readJson(paths.memoriesFile, {
    server_profile: [],
    persona_notes: {},
    channel_notes: {}
  });
}

module.exports = {
  getMemories
};
