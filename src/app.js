const { discord, openRouter } = require("./config/env");
const logger = require("./utils/logger");
const { sleep, minutesToMs, msUntilDailyTime } = require("./utils/time");
const { randomBetween } = require("./utils/random");
const runtimeRepository = require("./repositories/runtimeRepository");
const channelRepository = require("./repositories/channelRepository");
const personaRepository = require("./repositories/personaRepository");
const memoryRepository = require("./repositories/memoryRepository");
const messageRepository = require("./repositories/messageRepository");
const eventRepository = require("./repositories/eventRepository");
const stateRepository = require("./repositories/stateRepository");
const personaEngine = require("./engine/personaEngine");
const decisionEngine = require("./engine/decisionEngine");
const { sendMessage } = require("./discord/publishers/sendMessage");
const { handleMessageCreate } = require("./discord/listeners/messageCreate");
const { handleInteractionCreate } = require("./discord/listeners/interactionCreate");
const { handleMessageReactionAdd } = require("./discord/listeners/messageReactionAdd");
const { MessageIngestionService } = require("./services/messageIngestionService");
const { DirectReplyService } = require("./services/directReplyService");
const { SpontaneousAgentService } = require("./services/spontaneousAgentService");
const { ReactionService } = require("./services/reactionService");
const { WeeklyPollService } = require("./services/weeklyPollService");
const { IntroductionService } = require("./services/introductionService");
const { AiNewsService } = require("./services/aiNewsService");
const { PeopleMemoryService } = require("./services/peopleMemoryService");
const { PeopleReportService } = require("./services/peopleReportService");
const { HistoryImportService } = require("./services/historyImportService");
const { importLegacyFilesOnce } = require("./storage/legacyImport");
const { createDiscordClient } = require("./discord/client");

const PEOPLE_MEMORY_FIRST_RUN_DELAY_MINUTES = 1;

function assertDiscordConfig() {
  if (!discord.token || !discord.clientId || !discord.guildId) {
    throw new Error("Missing DISCORD_TOKEN, DISCORD_CLIENT_ID or DISCORD_GUILD_ID in .env");
  }
}

async function startSpontaneousLoop(client, spontaneousAgentService) {
  while (true) {
    const runtimeConfig = await runtimeRepository.getRuntimeConfig();
    const min = runtimeConfig.spontaneousIntervalMinutes.min;
    const max = runtimeConfig.spontaneousIntervalMinutes.max;
    const delayMinutes = randomBetween(min, max);

    logger.info("Next spontaneous cycle scheduled", {
      delayMinutes
    });

    await sleep(minutesToMs(delayMinutes));

    try {
      await spontaneousAgentService.runCycle(client);
    } catch (error) {
      logger.error("Spontaneous cycle failed", {
        error: error.message
      });
    }
  }
}

async function startWeeklyPollLoop(client, weeklyPollService) {
  while (true) {
    const runtimeConfig = await runtimeRepository.getRuntimeConfig();
    const delayMinutes = runtimeConfig.weeklyPoll?.checkIntervalMinutes || 180;

    logger.info("Next weekly poll check scheduled", {
      delayMinutes
    });

    await sleep(minutesToMs(delayMinutes));

    try {
      await weeklyPollService.runCycle(client);
    } catch (error) {
      logger.error("Weekly poll cycle failed", {
        error: error.message
      });
    }
  }
}

// Waits for the one-time Discord history import, runs soon after boot
// (catches up on everything not read yet), then every
// peopleMemory.checkIntervalMinutes.
async function startPeopleMemoryLoop(peopleMemoryService, historyImported) {
  let delayMinutes = PEOPLE_MEMORY_FIRST_RUN_DELAY_MINUTES;

  await historyImported;

  while (true) {
    await sleep(minutesToMs(delayMinutes));

    try {
      await peopleMemoryService.runCycle();
    } catch (error) {
      logger.error("People memory cycle failed", {
        error: error.message
      });
    }

    const runtimeConfig = await runtimeRepository.getRuntimeConfig();
    delayMinutes = runtimeConfig.peopleMemory?.checkIntervalMinutes || 180;
  }
}

// With aiNews.dailyTime set, the news goes out once a day at that time
// (in runtime.timezone). Without it, the old fixed-interval check applies.
function nextAiNewsDelayMs(runtimeConfig) {
  const dailyTime = runtimeConfig.aiNews?.dailyTime;

  if (dailyTime && Number.isInteger(dailyTime.hour)) {
    return msUntilDailyTime(dailyTime, runtimeConfig.timezone || "UTC");
  }

  return minutesToMs(runtimeConfig.aiNews?.checkIntervalMinutes || 360);
}

