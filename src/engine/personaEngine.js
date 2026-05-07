function buildPersonaContext(persona, memories, channelId) {
  const personaNotes = memories.persona_notes?.[persona.key] || [];
  const channelNotes = memories.channel_notes?.[channelId] || [];

  return {
    systemPrompt: persona.systemPrompt,
    persona,
    memories: {
      serverProfile: memories.server_profile || [],
      personaNotes,
      channelNotes
    }
  };
}

module.exports = {
  buildPersonaContext
};
