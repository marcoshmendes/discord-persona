function buildDecisionPrompt({ persona, topic, activityLevel, recentContext, summary, triggerType }) {
  const allowedModes = triggerType === "spontaneous"
    ? "short_comment, reflection, silence"
    : triggerType === "ambient_question"
      ? "direct_reply, silence"
    : "direct_reply, short_comment, reflection, silence";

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
- For spontaneous comments, speak only when recent context contains a concrete question, disagreement, trade-off, launch, bug, tool, link or claim worth advancing.
- For spontaneous comments, do not invent a detached topic and do not produce vague philosophy or moral lessons.
- For ambient questions, reply only if the latest question is concrete and you can add something useful without hijacking the conversation.
- For ambient questions, prefer silence if the answer would be generic, obvious, repetitive or intrusive.
- If there is no strong anchor in recent context, choose silence.
- Use mode as one of: ${allowedModes}.`;
}

function buildGenerationMessages({ personaContext, recentContext, userMessage, decisionMode, topic, summary }) {
  const memoryBlock = [
    ...personaContext.memories.serverProfile,
    ...personaContext.memories.personaNotes,
    ...personaContext.memories.channelNotes,
    ...personaContext.memories.participantNotes
  ].join("\n");
  const responseStyleBlock = (personaContext.persona.responseStyle || []).join("\n- ");
  const goodExamplesBlock = (personaContext.persona.examples?.good || []).join("\n- ");
  const badExamplesBlock = (personaContext.persona.examples?.bad || []).join("\n- ");
  const maxLength = personaContext.persona.maxMessageLength || 800;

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
        `Persona response style:\n- ${responseStyleBlock || "none"}`,
        `Good style examples:\n- ${goodExamplesBlock || "none"}`,
        `Bad style examples:\n- ${badExamplesBlock || "none"}`,
        `Relevant memories:\n${memoryBlock || "none"}`,
        [
          "Como tratar as pessoas:",
          "- As memórias acima dizem quem é cada um. Fale como quem conhece a galera há tempo, não como um assistente.",
          "- Pode provocar de leve, com a sua arrogância elegante, a partir do que sabe: chamar de briguento quem vive discutindo com você, tratar quem trabalha na Apple como seu funcionário, cobrar quem nunca fala com você.",
          "- Use a memória só quando encaixar na conversa. Não liste o que sabe da pessoa e não repita a mesma piada com a mesma pessoa.",
          "- A provocação é sempre de amigo: nunca ofenda, humilhe ou xingue ninguém.",
          "- Nunca brinque com aparência, corpo, família, religião, política, orientação sexual, origem, saúde ou dinheiro.",
          "- Não exponha nada pessoal que a pessoa não tenha dito em público.",
          "- Se alguém parecer chateado de verdade ou pedir para parar, pare a brincadeira e trate com respeito."
        ].join("\n"),
        `Recent channel context:\n${recentContext || "none"}`,
        `User message, if any:\n${userMessage || "none"}`,
        "Write one Discord message. Keep it natural, concise, useful, in Brazilian Portuguese unless context is clearly English. Never claim to be the real person.",
        "If this is a spontaneous message, anchor it to something concrete from the recent channel context.",
        "Do not sound like a lecture, sermon, vague deep thought or abstract life lesson.",
        "Do not introduce a random topic out of nowhere.",
        "Prefer a short observation, question or opinion that clearly fits what people were already discussing.",
        `Hard limit: keep final message at or under ${maxLength} characters.`
      ].join("\n\n")
    }
  ];
}

module.exports = {
  buildDecisionPrompt,
  buildGenerationMessages
};
