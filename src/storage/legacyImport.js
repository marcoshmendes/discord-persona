const fs = require("fs");
const { paths } = require("../config/env");
const { getValue, setValue } = require("./database");
const messageRepository = require("../repositories/messageRepository");
const eventRepository = require("../repositories/eventRepository");
const memoryRepository = require("../repositories/memoryRepository");
const stateRepository = require("../repositories/stateRepository");

const IMPORTED_KEY = "legacy_files_imported_at";

function readJsonlFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return [];
  }

  return fs.readFileSync(filePath, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        return null;
      }
    })
    .filter(Boolean);
}

function readJsonFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }

  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

// Moves the old JSON/JSONL files into SQLite the first time the bot starts
// with the database. The files stay where they are, as a backup.
async function importLegacyFilesOnce(logger) {
  if (getValue(IMPORTED_KEY)) {
    return;
  }

  const messages = readJsonlFile(paths.messagesFile);
  const events = readJsonlFile(paths.agentEventsFile);
  const memories = readJsonFile(paths.memoriesFile);
  const state = readJsonFile(paths.stateFile);

  const insertedMessages = messageRepository.insertMessages(messages);
  const insertedEvents = eventRepository.insertEvents(events);
  const importedProfiles = memories ? memoryRepository.importLegacyMemories(memories) : 0;

  if (state) {
    await stateRepository.saveState(state);
  }

  setValue(IMPORTED_KEY, new Date().toISOString());

  logger.info("Legacy files imported into SQLite", {
    messages: insertedMessages,
    events: insertedEvents,
    participants: importedProfiles,
    state: Boolean(state)
  });
}

module.exports = {
  importLegacyFilesOnce
};
