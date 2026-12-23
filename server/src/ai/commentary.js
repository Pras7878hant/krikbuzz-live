import Ball from '../models/Ball.js';
import Match from '../models/Match.js';
import { updateBall } from '../ws/ringBuffer.js';
import { generateText } from './router.js';

function choosePhrase(ball, phrases) {
  const sequence = Math.max(1, Number(ball.seq) || 1);
  return phrases[(sequence - 1) % phrases.length];
}

function scoreContext(ball) {
  const score = ball.scoreSnapshot || {};
  const runs = Number(score.runs ?? ball.totalRuns ?? 0);
  const wickets = Number(score.wickets ?? (ball.isWicket ? 1 : 0));
  return `${runs}/${wickets}`;
}

export function buildTemplateCommentary(ball) {
  const batter = ball.batter || 'The batter';
  const bowler = ball.bowler || 'the bowler';
  const runsOffBat = Number(ball.runsOffBat || 0);
  const totalRuns = Number(ball.totalRuns || 0);
  const extrasType = ball.extras?.type?.toLowerCase();
  const score = scoreContext(ball);

  if (ball.isWicket) {
    const dismissal = ball.wicketType?.toLowerCase();
    const dismissals = {
      bowled: [
        `Bowled! ${bowler} beats ${batter} and rattles the stumps; the score is ${score}.`,
        `${bowler} gets through ${batter}'s defence — timber! ${score} on the board.`
      ],
      caught: [
        `Taken! ${batter} is caught off ${bowler}; the fielding side has its breakthrough at ${score}.`,
        `${batter} finds a fielder and ${bowler} strikes; the score moves to ${score}.`
      ],
      lbw: [
        `Huge appeal, given! ${bowler} traps ${batter} lbw; the score is ${score}.`,
        `${batter} is pinned in front by ${bowler} — lbw, and it is ${score}.`
      ]
    };
    const phrases = dismissals[dismissal] || [
      `${batter} is gone off ${bowler}; a key wicket at ${score}.`,
      `${bowler} makes the breakthrough as ${batter} departs; the score is ${score}.`
    ];
    return choosePhrase(ball, phrases);
  }
  if (extrasType === 'wd') {
    return choosePhrase(ball, [
      `${bowler} strays down leg, and it is wide; ${totalRuns} added, score ${score}.`,
      `Too wide from ${bowler}; an extra for the batting side, now ${score}.`
    ]);
  }
  if (extrasType === 'nb') {
    return choosePhrase(ball, [
      `No-ball from ${bowler}; ${totalRuns} added and the score moves to ${score}.`,
      `${bowler} oversteps, a no-ball; the batting side takes ${totalRuns}, now ${score}.`
    ]);
  }
  if (runsOffBat === 6) {
    return choosePhrase(ball, [
      `${batter} launches ${bowler} into the stands for six; the score is ${score}.`,
      `That is a big one! ${batter} clears the rope off ${bowler}, moving to ${score}.`
    ]);
  }
  if (runsOffBat === 4) {
    return choosePhrase(ball, [
      `${batter} cracks ${bowler} away for four, taking the score to ${score}.`,
      `${batter} finds the boundary off ${bowler}; four more, score ${score}.`,
      `Threaded through the gap by ${batter} off ${bowler}; the boundary takes the score to ${score}.`
    ]);
  }
  if (runsOffBat === 0) {
    return choosePhrase(ball, [
      `${bowler} keeps ${batter} quiet with a dot ball; ${score} after that delivery.`,
      `A sharp dot from ${bowler}, no way through for ${batter}; the score stays ${score}.`
    ]);
  }
  const runPhrases = {
    1: [
      `${batter} nudges ${bowler} into the gap and takes one; ${score}.`,
      `Worked away by ${batter} for a single off ${bowler}; the score is ${score}.`
    ],
    2: [
      `${batter} places ${bowler} into the gap and comes back for two; ${score}.`,
      `Two runs for ${batter} off ${bowler}, well run between the wickets; the score moves to ${score}.`
    ],
    3: [
      `${batter} finds space off ${bowler} and races back for three; ${score}.`,
      `Excellent running from ${batter}, three taken from ${bowler}; the score is ${score}.`
    ]
  };
  const phrases = runPhrases[runsOffBat] || [
    `${batter} takes ${runsOffBat} off ${bowler}; the score moves to ${score}.`
  ];
  return choosePhrase(ball, phrases);
}

function cleanCommentary(text) {
  const firstLine = text.trim().split(/\r?\n/, 1)[0].trim();
  return firstLine.split(/\s+/).slice(0, 22).join(' ');
}

export async function generateAndBroadcastCommentary({
  ball,
  hub,
  publishEvent,
  llmGenerator = generateText
}) {
  const viewerCount = hub?.getConnectedCount?.(ball.matchId) ?? 0;
  let commentary = buildTemplateCommentary(ball);
  let commentarySource = 'fallback';

  if (viewerCount > 0) {
    const [match, batterBalls] = await Promise.all([
      Match.findById(ball.matchId).select({ format: 1 }).lean(),
      Ball.find({
        matchId: ball.matchId,
        cycleNumber: ball.cycleNumber,
        innings: ball.innings,
        batter: ball.batter
      }).select({ runsOffBat: 1, extras: 1 }).lean()
    ]);
    const format = match?.format?.toUpperCase() || 'T20';
    const overNumber = Number(ball.over || 0);
    const phase = format === 'ODI'
      ? overNumber < 10 ? 'Powerplay' : overNumber >= 40 ? 'Death' : 'Middle'
      : overNumber < 6 ? 'Powerplay' : overNumber >= 15 ? 'Death' : 'Middle';
    const batterRuns = batterBalls.reduce((total, item) => total + Number(item.runsOffBat || 0), 0);
    const batterDeliveries = batterBalls.filter((item) => item.extras?.type?.toLowerCase() !== 'wd').length;
    const ballFacts = {
      batter: ball.batter,
      bowler: ball.bowler,
      runsOffBat: ball.runsOffBat,
      extras: ball.extras,
      totalRuns: ball.totalRuns,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      scoreSnapshot: ball.scoreSnapshot,
      matchPhase: phase,
      batterRuns,
      batterBalls: batterDeliveries,
      currentScore: scoreContext(ball)
    };
    const generated = await llmGenerator({
      task: 'commentary',
      systemPrompt: 'Write one natural cricket broadcast line of no more than 22 words using only MATCH BALL FACTS. Use the match phase, batter figures, and current score when natural. Do not invent or calculate facts.',
      userPrompt: JSON.stringify(ballFacts),
      maxTokens: 45,
      timeoutMs: 2500
    });
    if (generated?.trim()) {
      commentary = cleanCommentary(generated);
      commentarySource = 'ai';
    }
  }

  await Ball.updateOne(
    { matchId: ball.matchId, seq: ball.seq },
    { $set: { commentary, commentarySource } }
  );
  updateBall(ball.matchId, ball.seq, { commentary, commentarySource });

  const payload = {
    type: 'commentary',
    matchId: ball.matchId,
    seq: ball.seq,
    commentary,
    commentarySource
  };
  hub?.broadcast?.(ball.matchId, payload);
  if (publishEvent) await publishEvent(ball.matchId, payload);
  return commentary;
}
