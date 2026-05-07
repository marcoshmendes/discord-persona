const { paths } = require("../config/env");
const { readJson } = require("../storage/files");

async function getRuntimeConfig() {
  return readJson(paths.runtimeConfig, {});
}

module.exports = {
  getRuntimeConfig
};
