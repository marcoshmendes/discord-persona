const { openRouter } = require("../config/env");

function hasLlmConfig() {
  return Boolean(openRouter.apiKey && openRouter.generationModel);
}

function buildModelChain(primaryModel, extraFallbacks = []) {
  return [
    primaryModel,
    ...extraFallbacks,
    ...openRouter.fallbackModels
  ].filter(Boolean).filter((model, index, list) => list.indexOf(model) === index);
}

function isRetryableModelError(error) {
  const message = error.message || "";
  return (
    message.includes(" 429 ") ||
    message.includes(" 502 ") ||
    message.includes(" 503 ") ||
    message.includes(" 504 ") ||
    message.toLowerCase().includes("rate-limit") ||
    message.toLowerCase().includes("rate limited") ||
    message.toLowerCase().includes("temporarily") ||
    message.toLowerCase().includes("provider returned error") ||
    message.toLowerCase().includes("timeout")
  );
}

async function createChatCompletion({ messages, model, temperature = 0.7, responseFormat }) {
  if (!openRouter.apiKey || !model) {
    throw new Error("OpenRouter not configured");
  }

  const response = await fetch(`${openRouter.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${openRouter.apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": openRouter.appUrl,
      "X-Title": "Discord Persona"
    },
    body: JSON.stringify({
      model,
      messages,
      temperature,
      response_format: responseFormat
    })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenRouter error: ${response.status} - ${errorText}`);
  }

  const payload = await response.json();
  return payload.choices?.[0]?.message?.content || "";
}

async function createChatCompletionWithFallback({
  messages,
  primaryModel,
  fallbackModels = [],
  temperature = 0.7,
  responseFormat,
  parseResponse
}) {
  const attemptedModels = [];
  let lastError = null;

  for (const model of buildModelChain(primaryModel, fallbackModels)) {
    attemptedModels.push(model);

    try {
      const content = await createChatCompletion({
        messages,
        model,
        temperature,
        responseFormat
      });

      const parsed = parseResponse ? parseResponse(content) : content;

      return {
        content,
        parsed,
        model,
        attemptedModels
      };
    } catch (error) {
      lastError = error;

      if (!isRetryableModelError(error)) {
        error.attemptedModels = attemptedModels;
        throw error;
      }
    }
  }

  const fallbackError = lastError || new Error("All models failed");
  fallbackError.attemptedModels = attemptedModels;
  throw fallbackError;
}

module.exports = {
  hasLlmConfig,
  createChatCompletion,
  createChatCompletionWithFallback
};
