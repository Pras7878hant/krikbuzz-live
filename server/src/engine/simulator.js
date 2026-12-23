import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import Ball from '../models/Ball.js';
import Match from '../models/Match.js';
import SimulatorLease from '../models/SimulatorLease.js';
import { computeScorecard } from './scorecard.js';

const teams = {
  india: {
    name: 'India Legends',
    players: [
      'Sachin Tendulkar',
      'Virender Sehwag',
      'Yuvraj Singh',
      'MS Dhoni',
      'Suresh Raina',
      'Irfan Pathan',
      'Harbhajan Singh',
      'Zaheer Khan',
      'Ajit Agarkar',
      'Ashish Nehra',
      'Anil Kumble'
    ]
  },
  australia: {
    name: 'Australia XI',
    players: [
      'Adam Gilchrist',
      'Matthew Hayden',
      'Ricky Ponting',
      'Michael Clarke',
      'Andrew Symonds',
      'Michael Hussey',
      'Brett Lee',
      'Mitchell Johnson',
      'Shane Warne',
      'Glenn McGrath',
      'Jason Gillespie'
    ]
  }
};

const outcomes = [
  { runsOffBat: 0, weight: 28 },
  { runsOffBat: 1, weight: 30 },
  { runsOffBat: 2, weight: 14 },
  { runsOffBat: 3, weight: 2 },
  { runsOffBat: 4, weight: 13 },
  { runsOffBat: 6, weight: 7 },
  { runsOffBat: 0, extraType: 'wd', extrasRuns: 1, weight: 4 },
  { runsOffBat: 0, extraType: 'nb', extrasRuns: 1, weight: 1 },
  { runsOffBat: 0, wicket: true, weight: 1 }
];

const supportedActions = new Set(['ball', 'wicket', 'six', 'pause', 'resume', 'reset']);
const simulatorLeaseId = 'demo';
const simulatorLeaseDurationMs = 10_000;

function simulatorError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

function isLegal(ball) {
  const type = ball.extras?.type?.toLowerCase();
  return ball.isLegal !== false && type !== 'wd' && type !== 'nb';
}

export class MatchSimulator extends EventEmitter {
  constructor({
    intervalMs = 2800,
    oversPerInnings = Number(process.env.DEMO_OVERS_PER_INNINGS || 10),
    random = Math.random
  } = {}) {
    super();
    this.intervalMs = intervalMs;
    this.oversPerInnings = Number.isFinite(oversPerInnings) && oversPerInnings > 0
      ? Math.floor(oversPerInnings)
      : 10;
    this.random = random;
    this.lastSeq = 0;
    this.cycleNumber = 1;
    this.currentInnings = 1;
    this.initialized = false;
    this.running = false;
    this.timer = null;
    this.pendingAction = Promise.resolve();
    this.instanceId = randomUUID();
    this.scheduledActionRunning = false;
  }

  async loadState() {
    const match = await Match.findById('demo').lean();
    if (!match) throw simulatorError('Demo match not found', 404);

    const latestBall = await Ball.findOne({ matchId: 'demo' })
      .sort({ seq: -1 })
      .select({ seq: 1 })
      .lean();

    this.lastSeq = Math.max(match.lastSeq || 0, latestBall?.seq || 0);
    this.cycleNumber = match.cycleNumber || 1;
    this.currentInnings = match.currentInnings || 1;
    this.initialized = true;
  }

  async ensureInitialized() {
    if (!this.initialized) await this.loadState();
  }

  async start() {
    if (this.timer) return;
    await this.ensureInitialized();
    if (this.timer) return;

    this.running = true;
    this.timer = setInterval(() => {
      void this.runScheduledBall()
        .catch((error) => this.emit('simulatorError', error));
    }, this.intervalMs);
    this.timer.unref?.();
  }

  async claimSimulatorLease() {
    const now = new Date();
    try {
      const lease = await SimulatorLease.findOneAndUpdate(
        {
          _id: simulatorLeaseId,
          paused: { $ne: true },
          $or: [
            { leaseUntil: { $lte: now } },
            { owner: this.instanceId },
            { leaseUntil: { $exists: false } }
          ]
        },
        {
          $set: {
            owner: this.instanceId,
            leaseUntil: new Date(now.getTime() + simulatorLeaseDurationMs)
          },
          $setOnInsert: { _id: simulatorLeaseId }
        },
        { upsert: true, returnDocument: 'after' }
      ).lean();
      return lease?.owner === this.instanceId;
    } catch (error) {
      if (error?.code === 11000) return false;
      throw error;
    }
  }

  async runScheduledBall() {
    if (this.scheduledActionRunning) return;
    this.scheduledActionRunning = true;
    try {
      if (await this.claimSimulatorLease()) {
        await this.triggerAction('demo', 'ball');
      }
    } finally {
      this.scheduledActionRunning = false;
    }
  }

