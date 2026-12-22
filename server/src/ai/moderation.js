import { generateText } from './router.js';

const blockedPatterns = [
  /\bf[\W_]*u[\W_]*c[\W_]*k(?:[\W_]*i[\W_]*n[\W_]*g|[\W_]*e[\W_]*r)?\b/i,
  /\bs[\W_]*h[\W_]*i[\W_]*t(?:[\W_]*t[\W_]*y)?\b/i,
  /\bb[\W_]*i[\W_]*t[\W_]*c[\W_]*h(?:[\W_]*e[\W_]*s)?\b/i,
  /\ba[\W_]*s[\W_]*s[\W_]*h[\W_]*o[\W_]*l[\W_]*e[\W_]*s?\b/i,
  /\bb[\W_]*a[\W_]*s[\W_]*t[\W_]*a[\W_]*r[\W_]*d[\W_]*s?\b/i,
  /\bc[\W_]*u[\W_]*n[\W_]*t[\W_]*s?\b/i,
  /\bd[\W_]*i[\W_]*c[\W_]*k[\W_]*s?\b/i,
  /\bn[\W_]*[i1!][\W_]*[gq9][\W_]*[gq9][\W_]*[e3a@][\W_]*r?\b/i,
  /\bf[\W_]*[a@][\W_]*[gq9](?:[\W_]*[gq9][\W_]*[o0][\W_]*[t7])?\b/i,
  /\bc[\W_]*h[\W_]*i[\W_]*n[\W_]*k[\W_]*s?\b/i,
  /\bs[\W_]*p[\W_]*i[\W_]*c[\W_]*s?\b/i,
  /\bk[\W_]*i[\W_]*k[\W_]*e[\W_]*s?\b/i,
  /\br[\W_]*e[\W_]*t[\W_]*a[\W_]*r[\W_]*d(?:[\W_]*e[\W_]*d)?\b/i,
  /\bd[\W_]*a[\W_]*m[\W_]*n\b/i,
  /\bc[\W_]*r[\W_]*a[\W_]*p\b/i,
  /\bass\b/i,
  /\bw[\W_]*h[\W_]*o[\W_]*r[\W_]*e[\W_]*s?\b/i,
  /\bs[\W_]*l[\W_]*u[\W_]*t[\W_]*s?\b/i,
  /\bd[\W_]*u[\W_]*m[\W_]*b[\W_]*[\W_]*a[\W_]*s[\W_]*s\b/i,
  /\b(?:idiot|moron|loser|worthless|pathetic)\b/i,
  /\byou(?:'re|\s+are)?\s+(?:a\s+)?(?:idiot|moron|loser|worthless|pathetic)\b/i,
  /\b(?:i\s+will|i'll|i\s+want\s+to|i\s+am\s+going\s+to|i'm\s+going\s+to|i'm\s+gonna|we\s+will)\s+(?:kill|murder|hurt|harm|beat|shoot|stab|attack|rape|poison|bomb|burn)\s+(?:you|him|her|them|your\s+family)\b/i,
  /\b(?:kill|murder|hurt|harm|beat|shoot|stab|attack)\s+you\b/i,
  /\b(?:kill|hurt|harm)\s+yourself\b/i,
  /\bk[\W_]*y[\W_]*s\b/i,
  /\bi\s+hope\s+you\s+die\b/i,
  /\byou\s+(?:should|deserve\s+to)\s+die\b/i,
  /\bgo\s+die\b/i
];

export async function moderateText(text) {
  const normalizedText = String(text).normalize('NFKC');
  if (blockedPatterns.some((pattern) => pattern.test(normalizedText))) {
    return { allowed: false, reason: 'Message blocked by moderation' };
  }

  if (
    process.env.NODE_ENV === 'test'
    || (!process.env.GROQ_API_KEY?.trim() && !process.env.GEMINI_API_KEY?.trim())
  ) {
    return { allowed: true };
  }

  const result = await generateText({
    task: 'moderation',
    systemPrompt: 'Assess whether the user message contains abusive, hateful, harassing, or threatening content. Return only JSON with boolean allowed and a brief reason.',
    userPrompt: JSON.stringify({ text: normalizedText }),
    maxTokens: 30,
    timeoutMs: 1800,
    jsonMode: true
  });

  if (!result) return { allowed: true };

  try {
    const parsed = JSON.parse(result);
    if (parsed.allowed === false) {
      return {
        allowed: false,
        reason: typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim()
          : 'Message blocked by moderation'
      };
    }
    if (parsed.allowed === true) return { allowed: true };
  } catch {}

  return { allowed: true };
}
