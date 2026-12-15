const { ChannelType } = require("discord.js");
const { getValue, setValue } = require("../storage/database");

const IMPORTED_KEY = "discord_history_imported_at";
const PAGE_SIZE = 100;

function isMessageChannel(channel) {
  return channel && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type);
}

function isThreadParent(channel) {
  return channel && [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum].includes(channel.type);
}

class HistoryImportService {
  constructor({ messageRepository, memoryRepository, stateRepository, logger, agentKey = "steve" }) {
    this.messageRepository = messageRepository;
    this.memoryRepository = memoryRepository;
    this.stateRepository = stateRepository;
    this.logger = logger;
    this.agentKey = agentKey;
  }

  async listTargets(guild) {
    const channels = [...(await guild.channels.fetch()).values()];
    const targets = channels.filter(isMessageChannel);
    const threads = new Map();

    const activeThreads = await guild.channels.fetchActiveThreads().catch(() => null);
    for (const thread of activeThreads?.threads?.values() || []) {
      threads.set(thread.id, thread);
    }

    for (const parent of channels.filter(isThreadParent)) {
      let before;

      while (true) {
        const archived = await parent.threads.fetchArchived({ type: "public", before, limit: 100 }).catch(() => null);

        if (!archived) {
          break;
        }

        for (const thread of archived.threads.values()) {
          threads.set(thread.id, thread);
        }

        if (!archived.hasMore || archived.threads.size === 0) {
          break;
        }

        before = archived.threads.last().id;
      }
    }

    return [...targets, ...threads.values()];
  }

  toStoredMessage(message, botUserId) {
    const isOwnMessage = message.author.id === botUserId;
    const talksToSteve = message.mentions.users.has(botUserId) || message.mentions.repliedUser?.id === botUserId;

    return {
      discordMessageId: message.id,
      channelId: message.channelId,
      channelName: message.channel?.name || null,
      authorId: message.author.id,
      authorName: message.author.username,
      content: message.content,
      sourceType: isOwnMessage ? "agent" : "human",
      agentKey: isOwnMessage ? this.agentKey : null,
      replyToMessageId: message.reference?.messageId || null,
      mentionedAgentKeys: !isOwnMessage && talksToSteve ? [this.agentKey] : [],
      createdAt: message.createdAt.toISOString()
    };
  }

  async importChannel(channel, botUserId, displayNames) {
    let before;
    let fetched = 0;
    let inserted = 0;

    while (true) {
      const page = await channel.messages.fetch({ limit: PAGE_SIZE, before });

      if (page.size === 0) {
        break;
      }

      const stored = [];

      for (const message of page.values()) {
        const isOtherBot = message.author.bot && message.author.id !== botUserId;

        if (isOtherBot || message.webhookId || message.system) {
          continue;
        }

        if (message.author.globalName && !message.author.bot) {
          displayNames[message.author.id] = message.author.globalName;
        }

        stored.push(this.toStoredMessage(message, botUserId));
      }

      fetched += page.size;
      inserted += this.messageRepository.insertMessages(stored);
      before = page.last().id;

      if (page.size < PAGE_SIZE) {
        break;
      }
    }

    return { fetched, inserted };
  }

  // Reads every channel and thread the bot can see, once. Messages already
  // stored are skipped. Afterwards the counters are rebuilt and the people
  // memory starts over, so it reads the whole history.
  async importOnce(client, guildId) {
    if (getValue(IMPORTED_KEY)) {
      return false;
    }

    const guild = await client.guilds.fetch(guildId);
    const targets = await this.listTargets(guild);
    const displayNames = {};
    let totalInserted = 0;

    for (const channel of targets) {
      try {
        const result = await this.importChannel(channel, client.user.id, displayNames);
        totalInserted += result.inserted;

        this.logger.info("Discord history channel imported", {
          channel: channel.name,
          fetched: result.fetched,
          inserted: result.inserted
        });
      } catch (error) {
        this.logger.warn("Discord history channel skipped", {
          channel: channel.name,
          error: error.message
        });
      }
    }

    const allMessages = await this.messageRepository.listMessages();
    const participants = this.memoryRepository.rebuildParticipantStats(allMessages, displayNames);

    await this.stateRepository.updateState((state) => {
      state.global.peopleMemoryProcessedUntil = null;
      return state;
    });

    setValue(IMPORTED_KEY, new Date().toISOString());

    this.logger.info("Discord history imported", {
      channels: targets.length,
      inserted: totalInserted,
      participants
    });

    return true;
  }
}

module.exports = {
  HistoryImportService
};
