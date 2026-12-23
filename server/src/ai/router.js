import { GoogleGenAI } from '@google/genai';

const modelDefaults = {
  groqFast: 'llama-3.1-8b-instant',
  groqSmart: 'openai/gpt-oss-120b',
  geminiFallback: 'gemma-4-31b-it',
  geminiQaFallback: 'gemini-3.5-flash-lite'
};

function providerPlan(task) {
  if (task === 'commentary' || task === 'moderation') {
    return {
      groqModel: process.env.GROQ_FAST_MODEL || modelDefaults.groqFast,
      geminiModel: process.env.GEMINI_FALLBACK_MODEL || modelDefaults.geminiFallback
    };
  }
  if (task === 'ask' || task === 'summary') {
    return {
      groqModel: process.env.GROQ_SMART_MODEL || modelDefaults.groqSmart,
      geminiModel: process.env.GEMINI_QA_FALLBACK_MODEL
        || process.env.GEMINI_FALLBACK_MODEL
        || modelDefaults.geminiQaFallback
    };
  }
  return null;
}

async function generateWithGroq({ apiKey, model, systemPrompt, userPrompt, maxTokens, timeoutMs, jsonMode }) {
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt || '' },
        { role: 'user', content: userPrompt || '' }
      ],
      max_tokens: maxTokens,
      temperature: 0.1,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {})
    })
  });

  if (!response.ok) throw new Error(`Groq returned HTTP ${response.status}`);
  const result = await response.json();
  const content = result.choices?.[0]?.message?.content;
  return typeof content === 'string' && content.trim() ? content.trim() : null;
}

async function generateWithGemini({
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  maxTokens,
  timeoutMs,
  jsonMode
}) {
  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model,
    contents: userPrompt || '',
    config: {
      systemInstruction: systemPrompt || '',
      maxOutputTokens: maxTokens,
      abortSignal: AbortSignal.timeout(timeoutMs),
      ...(jsonMode ? { responseMimeType: 'application/json' } : {})
    }
  });
  return typeof response.text === 'string' && response.text.trim()
    ? response.text.trim()
    : null;
}

function safeErrorMessage(error, apiKey) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replaceAll(apiKey, '[redacted]').slice(0, 180);
}

export async function generateText({
  task,
  systemPrompt = '',
  userPrompt = '',
  maxTokens = 256,
  timeoutMs = 4000,
  jsonMode = false
}) {
  const plan = providerPlan(task);
  if (!plan) return null;

  const groqApiKey = process.env.GROQ_API_KEY?.trim();
  let groqFailure;
  if (groqApiKey) {
    try {
      const text = await generateWithGroq({
        apiKey: groqApiKey,
        model: plan.groqModel,
        systemPrompt,
        userPrompt,
        maxTokens,
        timeoutMs,
        jsonMode
      });
      if (text) return text;
      groqFailure = 'returned no text';
    } catch (error) {
      groqFailure = safeErrorMessage(error, groqApiKey);
    }
  }

  const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
  let geminiFailure;
  if (geminiApiKey) {
    try {
      const text = await generateWithGemini({
        apiKey: geminiApiKey,
        model: plan.geminiModel,
        systemPrompt,
        userPrompt,
        maxTokens,
        timeoutMs,
        jsonMode
      });
      if (text) return text;
      geminiFailure = 'returned no text';
    } catch (error) {
      geminiFailure = safeErrorMessage(error, geminiApiKey);
    }
  }

  if (groqFailure && geminiFailure) {
    console.warn(`AI text generation failed for both providers (${task}); Groq: ${groqFailure}; Gemini: ${geminiFailure}.`);
  }

  return null;
}
