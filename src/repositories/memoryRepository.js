const { getDatabase, runInTransaction } = require("../storage/database");

const MAX_KEYWORDS_PER_PARTICIPANT = 40;
const MAX_OWNER_NOTES_PER_PARTICIPANT = 10;

const STOPWORDS = new Set([
  "de",
  "da",
  "do",
  "das",
  "dos",
  "a",
  "o",
  "e",
  "é",
  "em",
  "um",
  "uma",
  "pra",
  "para",
  "que",
  "na",
  "no",
  "com",
  "os",
  "as",
  "se",
  "por",
  "mas",
  "ou",
  "como",
  "isso",
  "essa",
  "esse",
  "mais",
  "menos",
  "muito",
  "sobre"
]);

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 4 && !STOPWORDS.has(token));
}

function looksLikeQuestion(text) {
  const normalized = String(text || "").trim().toLowerCase();
  return normalized.includes("?")
    || /^(como|qual|quais|por que|porque|vale|compensa|algu[eé]m|tem|d[aá] pra)\b/.test(normalized);
}

function topKeywords(keywordCounts) {
  return Object.fromEntries(
    Object.entries(keywordCounts || {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_KEYWORDS_PER_PARTICIPANT)
  );
}

function countWords(content) {
  return String(content).trim().split(/\s+/).filter(Boolean).length;
}

function profileFromRow(row) {
  return {
    authorId: row.author_id,
    authorName: row.author_name,
    displayName: row.display_name || undefined,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    messageCount: row.message_count,
    questionCount: row.question_count,
    mentionedAgentCount: row.mentioned_agent_count,
    totalWords: row.total_words,
    keywordCounts: JSON.parse(row.keyword_counts || "{}"),
    channels: JSON.parse(row.channels || "{}"),
    traits: [],
    traitsUpdatedAt: row.traits_updated_at || undefined,
    ownerNotes: []
  };
}

function ensureParticipant(db, { authorId, authorName, createdAt }) {
  db.prepare("INSERT OR IGNORE INTO participants (author_id, author_name, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)")
    .run(authorId, authorName || authorId, createdAt || null, createdAt || null);
}

function loadNotes(db) {
  const memories = {
    server_profile: [],
    persona_notes: {},
    channel_notes: {}
  };
  const rows = db.prepare("SELECT scope, scope_key, text FROM memory_notes ORDER BY position, id").all();

  for (const row of rows) {
    if (row.scope === "server") {
      memories.server_profile.push(row.text);
    } else if (row.scope === "persona") {
      memories.persona_notes[row.scope_key] ||= [];
      memories.persona_notes[row.scope_key].push(row.text);
    } else if (row.scope === "channel") {
      memories.channel_notes[row.scope_key] ||= [];
      memories.channel_notes[row.scope_key].push(row.text);
    }
  }

  return memories;
}

function loadProfiles(db) {
  const profiles = {};

  for (const row of db.prepare("SELECT * FROM participants").all()) {
    profiles[row.author_id] = profileFromRow(row);
  }

  const traitRows = db
    .prepare("SELECT author_id, source, text, created_at FROM participant_traits ORDER BY author_id, source, position, id")
    .all();

  for (const row of traitRows) {
    const profile = profiles[row.author_id];

    if (!profile) {
      continue;
    }

    if (row.source === "owner") {
      profile.ownerNotes.push({ text: row.text, createdAt: row.created_at });
    } else {
      profile.traits.push(row.text);
    }
  }

  return profiles;
}

// Same shape the JSON storage had, so the persona engine and the services
// read memories the way they always did.
async function getMemories() {
  const db = getDatabase();

  return {
    ...loadNotes(db),
    participant_profiles: loadProfiles(db)
  };
}

async function updateParticipantProfile({ authorId, authorName, displayName = null, channelId, content, createdAt, mentionedAgentKeys = [] }) {
  if (!authorId || !authorName || !content) {
    return null;
  }

  return runInTransaction((db) => {
    ensureParticipant(db, { authorId, authorName, createdAt });

    const profile = profileFromRow(db.prepare("SELECT * FROM participants WHERE author_id = ?").get(authorId));

    for (const token of tokenize(content)) {
      profile.keywordCounts[token] = (profile.keywordCounts[token] || 0) + 1;
    }

    profile.channels[channelId] ||= { messageCount: 0, lastSeenAt: createdAt };
    profile.channels[channelId].messageCount += 1;
    profile.channels[channelId].lastSeenAt = createdAt;

    db.prepare(`
      UPDATE participants SET
        author_name = ?,
        display_name = COALESCE(?, display_name),
        last_seen_at = ?,
        message_count = message_count + 1,
        question_count = question_count + ?,
        mentioned_agent_count = mentioned_agent_count + ?,
        total_words = total_words + ?,
        keyword_counts = ?,
        channels = ?
      WHERE author_id = ?
    `).run(
      authorName,
      displayName,
      createdAt,
      looksLikeQuestion(content) ? 1 : 0,
      mentionedAgentKeys.length > 0 ? 1 : 0,
      countWords(content),
      JSON.stringify(topKeywords(profile.keywordCounts)),
      JSON.stringify(profile.channels),
      authorId
    );

    return true;
  });
}

// Traits are what Steve learned from the conversations; the people memory
// cycle rewrites the whole list each time it reads new messages about someone.
async function applyParticipantTraits(updates, updatedAt) {
  runInTransaction((db) => {
    const deleteObserved = db.prepare("DELETE FROM participant_traits WHERE author_id = ? AND source = 'observed'");
    const insertTrait = db.prepare("INSERT INTO participant_traits (author_id, source, text, position, created_at) VALUES (?, 'observed', ?, ?, ?)");
    const markUpdated = db.prepare("UPDATE participants SET traits_updated_at = ? WHERE author_id = ?");

    for (const update of updates) {
      ensureParticipant(db, { authorId: update.authorId, authorName: update.authorName, createdAt: updatedAt });
      deleteObserved.run(update.authorId);

      update.traits.forEach((trait, index) => {
        insertTrait.run(update.authorId, trait, index, updatedAt);
      });

      markUpdated.run(updatedAt, update.authorId);
    }
  });
}

// Owner notes are facts the server owner told Steve directly (/agent-remember).
// The trait cycle never removes them.
async function addOwnerNote({ authorId, authorName, displayName = null, text, createdAt }) {
  runInTransaction((db) => {
    ensureParticipant(db, { authorId, authorName, createdAt });

    if (displayName) {
      db.prepare("UPDATE participants SET display_name = ? WHERE author_id = ?").run(displayName, authorId);
    }

    const nextPosition = db
      .prepare("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM participant_traits WHERE author_id = ? AND source = 'owner'")
      .get(authorId).next;

    db.prepare("INSERT INTO participant_traits (author_id, source, text, position, created_at) VALUES (?, 'owner', ?, ?, ?)")
      .run(authorId, text, nextPosition, createdAt);

    db.prepare(`
      DELETE FROM participant_traits
      WHERE author_id = ? AND source = 'owner' AND id NOT IN (
        SELECT id FROM participant_traits WHERE author_id = ? AND source = 'owner' ORDER BY position DESC LIMIT ?
      )
    `).run(authorId, authorId, MAX_OWNER_NOTES_PER_PARTICIPANT);
  });

  return true;
}

async function forgetParticipant(authorId) {
  return runInTransaction((db) => {
    const exists = db.prepare("SELECT 1 FROM participants WHERE author_id = ?").get(authorId);

    if (!exists) {
      return false;
    }

    db.prepare("DELETE FROM participant_traits WHERE author_id = ?").run(authorId);
    db.prepare("UPDATE participants SET keyword_counts = '{}', traits_updated_at = NULL WHERE author_id = ?").run(authorId);
    return true;
  });
}

// Recomputes every participant's counters from the stored messages. Used
// after importing the Discord history, when the old counters (which started
// in July 2026) no longer match what is stored. Traits and names are kept.
function rebuildParticipantStats(messages, displayNames = {}) {
  const statsByAuthor = new Map();

  for (const message of messages) {
    if (message.sourceType !== "human" || !message.authorId || !message.content) {
      continue;
    }

    const stats = statsByAuthor.get(message.authorId) || {
      authorName: message.authorName,
      firstSeenAt: message.createdAt,
      lastSeenAt: message.createdAt,
      messageCount: 0,
      questionCount: 0,
      mentionedAgentCount: 0,
      totalWords: 0,
      keywordCounts: {},
      channels: {}
    };

    stats.authorName = message.authorName || stats.authorName;
    stats.lastSeenAt = message.createdAt;
    stats.messageCount += 1;
    stats.questionCount += looksLikeQuestion(message.content) ? 1 : 0;
    stats.mentionedAgentCount += message.mentionedAgentKeys?.length > 0 ? 1 : 0;
    stats.totalWords += countWords(message.content);

    for (const token of tokenize(message.content)) {
      stats.keywordCounts[token] = (stats.keywordCounts[token] || 0) + 1;
    }

    stats.channels[message.channelId] ||= { messageCount: 0, lastSeenAt: message.createdAt };
    stats.channels[message.channelId].messageCount += 1;
    stats.channels[message.channelId].lastSeenAt = message.createdAt;

    statsByAuthor.set(message.authorId, stats);
  }

  return runInTransaction((db) => {
    const updateStats = db.prepare(`
      UPDATE participants SET
        author_name = ?,
        display_name = COALESCE(display_name, ?),
        first_seen_at = ?,
        last_seen_at = ?,
        message_count = ?,
        question_count = ?,
        mentioned_agent_count = ?,
        total_words = ?,
        keyword_counts = ?,
        channels = ?
      WHERE author_id = ?
    `);

    for (const [authorId, stats] of statsByAuthor) {
      ensureParticipant(db, { authorId, authorName: stats.authorName, createdAt: stats.firstSeenAt });
      updateStats.run(
        stats.authorName || authorId,
        displayNames[authorId] || null,
        stats.firstSeenAt,
        stats.lastSeenAt,
        stats.messageCount,
        stats.questionCount,
        stats.mentionedAgentCount,
        stats.totalWords,
        JSON.stringify(topKeywords(stats.keywordCounts)),
        JSON.stringify(stats.channels),
        authorId
      );
    }

    return statsByAuthor.size;
  });
}

// One-time import of the old data/memories.json.
function importLegacyMemories(memories) {
  return runInTransaction((db) => {
    const insertNote = db.prepare("INSERT INTO memory_notes (scope, scope_key, text, position) VALUES (?, ?, ?, ?)");
    const insertTrait = db.prepare("INSERT INTO participant_traits (author_id, source, text, position, created_at) VALUES (?, ?, ?, ?, ?)");
    const insertParticipant = db.prepare(`
      INSERT OR REPLACE INTO participants (
        author_id, author_name, display_name, first_seen_at, last_seen_at, message_count, question_count,
        mentioned_agent_count, total_words, keyword_counts, channels, traits_updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    (memories.server_profile || []).forEach((text, index) => insertNote.run("server", "", text, index));

    for (const [scope, groups] of [["persona", memories.persona_notes], ["channel", memories.channel_notes]]) {
      for (const [scopeKey, notes] of Object.entries(groups || {})) {
        (notes || []).forEach((text, index) => insertNote.run(scope, scopeKey, text, index));
      }
    }

    const profiles = Object.values(memories.participant_profiles || {});

    for (const profile of profiles) {
      insertParticipant.run(
        profile.authorId,
        profile.authorName || profile.authorId,
        profile.displayName || null,
        profile.firstSeenAt || null,
        profile.lastSeenAt || null,
        profile.messageCount || 0,
        profile.questionCount || 0,
        profile.mentionedAgentCount || 0,
        profile.totalWords || 0,
        JSON.stringify(profile.keywordCounts || {}),
        JSON.stringify(profile.channels || {}),
        profile.traitsUpdatedAt || null
      );

      (profile.traits || []).forEach((text, index) => {
        insertTrait.run(profile.authorId, "observed", text, index, profile.traitsUpdatedAt || profile.lastSeenAt || new Date().toISOString());
      });

      (profile.ownerNotes || []).forEach((note, index) => {
        insertTrait.run(profile.authorId, "owner", note.text, index, note.createdAt || new Date().toISOString());
      });
    }

    return profiles.length;
  });
}

module.exports = {
  getMemories,
  updateParticipantProfile,
  applyParticipantTraits,
  addOwnerNote,
  forgetParticipant,
  rebuildParticipantStats,
  importLegacyMemories
};
