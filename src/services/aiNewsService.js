const { createChatCompletionWithFallback, hasLlmConfig } = require("../llm/openRouterClient");
const { buildRecentContext } = require("../engine/contextAnalyzer");
const { sanitizeAgentText } = require("../utils/textSanitizer");

const USER_AGENT = "Mozilla/5.0 (compatible; SteveBot/1.0; +https://example.com)";
const AI_KEYWORDS = [
  "ai",
  "ia",
  "llm",
  "model",
  "modelo",
  "agent",
  "agents",
  "agente",
  "agentes",
  "openai",
  "anthropic",
  "claude",
  "gemini",
  "copilot",
  "gpt",
  "reasoning",
  "inference",
  "benchmark",
  "multimodal",
  "voice",
  "speech",
  "vision",
  "api",
  "tool use",
  "tooling",
  "developer",
  "coding"
];

const SOURCE_DEFINITIONS = [
  {
    id: "openai_releases",
    type: "page_links",
    sourceName: "OpenAI",
    pageUrl: "https://openai.com/research/index/release/",
    linkPrefix: "/index/",
    priority: 10,
    alwaysRelevant: true
  },
  {
    id: "anthropic_news",
    type: "page_links",
    sourceName: "Anthropic",
    pageUrl: "https://www.anthropic.com/news",
    linkPrefix: "/news/",
    priority: 9,
    alwaysRelevant: true
  },
  {
    id: "google_ai",
    type: "feed",
    sourceName: "Google AI",
    pageUrl: "https://blog.google/technology/ai/",
    feedUrls: [
      "https://blog.google/rss/",
      "https://blog.google/technology/rss/"
    ],
    priority: 8
  },
  {
    id: "techmeme",
    type: "feed",
    sourceName: "Techmeme",
    pageUrl: "https://techmeme.com/",
    feedUrls: [
      "https://www.techmeme.com/feed.xml",
      "https://techmeme.com/feed.xml"
    ],
    priority: 7
  },
  {
    id: "hacker_news",
    type: "hacker_news",
    sourceName: "Hacker News",
    pageUrl: "https://news.ycombinator.com/",
    priority: 7
  }
];

