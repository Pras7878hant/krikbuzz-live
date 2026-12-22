function roundToTwo(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isLegalDelivery(ball) {
  const extraType = ball.extras?.type?.toLowerCase();
  return ball.isLegal !== false && extraType !== 'wd' && extraType !== 'nb';
}

export function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function computeRunRate(runs, legalBalls) {
  if (legalBalls === 0) return 0;
  return roundToTwo((runs * 6) / legalBalls);
}

export function computeScorecard(balls, currentInnings) {
  const inningsBalls = [...balls]
    .filter((ball) => Number(ball.innings) === Number(currentInnings))
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const batting = new Map();
  const bowling = new Map();
  const overRuns = new Map();
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const ball of inningsBalls) {
    const extras = ball.extras || {};
    const extrasRuns = Number(extras.runs || 0);
    const runsOffBat = Number(ball.runsOffBat || 0);
    const totalRuns = Number(ball.totalRuns ?? (runsOffBat + extrasRuns));
    const legal = isLegalDelivery(ball);
    const over = Number.isInteger(ball.over) ? ball.over : Math.floor(legalBalls / 6);
    const batterName = ball.batter || '';
    const bowlerName = ball.bowler || '';

    runs += totalRuns;
    if (ball.isWicket) wickets += 1;
    overRuns.set(over, (overRuns.get(over) || 0) + totalRuns);

    if (!batting.has(batterName)) {
      batting.set(batterName, {
        batter: batterName,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false
      });
    }

    const batter = batting.get(batterName);
    batter.runs += runsOffBat;
    if (legal) batter.balls += 1;
    if (runsOffBat === 4) batter.fours += 1;
    if (runsOffBat === 6) batter.sixes += 1;
    if (ball.isWicket) batter.out = true;

    if (!bowling.has(bowlerName)) {
      bowling.set(bowlerName, {
        bowler: bowlerName,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        economy: 0
      });
    }

    const bowler = bowling.get(bowlerName);
    if (legal) bowler.legalBalls += 1;
    bowler.runs += runsOffBat + (
      extras.type === 'wd' || extras.type === 'nb' ? extrasRuns : 0
    );
    if (ball.isWicket) bowler.wickets += 1;
    if (legal) legalBalls += 1;
  }

  const battingTable = [...batting.values()].map((batter) => ({
    ...batter,
    strikeRate: batter.balls ? roundToTwo((batter.runs * 100) / batter.balls) : 0
  }));
  const bowlingTable = [...bowling.values()].map((bowler) => ({
    ...bowler,
    overs: formatOvers(bowler.legalBalls),
    economy: computeRunRate(bowler.runs, bowler.legalBalls)
  }));
  const lastBall = inningsBalls[inningsBalls.length - 1];
  const lastBallWasOverEnd = lastBall
    && isLegalDelivery(lastBall)
    && legalBalls > 0
    && legalBalls % 6 === 0;
  const currentOver = lastBallWasOverEnd
    ? (Number.isInteger(lastBall.over) ? lastBall.over : Math.floor((legalBalls - 1) / 6)) + 1
    : lastBall
      ? (Number.isInteger(lastBall.over) ? lastBall.over : Math.floor(legalBalls / 6))
      : 0;

  return {
    innings: Number(currentInnings),
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(runs, legalBalls),
    batting: battingTable,
    bowling: bowlingTable,
    currentOverRuns: overRuns.get(currentOver) || 0
  };
}
