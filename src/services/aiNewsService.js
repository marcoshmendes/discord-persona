const { createChatCompletionWithFallback, hasLlmConfig } = require("../llm/openRouterClient");
const { sanitizeAgentText, truncateAgentText } = require("../utils/textSanitizer");
const { packBlocksIntoMessages } = require("../utils/discordMessages");

const USER_AGENT = "Mozilla/5.0 (compatible; SteveBot/1.0; +https://example.com)";
const FETCH_TIMEOUT_MS = 15000;
const ARTICLE_TEXT_LIMIT = 4000;
const DIGEST_TITLE = "Steve Letter";
const TRACKING_PARAM_PATTERN = /^(utm_.*|ref|ref_src|fbclid|gclid|mc_cid|mc_eid)$/i;
const DAY_MS = 24 * 60 * 60 * 1000;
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
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (match, decimal) => String.fromCodePoint(Number(decimal)));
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

// Same article, same key: no tracking parameters, no fragment, no "www.",
// no trailing slash.
function normalizeNewsUrl(url) {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    parsed.hostname = parsed.hostname.replace(/^www\./, "");

    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_PARAM_PATTERN.test(key)) {
        parsed.searchParams.delete(key);
      }
    }

    return parsed.toString().replace(/\/$/, "");
  } catch (error) {
    return url;
  }
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/xml,text/xml;q=0.9,*/*;q=0.8"
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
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

// URLs already posted in this channel. A test in another channel never
// blocks a story here. The old global list (from before the lists were per
// channel) only ever held posts of the news channel, so it counts there only.
function postedUrlsForChannel(state, channelConfig) {
  const channelUrls = state.channels?.[channelConfig.channelId]?.postedAiNewsUrls || [];
  const legacyUrls = channelConfig.allowAiNews ? (state.global?.postedAiNewsUrls || []) : [];
  return [...legacyUrls, ...channelUrls];
}

function filterRelevantCandidates(candidates, runtimeConfig, postedUrlList) {
  const maxAgeHours = runtimeConfig.aiNews?.maxAgeHours || 48;
  const postedUrls = new Set(postedUrlList.map(normalizeNewsUrl));

  return uniqueBy(candidates, (item) => normalizeNewsUrl(item.sourceUrl))
    .filter((item) => item.sourceUrl && item.title)
    .filter((item) => !postedUrls.has(normalizeNewsUrl(item.sourceUrl)))
    .filter((item) => item.official || textHasAiKeywords(`${item.title} ${item.summary || ""}`))
    .filter((item) => ageInHours(item.publishedAt) <= maxAgeHours || item.publishedAt === null)
    .map((item) => ({
      ...item,
      score: scoreCandidate(item)
    }))
    .sort((a, b) => b.score - a.score);
}

function extractMetaContent(html, key) {
  const nameFirst = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']`, "i");
  const contentFirst = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${key}["']`, "i");
  const match = nameFirst.exec(html) || contentFirst.exec(html);
  return match ? normalizeWhitespace(decodeHtmlEntities(match[1])) : "";
}

function extractArticleText(html) {
  const paragraphs = [...String(html || "").matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((match) => normalizeWhitespace(stripHtml(match[1])))
    .filter((text) => text.length >= 40);

  return paragraphs.join("\n").slice(0, ARTICLE_TEXT_LIMIT);
}

function siteNameFromUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch (error) {
    return "";
  }
}

// Reads the article itself so the digest can tell what happened, not just
// repeat the headline. A page that refuses the fetch still gets a site name.
async function fetchArticleDetails(candidate) {
  try {
    const html = await fetchText(candidate.sourceUrl);

    const pageSiteName = extractMetaContent(html, "og:site_name") || siteNameFromUrl(candidate.sourceUrl);

    return {
      siteName: candidate.official ? candidate.sourceName : pageSiteName,
      description: extractMetaContent(html, "og:description") || extractMetaContent(html, "description"),
      articleText: extractArticleText(html)
    };
  } catch (error) {
    return {
      siteName: siteNameFromUrl(candidate.sourceUrl),
      description: "",
      articleText: ""
    };
  }
}

function endWithPeriod(text) {
  const trimmed = String(text || "").trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function cleanHeadline(text) {
  return sanitizeAgentText(text).replace(/[\s:.;,]+$/, "");
}

// Newsletter layout: name and Steve's opening line, then one bold-headline
// paragraph per story with its link right below, wrapped in <> so Discord
// shows no preview card.
function buildDigestBlocks(items, opening) {
  const header = opening ? `## ${DIGEST_TITLE}\n${opening}` : `## ${DIGEST_TITLE}`;
  const storyBlocks = items.map((item) => {
    const body = endWithPeriod(item.body);
    return `**${item.headline}:** ${body} As informações são do site ${item.siteName}.\n<${item.url}>`;
  });

  return [header, ...storyBlocks];
}

function fallbackDigestItems(candidates) {
  return candidates.map((candidate) => ({
    url: candidate.sourceUrl,
    sourceTitle: candidate.title,
    headline: cleanHeadline(candidate.title),
    body: truncateAgentText(sanitizeAgentText(candidate.description || candidate.summary || "Sem resumo disponível"), 450),
    siteName: candidate.siteName
  }));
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

  // Stories posted in this channel in the last aiNews.recentStoriesDays days,
  // so the picker can skip the same news when it comes back under another link.
  async listRecentStories(runtimeConfig, channelId) {
    const days = runtimeConfig.aiNews?.recentStoriesDays || 7;
    const since = new Date(Date.now() - days * DAY_MS).toISOString();
    const events = (await this.eventRepository.listEventsSince("ai_news_published", since))
      .filter((event) => event.channelId === channelId);

    return events.flatMap((event) => {
      const postedAt = event.createdAt.slice(0, 10);

      if (Array.isArray(event.meta?.items)) {
        return event.meta.items.map((item) => ({
          title: item.sourceTitle || item.headline,
          headline: item.headline,
          postedAt
        }));
      }

      return event.meta?.title ? [{ title: event.meta.title, postedAt }] : [];
    });
  }

  async selectDigestCandidates(candidates, runtimeConfig, recentStories = []) {
    const maxItems = runtimeConfig.aiNews?.maxItems || 5;
    const topCandidates = candidates.slice(0, runtimeConfig.aiNews?.selectionCandidateLimit || 15);

    if (topCandidates.length === 0) {
      return [];
    }

    const minimumScore = runtimeConfig.aiNews?.minimumScore || 85;
    const fallbackSelection = topCandidates.filter((candidate) => candidate.score >= minimumScore).slice(0, maxItems);

    if (!hasLlmConfig()) {
      return fallbackSelection;
    }

    const result = await createChatCompletionWithFallback({
      primaryModel: this.models.generation,
      temperature: 0.2,
      responseFormat: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: [
            "You pick the stories for a daily AI news digest posted in a Discord community of developers who build with AI.",
            "Return only valid JSON with keys: selectedUrls (array of candidate urls, best first), reason.",
            `Pick between 1 and ${maxItems} stories. Never more than ${maxItems}.`,
            `Pick 3 to ${maxItems} only when there are that many genuinely interesting stories. Otherwise pick 1 or 2. Never pad the list with weak items.`,
            "Each pick must be a different story: when two candidates cover the same news, keep only the best source.",
            "recentlyCovered lists stories already posted in previous digests. Never pick a candidate about one of those stories (same launch, announcement, incident, paper or deal), even from another source or under another headline.",
            "A follow-up on a covered story is allowed only when it brings materially new facts, such as general availability, a price change or a fix.",
            "Interesting means materially relevant to people who build with AI: models, products, agents, developer tooling, infrastructure, pricing, adoption, security incidents, regulation.",
            "Return an empty list only when no candidate is about AI at all."
          ].join(" ")
        },
        {
          role: "user",
          content: JSON.stringify({
            recentlyCovered: recentStories,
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
      return fallbackSelection;
    }

    const selectedUrls = Array.isArray(parsed?.selectedUrls) ? parsed.selectedUrls : [];
    const selected = selectedUrls
      .map((url) => topCandidates.find((candidate) => candidate.sourceUrl === url))
      .filter(Boolean);

    return uniqueBy(selected, (candidate) => candidate.sourceUrl).slice(0, maxItems);
  }

  async writeDigestItems(candidates) {
    if (!hasLlmConfig()) {
      return fallbackDigestItems(candidates);
    }

    const result = await createChatCompletionWithFallback({
      primaryModel: this.models.generation,
      temperature: 0.4,
      responseFormat: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: [
            "Você escreve o resumo diário de notícias de IA de uma comunidade de desenvolvedores no Discord, no estilo de uma newsletter técnica brasileira.",
            "Escreva em português do Brasil, de forma factual, clara e direta, sem opinião.",
            "Use somente informações presentes no material de cada notícia. Nunca invente números, nomes, datas ou detalhes.",
            "Retorne apenas JSON válido."
          ].join(" ")
        },
        {
          role: "user",
          content: [
            "Para cada notícia abaixo, devolva um item, na mesma ordem.",
            "Formato: {\"items\":[{\"url\":\"...\",\"headline\":\"...\",\"body\":\"...\"}]}",
            "",
            "Regras:",
            "- url: exatamente a url recebida.",
            "- headline: uma frase de manchete em português, sem ponto final.",
            "- body: de 2 a 4 frases explicando o que aconteceu, com números, nomes e detalhes concretos quando o material trouxer. Até 450 caracteres.",
            "- Se o material for pobre, escreva só 1 ou 2 frases. Não complete com suposições.",
            "- Não cite a fonte no body: ela é adicionada depois.",
            "- Sem travessão, sem emojis, sem links no texto.",
            "",
            JSON.stringify({
              news: candidates.map((candidate) => ({
                url: candidate.sourceUrl,
                title: candidate.title,
                summary: candidate.summary,
                description: candidate.description,
                articleText: candidate.articleText
              }))
            }, null, 2)
          ].join("\n")
        }
      ]
    });

    const parsed = JSON.parse(result.content);
    const writtenItems = Array.isArray(parsed?.items) ? parsed.items : [];

    return candidates
      .map((candidate) => {
        const written = writtenItems.find((item) => item?.url === candidate.sourceUrl);

        if (!written || !written.body) {
          return null;
        }

        return {
          url: candidate.sourceUrl,
          sourceTitle: candidate.title,
          headline: cleanHeadline(written.headline || candidate.title),
          body: truncateAgentText(sanitizeAgentText(written.body), 600),
          siteName: candidate.siteName
        };
      })
      .filter(Boolean);
  }

  // Builds the digest without sending it: candidates, picks, text and the
  // Discord messages ready to post.
  // One or two lines in Steve's own voice on the day's news. Written apart
  // from the stories, which stay factual. Without it the digest just has
  // no opening.
  async writeOpening(items, persona) {
    if (!hasLlmConfig() || !persona?.systemPrompt) {
      return null;
    }

    try {
      const result = await createChatCompletionWithFallback({
        primaryModel: this.models.generation,
        temperature: 0.9,
        messages: [
          {
            role: "system",
            content: persona.systemPrompt
          },
          {
            role: "user",
            content: [
              "Escreva a abertura do Steve Letter de hoje, o resumo diário de notícias de IA que você posta no Discord.",
              "É a sua visão sobre o conjunto das notícias abaixo, em 1 ou 2 linhas curtas, no seu jeito: arrogante, elegante, bem-humorado.",
              "Exemplos do tom: \"Hoje a bruxa tá solta no mundo sec.\" / \"Lá vem pedrada, segura!\"",
              "Não repita as manchetes, não resuma as notícias uma por uma, não use travessão, emoji nem hashtag. Até 200 caracteres.",
              "Responda só com a abertura.",
              "",
              items.map((item) => `- ${item.headline}`).join("\n")
            ].join("\n")
          }
        ]
      });
      const opening = sanitizeAgentText(result.content).replace(/^["“]|["”]$/g, "").trim();

      return opening ? truncateAgentText(opening, 240) : null;
    } catch (error) {
      this.logger.warn("Digest opening failed", {
        error: error.message
      });
      return null;
    }
  }

  async buildDigest(runtimeConfig, state, channelConfig, persona) {
    const rawCandidates = await this.fetchCandidates(runtimeConfig);
    const candidates = filterRelevantCandidates(rawCandidates, runtimeConfig, postedUrlsForChannel(state, channelConfig));
    const recentStories = await this.listRecentStories(runtimeConfig, channelConfig.channelId);
    const selected = await this.selectDigestCandidates(candidates, runtimeConfig, recentStories);

    if (selected.length === 0) {
      return { candidates, selected, items: [], messages: [] };
    }

    const detailedCandidates = await Promise.all(
      selected.map(async (candidate) => ({
        ...candidate,
        ...(await fetchArticleDetails(candidate))
      }))
    );
    const items = await this.writeDigestItems(detailedCandidates);

    if (items.length === 0) {
      return { candidates, selected, items, messages: [] };
    }

    const opening = await this.writeOpening(items, persona);
    const messages = packBlocksIntoMessages(buildDigestBlocks(items, opening));

    return { candidates, selected, items, opening, messages };
  }

  async publishNews(client, { channelId = null, force = false } = {}) {
    const runtimeConfig = await this.runtimeRepository.getRuntimeConfig();

    if (!runtimeConfig.aiNews?.enabled && !force) {
      return false;
    }

    await this.stateRepository.setLastAiNewsCheck();

    const state = await this.stateRepository.getState();
    const channels = await this.channelRepository.listChannels();
    const channelConfig = channelId
      ? channels.find((channel) => channel.channelId === channelId)
      : channels.find((channel) => channel.allowAiNews);
    const persona = await this.personaRepository.getPersonaByKey("steve");

    if (!channelConfig || !persona?.enabled || (!force && !channelConfig.allowAiNews)) {
      return false;
    }

    // The daily limit counts per channel: a manual test elsewhere does not
    // use up the news channel's digest of the day.
    const today = new Date().toISOString().slice(0, 10);
    const maxPostsPerDay = runtimeConfig.aiNews?.maxPostsPerDay || 1;
    const postsToday = state.channels?.[channelConfig.channelId]?.aiNewsCountsByDate?.[today] || 0;

    if (!force && postsToday >= maxPostsPerDay) {
      return false;
    }

    const discordChannel = await client.channels.fetch(channelConfig.channelId).catch(() => null);

    if (!discordChannel || !discordChannel.isTextBased()) {
      return false;
    }

    const digest = await this.buildDigest(runtimeConfig, state, channelConfig, persona);

    await this.eventRepository.saveEvent({
      type: "ai_news_selection",
      triggerType: "ai_news",
      agentKey: persona.key,
      channelId: channelConfig.channelId,
      mode: "ai_news",
      published: false,
      reason: digest.messages.length > 0 ? "digest_ready" : "no_relevant_candidate",
      meta: {
        candidateCount: digest.candidates.length,
        selectedUrls: digest.selected.map((candidate) => candidate.sourceUrl),
        writtenCount: digest.items.length
      }
    });

    if (digest.messages.length === 0) {
      return false;
    }

    for (const content of digest.messages) {
      const published = await discordChannel.send({
        content,
        allowedMentions: { parse: [] }
      });

      await this.messageIngestionService.ingestAgentMessage({
        discordMessage: published,
        agentKey: persona.key,
        replyToMessageId: null,
        mode: "ai_news"
      });
    }

    const sourceUrls = digest.items.map((item) => normalizeNewsUrl(item.url));

    await this.stateRepository.recordPublishedMessage({
      agentKey: persona.key,
      channelId: channelConfig.channelId,
      mode: "ai_news"
    });
    await this.stateRepository.recordAiNewsPublished({
      agentKey: persona.key,
      channelId: channelConfig.channelId,
      sourceUrls
    });
    await this.eventRepository.saveEvent({
      type: "ai_news_published",
      triggerType: "ai_news",
      agentKey: persona.key,
      channelId: channelConfig.channelId,
      mode: "ai_news",
      published: true,
      reason: "digest",
      meta: {
        messageCount: digest.messages.length,
        items: digest.items.map((item) => ({
          siteName: item.siteName,
          url: item.url,
          sourceTitle: item.sourceTitle,
          headline: item.headline
        }))
      }
    });

    this.logger.info("AI news digest published", {
      channelId: channelConfig.channelId,
      itemCount: digest.items.length,
      messageCount: digest.messages.length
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