function decodeHtmlEntities(text) {
  return String(text || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'");
}

function stripHtml(text) {
  return decodeHtmlEntities(
    String(text || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function normalizeWhitespace(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function absoluteUrl(baseUrl, href) {
  try {
    return new URL(href, baseUrl).toString();
  } catch (error) {
    return null;
  }
}

function extractTagValue(xml, tagName) {
  const match = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i").exec(xml);
  return match ? stripHtml(match[1]) : "";
}

function extractAttrValue(fragment, attrName) {
  const match = new RegExp(`${attrName}="([^"]+)"`, "i").exec(fragment);
  return match ? decodeHtmlEntities(match[1]) : "";
}

function textHasAiKeywords(text) {
  const normalized = String(text || "").toLowerCase();
  return AI_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

function parseDate(value) {
  if (!value) {
    return null;
  }

  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function ageInHours(isoString) {
  if (!isoString) {
    return Number.POSITIVE_INFINITY;
  }

  return (Date.now() - new Date(isoString).getTime()) / 3600000;
}

function scoreCandidate(candidate) {
  let score = candidate.priority * 10;
  const text = `${candidate.title} ${candidate.summary || ""}`.toLowerCase();

  for (const keyword of AI_KEYWORDS) {
    if (text.includes(keyword)) {
      score += 4;
    }
  }

  const hours = ageInHours(candidate.publishedAt);
  if (hours <= 12) {
    score += 10;
  } else if (hours <= 36) {
    score += 6;
  } else if (hours <= 72) {
    score += 2;
  }

  if (candidate.hnScore) {
    score += Math.min(candidate.hnScore, 120) / 8;
  }

  if (candidate.official) {
    score += 8;
  }

  return score;
}

function uniqueBy(items, selector) {
  const seen = new Set();
  return items.filter((item) => {
    const key = selector(item);
    if (!key || seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/xml,text/xml;q=0.9,*/*;q=0.8"
    }
  });

  if (!response.ok) {
    throw new Error(`fetch_failed:${response.status}`);
  }

  return response.text();
}

function discoverFeedUrls(html, baseUrl) {
  const matches = [...String(html || "").matchAll(/<link[^>]+type="application\/(?:rss|atom)\+xml"[^>]+href="([^"]+)"/gi)];
  return uniqueBy(
    matches
      .map((match) => absoluteUrl(baseUrl, match[1]))
      .filter(Boolean),
    (url) => url
  );
}

function parseFeedItems(xml, source) {
  const items = [];
  const entryBlocks = [...String(xml || "").matchAll(/<entry\b[\s\S]*?<\/entry>/gi)].map((match) => match[0]);
  const itemBlocks = entryBlocks.length > 0
    ? entryBlocks
    : [...String(xml || "").matchAll(/<item\b[\s\S]*?<\/item>/gi)].map((match) => match[0]);

  for (const block of itemBlocks) {
    const title = extractTagValue(block, "title");
    const summary = extractTagValue(block, "summary") || extractTagValue(block, "description") || extractTagValue(block, "content");
    const linkTagMatch = /<link\b([^>]*)\/?>/i.exec(block);
    const link = linkTagMatch
      ? extractAttrValue(linkTagMatch[1], "href") || extractTagValue(block, "link")
      : extractTagValue(block, "link");
    const publishedAt = parseDate(
      extractTagValue(block, "updated")
      || extractTagValue(block, "published")
      || extractTagValue(block, "pubDate")
    );

    if (!title || !link) {
      continue;
    }

    items.push({
      sourceId: source.id,
      sourceName: source.sourceName,
      sourceUrl: link,
      title: normalizeWhitespace(title),
      summary: normalizeWhitespace(summary).slice(0, 320),
      publishedAt,
      priority: source.priority,
      official: Boolean(source.alwaysRelevant)
    });
  }

  return items;
}

function extractCandidatesFromPage(html, source) {
  const candidates = [];
  const anchorMatches = [...String(html || "").matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];

  for (const match of anchorMatches) {
    const href = match[1];
    const title = normalizeWhitespace(stripHtml(match[2]));

    if (!href || !title || title.length < 12) {
      continue;
    }

    if (!href.includes(source.linkPrefix)) {
      continue;
    }

    const sourceUrl = absoluteUrl(source.pageUrl, href);

    if (!sourceUrl || sourceUrl === source.pageUrl) {
      continue;
    }

    candidates.push({
      sourceId: source.id,
      sourceName: source.sourceName,
      sourceUrl,
      title,
      summary: "",
      publishedAt: null,
      priority: source.priority,
      official: Boolean(source.alwaysRelevant)
    });
  }

  return uniqueBy(candidates, (item) => item.sourceUrl).slice(0, 8);
}

async function fetchFeedSourceCandidates(source) {
  const errors = [];
  const html = await fetchText(source.pageUrl).catch((error) => {
    errors.push(error);
    return null;
  });
  const discoveredFeeds = html ? discoverFeedUrls(html, source.pageUrl) : [];
  const feedUrls = uniqueBy([...(source.feedUrls || []), ...discoveredFeeds], (url) => url);

  for (const feedUrl of feedUrls) {
    try {
      const xml = await fetchText(feedUrl);
      return parseFeedItems(xml, source);
    } catch (error) {
      errors.push(error);
    }
  }

  if (errors.length > 0) {
    throw errors[errors.length - 1];
  }

  return [];
}

async function fetchPageSourceCandidates(source) {
  const html = await fetchText(source.pageUrl);
  return extractCandidatesFromPage(html, source);
}

async function fetchHackerNewsCandidates(source, limit = 30) {
  const idsResponse = await fetch("https://hacker-news.firebaseio.com/v0/topstories.json");

  if (!idsResponse.ok) {
    throw new Error(`hn_topstories_failed:${idsResponse.status}`);
  }

  const ids = await idsResponse.json();
  const candidates = [];

  for (const id of ids.slice(0, limit)) {
    try {
      const itemResponse = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`);

      if (!itemResponse.ok) {
        continue;
      }

      const item = await itemResponse.json();
      const title = normalizeWhitespace(item?.title || "");
      const sourceUrl = item?.url || `https://news.ycombinator.com/item?id=${id}`;

      if (!title || !textHasAiKeywords(`${title} ${item?.text || ""}`)) {
        continue;
      }

      candidates.push({
        sourceId: source.id,
        sourceName: source.sourceName,
        sourceUrl,
        title,
        summary: normalizeWhitespace(stripHtml(item?.text || "")).slice(0, 280),
        publishedAt: item?.time ? new Date(item.time * 1000).toISOString() : null,
        priority: source.priority,
        hnScore: item?.score || 0,
        official: false
      });
    } catch (error) {
      continue;
    }
  }

  return candidates;
}

function filterRelevantCandidates(candidates, runtimeConfig, state) {
  const maxAgeHours = runtimeConfig.aiNews?.maxAgeHours || 48;
  const postedUrls = new Set(state.global?.postedAiNewsUrls || []);

  return uniqueBy(candidates, (item) => item.sourceUrl)
    .filter((item) => item.sourceUrl && item.title)
    .filter((item) => !postedUrls.has(item.sourceUrl))
    .filter((item) => item.official || textHasAiKeywords(`${item.title} ${item.summary || ""}`))
    .filter((item) => ageInHours(item.publishedAt) <= maxAgeHours || item.publishedAt === null)
    .map((item) => ({
      ...item,
      score: scoreCandidate(item)
    }))
    .sort((a, b) => b.score - a.score);
}

function fallbackComment(candidate) {
  return [
    `${candidate.sourceName} publicou algo que merece atenção: ${candidate.title}`,
    `Fonte: ${candidate.sourceUrl}`
  ].join("\n\n");
}

function fallbackOpinionReply(candidate) {
  return [
    "O ponto que me interessa aqui é o efeito no workflow de quem constrói produto e escreve código todos os dias.",
    "Se isso melhora revisão, depuração e confiança, vira ferramenta séria. Se só amplia benchmark, ainda é cedo.",
    "Para vocês, isso muda trabalho real ou só discurso de lançamento?"
  ].join("\n\n");
}

class AiNewsService {
  constructor({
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
    models
  }) {
    this.channelRepository = channelRepository;
    this.runtimeRepository = runtimeRepository;
    this.personaRepository = personaRepository;
    this.memoryRepository = memoryRepository;
    this.messageRepository = messageRepository;
    this.eventRepository = eventRepository;
    this.stateRepository = stateRepository;
    this.personaEngine = personaEngine;
    this.sendMessage = sendMessage;
    this.messageIngestionService = messageIngestionService;
    this.logger = logger;
    this.models = models;
  }

  async fetchCandidates(runtimeConfig) {
    const maxPerSource = runtimeConfig.aiNews?.maxCandidatesPerSource || 5;
    const allCandidates = [];

    for (const source of SOURCE_DEFINITIONS) {
      try {
        let candidates = [];

        if (source.type === "feed") {
          candidates = await fetchFeedSourceCandidates(source);
        } else if (source.type === "page_links") {
          candidates = await fetchPageSourceCandidates(source);
        } else if (source.type === "hacker_news") {
          candidates = await fetchHackerNewsCandidates(source, runtimeConfig.aiNews?.hackerNewsScanLimit || 30);
        }

        allCandidates.push(...candidates.slice(0, maxPerSource));
      } catch (error) {
        this.logger.warn("AI news source fetch failed", {
          sourceId: source.id,
          error: error.message
        });
      }
    }

    return allCandidates;
  }

  async selectCandidate(candidates, runtimeConfig) {
    const topCandidates = candidates.slice(0, runtimeConfig.aiNews?.selectionCandidateLimit || 6);

    if (topCandidates.length === 0) {
      return null;
    }

    if (!hasLlmConfig()) {
      return topCandidates[0]?.score >= (runtimeConfig.aiNews?.minimumScore || 85) ? topCandidates[0] : null;
    }

    const result = await createChatCompletionWithFallback({
      primaryModel: this.models.generation,
      temperature: 0.2,
      responseFormat: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: [
            "You select one news item for a Discord AI community.",
            "Return only valid JSON with keys: shouldPost, selectedUrl, reason.",
            "Be conservative. Prefer silence over mediocre or repetitive news.",
            "Only select an item if it is materially relevant to AI builders, models, products, agents, infrastructure, adoption, pricing, distribution, or regulation."
          ].join(" ")
        },
        {
          role: "user",
          content: JSON.stringify({
            candidates: topCandidates.map((candidate) => ({
              sourceName: candidate.sourceName,
              title: candidate.title,
              summary: candidate.summary,
              url: candidate.sourceUrl,
              publishedAt: candidate.publishedAt,
              score: candidate.score
            }))
          }, null, 2)
        }
      ]
    });

    let parsed;
    try {
      parsed = JSON.parse(result.content);
    } catch (error) {
      return topCandidates[0]?.score >= (runtimeConfig.aiNews?.minimumScore || 85) ? topCandidates[0] : null;
    }

    if (!parsed?.shouldPost || !parsed.selectedUrl) {
      return null;
    }

    return topCandidates.find((candidate) => candidate.sourceUrl === parsed.selectedUrl) || null;
  }

  async buildNewsPost({ candidate, persona, channelId, runtimeConfig }) {
    if (!hasLlmConfig()) {
      return fallbackComment(candidate);
    }

    const memories = await this.memoryRepository.getMemories();
    const recentMessages = await this.messageRepository.listRecentMessagesByChannel(
      channelId,
      runtimeConfig.messageHistoryLimit
    );
    const personaContext = this.personaEngine.buildPersonaContext(persona, memories, channelId, recentMessages);
    const memoryBlock = [
      ...personaContext.memories.serverProfile,
      ...personaContext.memories.personaNotes,
      ...personaContext.memories.channelNotes,
      ...personaContext.memories.participantNotes
    ].join("\n");

    const result = await createChatCompletionWithFallback({
      primaryModel: this.models.generation,
      temperature: 0.65,
      messages: [
        {
          role: "system",
          content: persona.systemPrompt
        },
        {
          role: "user",
          content: [
            "Escreva uma mensagem curta para Discord sobre uma novidade importante de IA.",
            "Objetivo: informar sem poluir.",
            "Regras:",
            "- No máximo 2 blocos curtos.",
            "- Não use travessão.",
            "- Seja factual e claro.",
            "- Não coloque sua opinião principal aqui.",
            "- Termine com a linha exata: Fonte: URL",
            "- Use a URL fornecida.",
            "",
            `Notícia: ${candidate.title}`,
            `Resumo: ${candidate.summary || "sem resumo"}`,
            `Fonte: ${candidate.sourceName}`,
            `URL: ${candidate.sourceUrl}`,
            "",
            `Memórias relevantes:\n${memoryBlock || "nenhuma"}`,
            "",
            `Contexto recente do canal:\n${buildRecentContext(recentMessages) || "nenhum"}`
          ].join("\n")
        }
      ]
    });

    const content = result.content.trim();
    return content.includes("Fonte:") ? content : `${content}\n\nFonte: ${candidate.sourceUrl}`;
  }

  async buildOpinionReply({ candidate, persona, channelId, runtimeConfig }) {
    if (!hasLlmConfig()) {
      return fallbackOpinionReply(candidate);
    }

    try {
      const memories = await this.memoryRepository.getMemories();
      const recentMessages = await this.messageRepository.listRecentMessagesByChannel(
        channelId,
        runtimeConfig.messageHistoryLimit
      );
      const personaContext = this.personaEngine.buildPersonaContext(persona, memories, channelId, recentMessages);
      const memoryBlock = [
        ...personaContext.memories.serverProfile,
        ...personaContext.memories.personaNotes,
        ...personaContext.memories.channelNotes,
        ...personaContext.memories.participantNotes
      ].join("\n");

      const result = await createChatCompletionWithFallback({
        primaryModel: this.models.generation,
        temperature: 0.75,
        messages: [
          {
            role: "system",
            content: persona.systemPrompt
          },
          {
            role: "user",
            content: [
              "Escreva uma resposta do Steve para a própria postagem de notícia no Discord.",
              "Objetivo: dar a visão pessoal dele e instigar conversa.",
              "Regras:",
              "- No máximo 2 blocos curtos.",
              "- Não use travessão.",
              "- Não repita a manchete.",
              "- Não faça resumo da notícia.",
              "- Traga uma leitura própria de produto, mercado, workflow, distribuição ou competição.",
              "- Termine com uma pergunta curta que convide o grupo a reagir.",
              "- Soe como uma continuação natural da postagem anterior.",
              "",
              `Notícia: ${candidate.title}`,
              `Resumo: ${candidate.summary || "sem resumo"}`,
              `Fonte: ${candidate.sourceName}`,
              `URL: ${candidate.sourceUrl}`,
              "",
              `Memórias relevantes:\n${memoryBlock || "nenhuma"}`,
              "",
              `Contexto recente do canal:\n${buildRecentContext(recentMessages) || "nenhum"}`
            ].join("\n")
          }
        ]
      });

      const content = sanitizeAgentText(result.content.trim());
      return content || fallbackOpinionReply(candidate);
    } catch (error) {
      await this.eventRepository.saveEvent({
        type: "ai_news_reply_generation_failed",
        triggerType: "ai_news",
        agentKey: persona.key,
        channelId,
        mode: "ai_news_reply",
        published: false,
        reason: "llm_generation_failed",
        meta: {
          error: error.message,
          sourceUrl: candidate.sourceUrl
        }
      });

      return fallbackOpinionReply(candidate);
    }
  }

  async publishOpinionReply({ publishedNewsMessage, content, persona }) {
    this.logger.info("AI news reply attempt", {
      messageId: publishedNewsMessage?.id || null,
      channelId: publishedNewsMessage?.channelId || null,
      guildId: publishedNewsMessage?.guildId || null,
      channelType: publishedNewsMessage?.channel?.type || null,
      hasReplyMethod: typeof publishedNewsMessage?.reply === "function",
      contentLength: String(content || "").length
    });

    try {
      const reply = await publishedNewsMessage.reply({
        content: sanitizeAgentText(content),
        allowedMentions: {
          repliedUser: false
        }
      });

      await this.messageIngestionService.ingestAgentMessage({
        discordMessage: reply,
        agentKey: persona.key,
        replyToMessageId: publishedNewsMessage.id,
        mode: "ai_news_reply"
      });
      await this.stateRepository.recordPublishedMessage({
        agentKey: persona.key,
        channelId: publishedNewsMessage.channelId,
        mode: "ai_news_reply"
      });
      await this.eventRepository.saveEvent({
        type: "ai_news_reply_published",
        triggerType: "ai_news",
        agentKey: persona.key,
        channelId: publishedNewsMessage.channelId,
        mode: "ai_news_reply",
        published: true
      });

      this.logger.info("AI news reply published", {
        messageId: publishedNewsMessage.id,
        replyId: reply.id,
        channelId: publishedNewsMessage.channelId
      });

      return reply;
    } catch (error) {
      this.logger.error("AI news reply failed", {
        messageId: publishedNewsMessage?.id || null,
        channelId: publishedNewsMessage?.channelId || null,
        errorName: error?.name || null,
        errorCode: error?.code || null,
        errorMessage: error?.message || null,
        rawError: error?.rawError || null,
        stack: error?.stack || null
      });

      await this.eventRepository.saveEvent({
        type: "ai_news_reply_failed",
        triggerType: "ai_news",
        agentKey: persona.key,
        channelId: publishedNewsMessage.channelId,
        mode: "ai_news_reply",
        published: false,
        reason: "discord_reply_failed",
        meta: {
          error: error.message
        }
      });

      return null;
    }
  }

  async publishNews(client, { channelId = null, force = false } = {}) {
    const runtimeConfig = await this.runtimeRepository.getRuntimeConfig();

    if (!runtimeConfig.aiNews?.enabled && !force) {
      return false;
    }

    await this.stateRepository.setLastAiNewsCheck();

    const state = await this.stateRepository.getState();
    const today = new Date().toISOString().slice(0, 10);
    const maxPostsPerDay = runtimeConfig.aiNews?.maxPostsPerDay || 1;

    if (!force && (state.global?.aiNewsPostsByDate?.[today] || 0) >= maxPostsPerDay) {
      return false;
    }

    const channels = await this.channelRepository.listChannels();
    const channelConfig = channelId
      ? channels.find((channel) => channel.channelId === channelId)
      : channels.find((channel) => channel.allowAiNews);
    const persona = await this.personaRepository.getPersonaByKey("steve");

    if (!channelConfig || !persona?.enabled || (!force && !channelConfig.allowAiNews)) {
      return false;
    }

    const discordChannel = await client.channels.fetch(channelConfig.channelId).catch(() => null);

    if (!discordChannel || !discordChannel.isTextBased()) {
      return false;
    }

    const rawCandidates = await this.fetchCandidates(runtimeConfig);
    const candidates = filterRelevantCandidates(rawCandidates, runtimeConfig, state);
    const candidate = await this.selectCandidate(candidates, runtimeConfig);

    await this.eventRepository.saveEvent({
      type: "ai_news_selection",
      triggerType: "ai_news",
      agentKey: persona.key,
      channelId: channelConfig.channelId,
      mode: "ai_news",
      published: false,
      reason: candidate ? "candidate_selected" : "no_relevant_candidate",
      meta: {
        candidateCount: candidates.length,
        selectedUrl: candidate?.sourceUrl || null
      }
    });

    if (!candidate) {
      return false;
    }

    const content = await this.buildNewsPost({
      candidate,
      persona,
      channelId: channelConfig.channelId,
      runtimeConfig
    });
    const published = await this.sendMessage(discordChannel, content.trim());

    this.logger.info("AI news primary post published", {
      messageId: published.id,
      channelId: published.channelId,
      guildId: published.guildId,
      channelType: published.channel?.type || null,
      sourceUrl: candidate.sourceUrl
    });

    const opinionReply = await this.buildOpinionReply({
      candidate,
      persona,
      channelId: channelConfig.channelId,
      runtimeConfig
    });

    await this.messageIngestionService.ingestAgentMessage({
      discordMessage: published,
      agentKey: persona.key,
      replyToMessageId: null,
      mode: "ai_news"
    });
    await this.stateRepository.recordPublishedMessage({
      agentKey: persona.key,
      channelId: channelConfig.channelId,
      mode: "ai_news"
    });
    await this.stateRepository.recordAiNewsPublished({
      agentKey: persona.key,
      channelId: channelConfig.channelId,
      sourceUrl: candidate.sourceUrl
    });
    await this.eventRepository.saveEvent({
      type: "ai_news_published",
      triggerType: "ai_news",
      agentKey: persona.key,
      channelId: channelConfig.channelId,
      mode: "ai_news",
      published: true,
      reason: candidate.sourceId,
      meta: {
        sourceName: candidate.sourceName,
        sourceUrl: candidate.sourceUrl,
        title: candidate.title
      }
    });

    await this.publishOpinionReply({
      publishedNewsMessage: published,
      content: opinionReply,
      persona
    });

    this.logger.info("AI news published", {
      channelId: channelConfig.channelId,
      sourceName: candidate.sourceName,
      sourceUrl: candidate.sourceUrl
    });

    return true;
  }

  async runCycle(client) {
    return this.publishNews(client, { force: false });
  }

  async publishManualNews(client, { channelId }) {
    return this.publishNews(client, {
      channelId,
      force: true
    });
  }
}

module.exports = {
  AiNewsService
};
