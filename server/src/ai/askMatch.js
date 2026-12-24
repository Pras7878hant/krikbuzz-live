import Ball from '../models/Ball.js';
import Match from '../models/Match.js';
import { computeScorecard } from '../engine/scorecard.js';
import { generateText } from './router.js';

export const MATCH_REFUSAL =
  "I can only answer questions using the live match data recorded so far, and that information isn't in the match feed.";

const outOfScopePattern = /\b(?:weather|pitch|careers?|ages?|stadium|tomorrow|schedule)\b/i;
const numberPattern = /\b\d+(?:\.\d+)?\b/g;

function ballFacts(ball) {
  return {
    seq: ball.seq,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    batter: ball.batter,
    bowler: ball.bowler,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType
  };
}

export async function buildMatchFacts(matchId) {
  const match = await Match.findById(matchId).lean();
  if (!match) return null;

  const balls = await Ball.find({
    matchId,
    cycleNumber: match.cycleNumber
  }).sort({ seq: 1 }).lean();
  const hasStoredScorecard = match.status === 'completed'
    && balls.length === 0
    && match.scorecard
    && Object.keys(match.scorecard).length > 0;
  const scorecard = hasStoredScorecard
    ? match.scorecard
    : computeScorecard(balls, match.currentInnings);
  const currentInningsBalls = balls.filter(
    (ball) => Number(ball.innings) === Number(match.currentInnings)
  );
  const overMap = new Map();

  for (const ball of currentInningsBalls) {
    const over = Number(ball.over);
    const totalRuns = Number(ball.totalRuns || 0);
    const entry = overMap.get(over) || {
      innings: Number(match.currentInnings),
      over,
      runs: 0,
      deliveries: 0
    };
    entry.runs += totalRuns;
    entry.deliveries += 1;
    overMap.set(over, entry);
  }

  const batting = [...scorecard.batting].sort((a, b) => b.runs - a.runs);
  const bowling = [...scorecard.bowling].sort(
    (a, b) => b.wickets - a.wickets || a.economy - b.economy
  );
  const topWicketTaker = bowling.find((bowler) => bowler.wickets > 0) || null;

  return {
    title: match.title,
    teams: match.teams,
    currentInnings: Number(match.currentInnings),
    score: scorecard.runs,
    wickets: scorecard.wickets,
    overs: scorecard.overs,
    runRate: scorecard.runRate,
    batting,
    bowling,
    topScorer: batting[0] || null,
    topWicketTaker,
    overTotals: currentInningsBalls.length
      ? [...overMap.values()].sort((a, b) => a.over - b.over)
      : scorecard.overTotals || [],
    last12Balls: balls.slice(-12).map(ballFacts),
    ballCount: balls.length,
    hasStoredScorecard: Boolean(hasStoredScorecard)
  };
}

export function verifyNumbersGrounded(answerText, matchFacts) {
  if (typeof answerText !== 'string' || !matchFacts) return false;
  const groundedNumbers = new Set([1, 2]);

  function collectNumbers(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      groundedNumbers.add(value);
      return;
    }
    if (typeof value === 'string') {
      for (const match of value.match(numberPattern) || []) {
        groundedNumbers.add(Number(match));
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) collectNumbers(item);
      return;
    }
    if (value && typeof value === 'object') {
      for (const item of Object.values(value)) collectNumbers(item);
    }
  }

  collectNumbers(matchFacts);
  return (answerText.match(numberPattern) || [])
    .every((number) => groundedNumbers.has(Number(number)));
}

function deterministicAnswer(question, facts) {
  const normalized = question.toLowerCase();
  if (
    /\b(?:top|leading|highest|most)\b.{0,30}\b(?:scorer|runs|batting)\b/.test(normalized)
    || /\bwho\s+(?:has\s+)?scored\s+(?:the\s+)?most\b/.test(normalized)
  ) {
    return facts.topScorer
      ? `Top scorer is ${facts.topScorer.batter} with ${facts.topScorer.runs} runs.`
      : 'No batter has faced a ball yet.';
  }
  if (
    /\b(?:top|leading|most)\b.{0,30}\b(?:wicket[- ]?taker|wickets)\b/.test(normalized)
    || /\bwho\s+(?:has\s+)?taken\s+(?:the\s+)?most\s+wickets\b/.test(normalized)
  ) {
    return facts.topWicketTaker
      ? `Top wicket-taker is ${facts.topWicketTaker.bowler} with ${facts.topWicketTaker.wickets} wickets.`
      : 'No wickets have fallen yet.';
  }
  if (/\brun\s+rate\b/.test(normalized)) {
    return `The current run rate is ${facts.runRate}.`;
  }
  if (/\b(?:last|latest|most recent)\s+(?:over|ball)\b/.test(normalized)) {
    const latestBall = facts.last12Balls[facts.last12Balls.length - 1];
    if (/\bover\b/.test(normalized)) {
      const latestOver = facts.overTotals[facts.overTotals.length - 1];
      return latestOver
        ? `The latest over has ${latestOver.runs} runs from ${latestOver.deliveries} deliveries.`
        : 'No over has been recorded yet.';
    }
    if (latestBall) {
      const outcome = latestBall.isWicket
        ? 'a wicket'
        : `${latestBall.totalRuns} ${latestBall.totalRuns === 1 ? 'run' : 'runs'}`;
      return `The latest ball produced ${outcome}.`;
    }
  }
  if (/\b(?:score|runs|wickets|total)\b/.test(normalized)) {
    return `The current score is ${facts.score}/${facts.wickets} after ${facts.overs} overs.`;
  }
  return MATCH_REFUSAL;
}

export async function askMatch(matchId, question, { llmGenerator = generateText } = {}) {
  if (outOfScopePattern.test(question)) return MATCH_REFUSAL;

  const matchFacts = await buildMatchFacts(matchId);
  if (!matchFacts) return MATCH_REFUSAL;
  if (matchFacts.ballCount === 0 && !matchFacts.hasStoredScorecard) {
    return 'The match has not started yet.';
  }

  let draft = null;
  try {
    draft = await llmGenerator({
      task: 'ask',
      systemPrompt: `Answer exclusively from MATCH_FACTS. Do zero arithmetic and add no facts. Refuse questions not in MATCH_FACTS, including weather, pitch report, career stats, player ages, future schedule, or opinions, using exactly: "${MATCH_REFUSAL}"`,
      userPrompt: JSON.stringify({ MATCH_FACTS: matchFacts, QUESTION: question }),
      maxTokens: 180,
      timeoutMs: 4000
    });
  } catch {
    draft = null;
  }

  if (typeof draft === 'string' && draft.trim() && verifyNumbersGrounded(draft, matchFacts)) {
    return draft.trim();
  }
  return deterministicAnswer(question, matchFacts);
}
