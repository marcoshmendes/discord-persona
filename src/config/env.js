const path = require("path");
const dotenv = require("dotenv");

dotenv.config();

const projectRoot = path.resolve(__dirname, "..", "..");

function getEnv(name, fallback = "") {
  return process.env[name] || fallback;
}

function getCsvEnv(name) {
  return getEnv(name, "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

module.exports = {
  projectRoot,
  paths: {
    configDir: path.join(projectRoot, "config"),
    dataDir: path.join(projectRoot, "data"),
    personasDir: path.join(projectRoot, "data", "personas"),
    channelsConfig: path.join(projectRoot, "config", "channels.json"),
    runtimeConfig: path.join(projectRoot, "config", "runtime.json"),
    databaseFile: path.join(projectRoot, "data", "steve.db"),
    // Legacy JSON storage, read once by storage/legacyImport.js.
    memoriesFile: path.join(projectRoot, "data", "memories.json"),
    channelSummariesFile: path.join(projectRoot, "data", "channel-summaries.json"),
    stateFile: path.join(projectRoot, "data", "state.json"),
    messagesFile: path.join(projectRoot, "data", "messages.jsonl"),
    agentEventsFile: path.join(projectRoot, "data", "agent-events.jsonl")
  },
  discord: {
    token: getEnv("DISCORD_TOKEN"),
    clientId: getEnv("DISCORD_CLIENT_ID"),
    guildId: getEnv("DISCORD_GUILD_ID")
  },
  openRouter: {
    apiKey: getEnv("OPENROUTER_API_KEY"),
    baseUrl: getEnv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1"),
    decisionModel: getEnv("OPENROUTER_DECISION_MODEL"),
    generationModel: getEnv("OPENROUTER_GENERATION_MODEL"),
    fallbackModels: getCsvEnv("OPENROUTER_FALLBACK_MODELS"),
    appUrl: getEnv("APP_URL", "http://localhost")
  }
};
