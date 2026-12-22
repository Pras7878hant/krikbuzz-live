import Ball from '../models/Ball.js';
import InningsSummary from '../models/InningsSummary.js';
import { computeScorecard } from '../engine/scorecard.js';
import { generateText } from './router.js';

function parseJson(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
  return JSON.parse(cleaned);
}

function buildFallback(stats) {
  const topBatter = [...stats.batting].sort((a, b) => b.runs - a.runs)[0];
  return {
    summaryText: `The innings finished on ${stats.runs}/${stats.wickets} after ${stats.overs} overs.`,
    highlights: [
      `${stats.runs} runs were scored at a run rate of ${stats.runRate}.`,
      `${stats.wickets} ${stats.wickets === 1 ? 'wicket' : 'wickets'} fell in ${stats.legalBalls} legal balls.`,
      topBatter
        ? `${topBatter.batter} top-scored with ${topBatter.runs} runs.`
        : 'No batter faced a ball in the innings.'
    ]
  };
}

export async function generateInningsSummary({
  matchId,
  cycleNumber,
  innings,
  hub,
  publishEvent
}) {
  const balls = await Ball.find({ matchId, cycleNumber, innings }).sort({ seq: 1 }).lean();
  const scorecard = computeScorecard(balls, innings);
  const overMap = new Map();
  for (const ball of balls) {
    const overRuns = overMap.get(ball.over) || 0;
    overMap.set(ball.over, overRuns + Number(ball.totalRuns || 0));
  }
  const stats = {
    innings,
    runs: scorecard.runs,
    wickets: scorecard.wickets,
    legalBalls: scorecard.legalBalls,
    overs: scorecard.overs,
    runRate: scorecard.runRate,
    batting: scorecard.batting,
    bowling: scorecard.bowling,
    overTotals: [...overMap.entries()]
      .sort(([a], [b]) => a - b)
      .map(([over, runs]) => ({ over, runs }))
  };

  const generated = await generateText({
    task: 'summary',
    systemPrompt: 'Summarize only the supplied innings statistics. Return JSON with summaryText and exactly three concise highlights. Do not invent facts.',
    userPrompt: JSON.stringify(stats),
    maxTokens: 260,
    timeoutMs: 4000,
    jsonMode: true
  });

  let content = null;
  if (generated) {
    try {
      const parsed = parseJson(generated);
      if (
        typeof parsed.summaryText === 'string'
        && parsed.summaryText.trim()
        && Array.isArray(parsed.highlights)
        && parsed.highlights.length === 3
        && parsed.highlights.every((item) => typeof item === 'string' && item.trim())
      ) {
        content = {
          summaryText: parsed.summaryText.trim(),
          highlights: parsed.highlights.map((item) => item.trim())
        };
      }
    } catch {}
  }
  if (!content) content = buildFallback(stats);

  const summaryDoc = await InningsSummary.findOneAndUpdate(
    { matchId, cycleNumber, innings },
    {
      $set: {
        summaryText: content.summaryText,
        highlights: content.highlights,
        stats
      }
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  const summary = summaryDoc.toObject();
  const payload = { type: 'innings_summary', summary };
  hub?.broadcast?.(matchId, payload);
  if (publishEvent) await publishEvent(matchId, payload);
  return summary;
}