  async setSimulatorPaused(paused) {
    await SimulatorLease.updateOne(
      { _id: simulatorLeaseId },
      {
        $set: {
          paused,
          ...(paused ? { leaseUntil: new Date(0) } : {})
        },
        $setOnInsert: { _id: simulatorLeaseId }
      },
      { upsert: true }
    );
  }

  async releaseSimulatorLease() {
    await SimulatorLease.updateOne(
      { _id: simulatorLeaseId, owner: this.instanceId },
      { $set: { leaseUntil: new Date(0), owner: null } }
    );
  }

  pause() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.running = false;
  }

  async stop() {
    this.pause();
    await this.pendingAction;
    await this.releaseSimulatorLease();
  }

  async triggerAction(matchId, action = 'ball') {
    if (matchId !== 'demo') throw simulatorError('Match not found', 404);
    if (!supportedActions.has(action)) throw simulatorError('Unsupported simulator action', 400);
    await this.ensureInitialized();

    if (action === 'pause') {
      this.pause();
      await this.setSimulatorPaused(true);
      return { status: 'paused' };
    }
    if (action === 'resume') {
      await this.setSimulatorPaused(false);
      await this.start();
      return { status: 'running' };
    }
    if (action === 'reset') {
      return this.runExclusive(() => this.resetMatch());
    }

    return this.runExclusive(() => this.generateBall(action));
  }

  runExclusive(operation) {
    const result = this.pendingAction.then(operation);
    this.pendingAction = result.catch(() => {});
    return result;
  }

  async resetMatch() {
    const match = await Match.findById('demo').lean();
    if (!match) throw simulatorError('Demo match not found', 404);
    const latestBall = await Ball.findOne({ matchId: 'demo' })
      .sort({ seq: -1 })
      .select({ seq: 1 })
      .lean();
    this.lastSeq = Math.max(this.lastSeq, match.lastSeq || 0, latestBall?.seq || 0);
    const nextCycle = Math.max(this.cycleNumber, match.cycleNumber || 1) + 1;
    await Match.updateOne(
      { _id: 'demo' },
      {
        $set: {
          cycleNumber: nextCycle,
          currentInnings: 1,
          scorecard: {},
          status: 'live',
          lastSeq: this.lastSeq,
          updatedAt: new Date()
        }
      }
    );
    this.cycleNumber = nextCycle;
    this.currentInnings = 1;
    this.emit('reset', { matchId: 'demo', cycleNumber: nextCycle, lastSeq: this.lastSeq });
    return { status: 'reset', cycleNumber: nextCycle, lastSeq: this.lastSeq };
  }

  pickOutcome(action) {
    if (action === 'six') return { runsOffBat: 6 };
    if (action === 'wicket') return { runsOffBat: 0, wicket: true };

    const totalWeight = outcomes.reduce((total, outcome) => total + outcome.weight, 0);
    let target = Math.min(Math.max(this.random(), 0), 0.999999999) * totalWeight;
    for (const outcome of outcomes) {
      target -= outcome.weight;
      if (target < 0) return outcome;
    }
    return outcomes[0];
  }

  pickWicketType() {
    const wicketTypes = ['bowled', 'caught', 'lbw'];
    const index = Math.floor(Math.min(Math.max(this.random(), 0), 0.999999999) * wicketTypes.length);
    return wicketTypes[index];
  }

  getBattingState(balls, innings) {
    const battingPlayers = innings === 1 ? teams.india.players : teams.australia.players;
    let batter = battingPlayers[0];
    let nonStriker = battingPlayers[1];
    let legalBalls = 0;
    const dismissed = new Set();

    for (const ball of balls) {
      batter = ball.batter || batter;
      nonStriker = ball.nonStriker || nonStriker;
      const totalRuns = Number(ball.totalRuns ?? (
        Number(ball.runsOffBat || 0) + Number(ball.extras?.runs || 0)
      ));

      if (ball.isWicket) {
        dismissed.add(batter);
        batter = battingPlayers.find((player) => (
          player !== nonStriker && !dismissed.has(player)
        )) || batter;
      }

      if (totalRuns % 2 === 1) {
        [batter, nonStriker] = [nonStriker, batter];
      }

      if (isLegal(ball)) {
        legalBalls += 1;
        if (legalBalls % 6 === 0) {
          [batter, nonStriker] = [nonStriker, batter];
        }
      }
    }

    return { batter, nonStriker };
  }

  createCommentary(outcome, batter, bowler, wicketType) {
    if (outcome.wicket) return `${batter} is ${wicketType} by ${bowler}.`;
    if (outcome.extraType === 'wd') return `Wide from ${bowler}.`;
    if (outcome.extraType === 'nb') return `No-ball from ${bowler}.`;
    if (outcome.runsOffBat === 0) return `${batter} defends.`;
    if (outcome.runsOffBat === 4) return `${batter} drives it for four.`;
    if (outcome.runsOffBat === 6) return `${batter} sends it over the boundary for six.`;
    return `${batter} takes ${outcome.runsOffBat}.`;
  }

  async generateBall(action) {
    const match = await Match.findById('demo').lean();
    if (!match) throw simulatorError('Demo match not found', 404);

    const latestBall = await Ball.findOne({ matchId: 'demo' })
      .sort({ seq: -1 })
      .select({ seq: 1 })
      .lean();
    this.lastSeq = Math.max(this.lastSeq, match.lastSeq || 0, latestBall?.seq || 0);
    this.cycleNumber = match.cycleNumber || this.cycleNumber;
    this.currentInnings = match.currentInnings || this.currentInnings;

    const cycleNumber = this.cycleNumber;
    const innings = this.currentInnings;
    const previousBalls = await Ball.find({ matchId: 'demo', cycleNumber, innings })
      .sort({ seq: 1 })
      .lean();
    const scorecard = computeScorecard(previousBalls, innings);
    const battingState = this.getBattingState(previousBalls, innings);
    const over = Math.floor(scorecard.legalBalls / 6);
    const bowlingTeam = innings === 1 ? teams.australia : teams.india;
    const bowler = bowlingTeam.players[over % bowlingTeam.players.length];
    const outcome = this.pickOutcome(action);
    const wicketType = outcome.wicket ? this.pickWicketType() : null;
    const extras = outcome.extraType
      ? { type: outcome.extraType, runs: outcome.extrasRuns }
      : { type: null, runs: 0 };
    const totalRuns = outcome.runsOffBat + extras.runs;
    const legal = !outcome.extraType;
    const nextScorecard = computeScorecard([
      ...previousBalls,
      {
        innings,
        over,
        isLegal: legal,
        runsOffBat: outcome.runsOffBat,
        extras,
        totalRuns,
        isWicket: Boolean(outcome.wicket),
        batter: battingState.batter,
        bowler
      }
    ], innings);
    const seq = this.lastSeq + 1;
    const ball = await Ball.create({
      matchId: 'demo',
      seq,
      cycleNumber,
      innings,
      over,
      ballInOver: (scorecard.legalBalls % 6) + 1,
      isLegal: legal,
      runsOffBat: outcome.runsOffBat,
      extras,
      totalRuns,
      isWicket: Boolean(outcome.wicket),
      wicketType,
      batter: battingState.batter,
      nonStriker: battingState.nonStriker,
      bowler,
      commentary: this.createCommentary(outcome, battingState.batter, bowler, wicketType),
      scorecardSnapshot: nextScorecard,
      scoreSnapshot: {
        runs: nextScorecard.runs,
        wickets: nextScorecard.wickets,
        overs: nextScorecard.overs,
        legalBalls: nextScorecard.legalBalls,
        runRate: nextScorecard.runRate
      }
    });

    const overComplete = legal && nextScorecard.legalBalls > 0 && nextScorecard.legalBalls % 6 === 0;
    const inningsComplete = nextScorecard.legalBalls >= this.oversPerInnings * 6
      || nextScorecard.wickets >= 10;
    let nextInnings = innings;
    let nextCycle = cycleNumber;
    let matchScorecard = nextScorecard;

    if (inningsComplete) {
      if (innings === 1) {
        nextInnings = 2;
        matchScorecard = computeScorecard([], nextInnings);
      } else {
        nextInnings = 1;
        nextCycle += 1;
        matchScorecard = computeScorecard([], nextInnings);
      }
    }

    await Match.updateOne(
      { _id: 'demo' },
      {
        $set: {
          lastSeq: seq,
          currentInnings: nextInnings,
          cycleNumber: nextCycle,
          scorecard: matchScorecard,
          status: 'live',
          updatedAt: new Date()
        }
      }
    );

    this.lastSeq = seq;
    this.currentInnings = nextInnings;
    this.cycleNumber = nextCycle;
    this.emit('ball', ball);
    if (overComplete) this.emit('overComplete', ball);
    if (inningsComplete) {
      this.emit('inningsEnd', {
        matchId: 'demo',
        cycleNumber,
        innings,
        scorecard: nextScorecard,
        ball
      });
    }
    if (seq % 200 === 0) {
      await Ball.deleteMany({ matchId: 'demo', seq: { $lt: seq - 2000 } });
    }

    return ball;
  }
}

export const simulator = new MatchSimulator();
