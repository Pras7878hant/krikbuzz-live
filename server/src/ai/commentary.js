import Ball from '../models/Ball.js';
import { updateBall } from '../ws/ringBuffer.js';
import { generateText } from './router.js';

function plural(value, singular, pluralValue = `${singular}s`) {
  return value === 1 ? singular : pluralValue;
}

export function buildTemplateCommentary(ball) {
  const batter = ball.batter || 'The batter';
  const bowler = ball.bowler || 'the bowler';
  const runsOffBat = Number(ball.runsOffBat || 0);
  const totalRuns = Number(ball.totalRuns || 0);
  const extrasType = ball.extras?.type;

  if (ball.isWicket) {
    const dismissal = ball.wicketType ? `, ${ball.wicketType}` : '';
    return `${batter} is out${dismissal} off ${bowler}.`;
  }
  if (extrasType === 'wd') {
    return `${bowler} strays wide; ${totalRuns} ${plural(totalRuns, 'run')} added.`;
  }
  if (extrasType === 'nb') {
    return `${bowler} sends down a no-ball; ${totalRuns} ${plural(totalRuns, 'run')} added.`;
  }
  if (runsOffBat === 6) return `${batter} launches ${bowler} for six.`;
  if (runsOffBat === 4) return `${batter} cracks ${bowler} away for four.`;
  if (runsOffBat === 0) return `${bowler} keeps ${batter} quiet with a dot ball.`;
  return `${batter} takes ${runsOffBat} ${plural(runsOffBat, 'run')} off ${bowler}.`;
}

function cleanCommentary(text) {
  const firstLine = text.trim().split(/\r?\n/, 1)[0].trim();
  return firstLine.split(/\s+/).slice(0, 22).join(' ');
}

export async function generateAndBroadcastCommentary({ ball, hub, publishEvent }) {
  const viewerCount = hub?.getConnectedCount?.(ball.matchId) ?? 0;
  let commentary = buildTemplateCommentary(ball);

  if (viewerCount > 0) {
    const ballFacts = {
      batter: ball.batter,
      bowler: ball.bowler,
      runsOffBat: ball.runsOffBat,
      extras: ball.extras,
      totalRuns: ball.totalRuns,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      scoreSnapshot: ball.scoreSnapshot
    };
    const generated = await generateText({
      task: 'commentary',
      systemPrompt: 'Write one crisp broadcast line of no more than 22 words using only the supplied ball facts. Do not invent details.',
      userPrompt: JSON.stringify(ballFacts),
      maxTokens: 45,
      timeoutMs: 2500
    });
    if (generated?.trim()) commentary = cleanCommentary(generated);
  }

  await Ball.updateOne(
    { matchId: ball.matchId, seq: ball.seq },
    { $set: { commentary } }
  );
  updateBall(ball.matchId, ball.seq, { commentary });

  const payload = {
    type: 'commentary',
    matchId: ball.matchId,
    seq: ball.seq,
    commentary
  };
  hub?.broadcast?.(ball.matchId, payload);
  if (publishEvent) await publishEvent(ball.matchId, payload);
  return commentary;
}