async function startAiNewsLoop(client, aiNewsService) {
  while (true) {
    const runtimeConfig = await runtimeRepository.getRuntimeConfig();
    const delayMs = nextAiNewsDelayMs(runtimeConfig);

    logger.info("Next AI news check scheduled", {
      delayMinutes: Math.round(delayMs / 60000),
      runsAt: new Date(Date.now() + delayMs).toISOString()
    });

    await sleep(delayMs);

    try {
      await aiNewsService.runCycle(client);
    } catch (error) {
      logger.error("AI news cycle failed", {
        error: error.message
      });
    }
  }
}

async function main() {
  assertDiscordConfig();

  if (!openRouter.apiKey) {
    logger.warn("OPENROUTER_API_KEY missing. Bot will use local fallback messages.");
  }

  await importLegacyFilesOnce(logger);

  const messageIngestionService = new MessageIngestionService({
    messageRepository,
    memoryRepository
  });

  const directReplyService = new DirectReplyService({
    personaRepository,
    memoryRepository,
    messageRepository,
    stateRepository,
    eventRepository,
    personaEngine,
    sendMessage,
    messageIngestionService,
    logger,
    models: {
      generation: openRouter.generationModel
    }
  });

  const spontaneousAgentService = new SpontaneousAgentService({
    channelRepository,
    runtimeRepository,
    personaRepository,
    memoryRepository,
    messageRepository,
    eventRepository,
    stateRepository,
    decisionEngine,
    personaEngine,
    sendMessage,
    messageIngestionService,
    logger,
    models: {
      generation: openRouter.generationModel
    }
  });

  const reactionService = new ReactionService({
    channelRepository,
    runtimeRepository,
    eventRepository,
    logger
  });

  const weeklyPollService = new WeeklyPollService({
    channelRepository,
    runtimeRepository,
    personaRepository,
    memoryRepository,
    messageRepository,
    eventRepository,
    stateRepository,
    messageIngestionService,
    logger,
    models: {
      generation: openRouter.generationModel
    }
  });

  const introductionService = new IntroductionService({
    runtimeRepository,
    personaRepository,
    memoryRepository,
    eventRepository,
    messageIngestionService,
    logger,
    models: {
      generation: openRouter.generationModel
    }
  });

  const aiNewsService = new AiNewsService({
    channelRepository,
    runtimeRepository,
    personaRepository,
    memoryRepository,
    messageRepository,
    eventRepository,
    stateRepository,
    personaEngine,
    sendMessage,
    messageIngestionService,
    logger,
    models: {
      generation: openRouter.generationModel
    }
  });

  const peopleMemoryService = new PeopleMemoryService({
    runtimeRepository,
    memoryRepository,
    messageRepository,
    stateRepository,
    eventRepository,
    logger,
    models: {
      generation: openRouter.generationModel
    }
  });

  const peopleReportService = new PeopleReportService({
    memoryRepository,
    logger,
    models: {
      generation: openRouter.generationModel
    }
  });

  const historyImportService = new HistoryImportService({
    messageRepository,
    memoryRepository,
    stateRepository,
    logger
  });

  const deps = {
    logger,
    client: null,
    runtimeRepository,
    channelRepository,
    personaRepository,
    memoryRepository,
    messageRepository,
    eventRepository,
    stateRepository,
    decisionEngine,
    directReplyService,
    spontaneousAgentService,
    reactionService,
    weeklyPollService,
    introductionService,
    aiNewsService,
    peopleReportService,
    messageIngestionService
  };

  const client = createDiscordClient({
    logger,
    messageListener: (message) => handleMessageCreate(message, { ...deps, client }),
    interactionListener: (interaction) => handleInteractionCreate(interaction, deps),
    reactionListener: (reaction, user) => handleMessageReactionAdd(reaction, user, deps)
  });

  deps.client = client;

  const clientReady = new Promise((resolve) => client.once("clientReady", resolve));

  await client.login(discord.token);

  const historyImported = clientReady
    .then(() => historyImportService.importOnce(client, discord.guildId))
    .catch((error) => {
      logger.error("Discord history import failed", {
        error: error.message
      });
    });

  await Promise.all([
    startSpontaneousLoop(client, spontaneousAgentService),
    startWeeklyPollLoop(client, weeklyPollService),
    startAiNewsLoop(client, aiNewsService),
    startPeopleMemoryLoop(peopleMemoryService, historyImported)
  ]);
}

main().catch((error) => {
  logger.error("Application failed to start", {
    error: error.message
  });
  process.exit(1);
});
