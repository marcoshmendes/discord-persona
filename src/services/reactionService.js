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

  async maybeReactToReaction(reaction, user) {
    if (user.bot) {
      return;
    }

    if (reaction.partial) {
      await reaction.fetch();
    }

    const message = reaction.message.partial ? await reaction.message.fetch() : reaction.message;

    if (!message.inGuild() || message.author?.bot) {
      return;
    }

    const channelConfig = await this.channelRepository.getChannelById(message.channelId);

    if (!channelConfig?.allowObservation || !channelConfig.allowReactions) {
      return;
    }

    const runtimeConfig = await this.runtimeRepository.getRuntimeConfig();

    if (!runtimeConfig.socialReactions?.enabled) {
      return;
    }

    if (message.reactions.cache.some((entry) => entry.me)) {
      return;
    }

    if (reaction.me) {
      return;
    }

    if (Math.random() > runtimeConfig.socialReactions.probability) {
      await this.eventRepository.saveEvent({
        type: "social_reaction_skipped",
        triggerType: "reaction",
        channelId: message.channelId,
        reason: "probability_gate",
        published: false,
        meta: {
          messageId: message.id,
          emoji: reaction.emoji.identifier
        }
      });
      return;
    }

    try {
      await message.react(reaction.emoji.id ? `${reaction.emoji.name}:${reaction.emoji.id}` : reaction.emoji.name);

      await this.eventRepository.saveEvent({
        type: "social_reaction_published",
        triggerType: "reaction",
        channelId: message.channelId,
        published: true,
        meta: {
          messageId: message.id,
          sourceUserId: user.id,
          emoji: reaction.emoji.identifier
        }
      });

      this.logger.info("Bot joined human reaction", {
        channelId: message.channelId,
        messageId: message.id,
        emoji: reaction.emoji.identifier
      });
    } catch (error) {
      await this.eventRepository.saveEvent({
        type: "social_reaction_failed",
        triggerType: "reaction",
        channelId: message.channelId,
        published: false,
        reason: "discord_react_failed",
        meta: {
          messageId: message.id,
          emoji: reaction.emoji.identifier,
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
}

module.exports = {
  ReactionService
};
