function buildDecisionPrompt({ persona, topic, activityLevel, recentContext, summary, triggerType }) {
  return `You are the decision engine for a Discord social AI agent.

Return only valid JSON with keys: shouldSpeak, mode, confidence, reason.

Persona:
${JSON.stringify({
  key: persona.key,
  displayName: persona.displayName,
  tone: persona.tone,
  speaksAbout: persona.speaksAbout,
  avoids: persona.avoids
}, null, 2)}

Trigger type: ${triggerType}
Activity level: ${activityLevel}
Dominant topic: ${topic}
Recent summary: ${summary || "none"}

Recent context:
${recentContext || "none"}

Rules:
- Prefer silence when uncertain.
- Avoid generic comments.
- Avoid repeating ideas.
- Use mode as one of: direct_reply, short_comment, reflection, new_topic, silence.`;
}

function buildGenerationMessages({ personaContext, recentContext, userMessage, decisionMode, topic, summary }) {
  const memoryBlock = [
    ...personaContext.memories.serverProfile,
    ...personaContext.memories.personaNotes,
    ...personaContext.memories.channelNotes
  ].join("\n");

  return [
    {
      role: "system",
      content: personaContext.systemPrompt
    },
    {
      role: "user",
      content: [
        `Decision mode: ${decisionMode}`,
        `Dominant topic: ${topic || "general"}`,
        `Channel summary: ${summary || "none"}`,
        `Relevant memories:\n${memoryBlock || "none"}`,
        `Recent channel context:\n${recentContext || "none"}`,
        `User message, if any:\n${userMessage || "none"}`,
        "Write one Discord message. Keep it natural, concise, useful, in Brazilian Portuguese unless context is clearly English. Never claim to be the real person."
      ].join("\n\n")
    }
  ];
}

module.exports = {
  buildDecisionPrompt,
  buildGenerationMessages
};
