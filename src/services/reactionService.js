const DEFAULT_EMOJIS = ["🎯", "💡", "👀", "🔥", "👏", "🤔", "🧠", "✅", "🚀", "😂"];

function messageText(message) {
  return String(message?.content || "").toLowerCase();
}

function existingEmojiSet(message) {
  return new Set(
    [...message.reactions.cache.values()]
      .map((entry) => entry.emoji.id ? `${entry.emoji.name}:${entry.emoji.id}` : entry.emoji.name)
      .filter(Boolean)
  );
}

function looksLikeQuestion(content) {
  return content.includes("?")
    || /^(como|qual|quais|por que|porque|vale|compensa|tem|algu[eé]m)/.test(content.trim());
}

function pickEmojiCandidates(content) {
  if (/(haha|kkkk|kkk|rsrs|meme|engraç)/.test(content)) {
    return ["😂", "👏", "🔥"];
  }

  if (looksLikeQuestion(content)) {
    return ["🤔", "👀", "💡"];
  }

  if (/(bug|erro|falha|quebrou|quebra|problema)/.test(content)) {
    return ["👀", "🧠", "⚠️"];
  }

  if (/(lan[çc]ou|ship|deploy|subiu|entrou no ar|release|launch)/.test(content)) {
    return ["🚀", "🔥", "🎯"];
  }

  if (/(produto|design|ux|simplicidade|foco|prioridade)/.test(content)) {
    return ["🎯", "💡", "🧠"];
  }

  if (/(ia|ai|agent|modelo|prompt|código|code)/.test(content)) {
    return ["🧠", "💡", "👀"];
  }

  if (/(boa|ótimo|excelente|brabo|massa|legal|mandou bem)/.test(content)) {
    return ["👏", "🔥", "✅"];
  }

  return DEFAULT_EMOJIS;
}

function chooseEmoji(message, excluded = []) {
  const content = messageText(message);
  const blocked = new Set([...existingEmojiSet(message), ...excluded].filter(Boolean));
  const primary = pickEmojiCandidates(content);
  const pool = [...primary, ...DEFAULT_EMOJIS].filter((emoji, index, array) => array.indexOf(emoji) === index);
  const available = pool.filter((emoji) => !blocked.has(emoji));

  return available[0] || null;
}

class ReactionService {
  constructor({
    channelRepository,
    runtimeRepository,
    eventRepository,
    logger
  }) {
    this.channelRepository = channelRepository;
    this.runtimeRepository = runtimeRepository;
    this.eventRepository = eventRepository;
    this.logger = logger;
  }

  async loadContextFromMessage(message) {
    if (!message.inGuild() || message.author?.bot) {
      return null;
    }

    const channelConfig = await this.channelRepository.getChannelById(message.channelId);

    if (!channelConfig?.allowObservation || !channelConfig.allowReactions) {
      return null;
    }

    const runtimeConfig = await this.runtimeRepository.getRuntimeConfig();

    if (!runtimeConfig.socialReactions?.enabled) {
      return null;
    }

    if (message.reactions.cache.some((entry) => entry.me)) {
      return null;
    }

    return {
      channelConfig,
      runtimeConfig
    };
  }

  async publishReaction({ message, triggerType, sourceUserId = null, sourceEmoji = null, probability }) {
    const context = await this.loadContextFromMessage(message);

    if (!context) {
      return;
    }

    if (Math.random() > probability) {
      await this.eventRepository.saveEvent({
        type: "social_reaction_skipped",
        triggerType,
        channelId: message.channelId,
        reason: "probability_gate",
        published: false,
        meta: {
          messageId: message.id,
          sourceEmoji
        }
      });
      return;
    }

    const emoji = chooseEmoji(message, sourceEmoji ? [sourceEmoji] : []);

    if (!emoji) {
      await this.eventRepository.saveEvent({
        type: "social_reaction_skipped",
        triggerType,
        channelId: message.channelId,
        reason: "no_available_emoji",
        published: false,
        meta: {
          messageId: message.id,
          sourceEmoji
        }
      });
      return;
    }

    try {
      await message.react(emoji);

      await this.eventRepository.saveEvent({
        type: "social_reaction_published",
        triggerType,
        channelId: message.channelId,
        published: true,
        meta: {
          messageId: message.id,
          sourceUserId,
          sourceEmoji,
          emoji
        }
      });

      this.logger.info("Bot reacted with own emoji", {
        channelId: message.channelId,
        messageId: message.id,
        emoji,
        triggerType
      });
    } catch (error) {
      await this.eventRepository.saveEvent({
        type: "social_reaction_failed",
        triggerType,
        channelId: message.channelId,
        published: false,
        reason: "discord_react_failed",
        meta: {
          messageId: message.id,
          sourceEmoji,
          emoji,
          error: error.message
        }
      });

      this.logger.warn("Bot failed to react", {
        channelId: message.channelId,
        messageId: message.id,
        error: error.message
      });
    }
  }

  async maybeReactToMessage(message) {
    const runtimeConfig = await this.runtimeRepository.getRuntimeConfig();
    const probability = runtimeConfig.socialReactions?.messageProbability
      || runtimeConfig.socialReactions?.probability
      || 0.18;

    return this.publishReaction({
      message,
      triggerType: "message",
      probability
    });
  }

  async maybeReactToReaction(reaction, user) {
    if (user.bot) {
      return;
    }

    if (reaction.partial) {
      await reaction.fetch();
    }

    const message = reaction.message.partial ? await reaction.message.fetch() : reaction.message;

    if (reaction.me) {
      return;
    }

    const runtimeConfig = await this.runtimeRepository.getRuntimeConfig();
    const probability = runtimeConfig.socialReactions?.reactionProbability
      || runtimeConfig.socialReactions?.probability
      || 0.25;
    const sourceEmoji = reaction.emoji.id ? `${reaction.emoji.name}:${reaction.emoji.id}` : reaction.emoji.name;

    return this.publishReaction({
      message,
      triggerType: "reaction",
      sourceUserId: user.id,
      sourceEmoji,
      probability
    });
  }
}

module.exports = {
  ReactionService
};
