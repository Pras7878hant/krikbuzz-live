import 'dotenv/config';
import { createServer } from 'node:http';
import app from './app.js';
import { connectDB } from './db.js';
import { simulator } from './engine/simulator.js';
import { seedDefaults } from './seed.js';
import { generateAndBroadcastCommentary } from './ai/commentary.js';
import { generateInningsSummary } from './ai/inningsSummary.js';
import { sendWicketPush } from './services/pushService.js';
import Ball from './models/Ball.js';
import { scoreOverPredictions } from './services/predictionScorer.js';
import { publishEvent } from './services/redisBus.js';
import { pushBall } from './ws/ringBuffer.js';
import { createWsHub } from './ws/hub.js';

const port = process.env.PORT || 4000;
const server = createServer(app);
const hub = createWsHub(server);
const scoringOver = new Map();
app.locals.wsHub = hub;

const publishToOtherInstances = (matchId, payload) => (
  process.env.REDIS_URL
    ? publishEvent(matchId, payload, { localAlreadyBroadcast: true })
    : Promise.resolve()
);

simulator.on('ball', (ball) => {
  const savedBall = typeof ball.toObject === 'function' ? ball.toObject() : ball;
  const payload = { type: 'ball', ...savedBall };
  pushBall(savedBall.matchId, savedBall);
  hub.broadcast(savedBall.matchId, payload);
  if (savedBall.isWicket === true) {
    void sendWicketPush(savedBall)
      .catch((error) => console.error('Failed to send wicket push notification:', error));
  }
  void publishToOtherInstances(savedBall.matchId, payload)
    .catch((error) => console.error('Failed to publish live match event:', error));
  void generateAndBroadcastCommentary({
    ball: savedBall,
    hub,
    publishEvent: publishToOtherInstances
  }).catch((error) => console.error('Failed to generate ball commentary:', error));
});

function scoreCompletedOver(value) {
  const ball = typeof value?.toObject === 'function' ? value.toObject() : value;
  if (!ball) return;
  const key = `${ball.matchId}:${ball.cycleNumber}:${ball.innings}:${ball.over}`;
  if (scoringOver.has(key)) return;

  const task = (async () => {
    const balls = await Ball.find({
      matchId: ball.matchId,
      cycleNumber: ball.cycleNumber,
      innings: ball.innings,
      over: ball.over
    }).select({ totalRuns: 1 }).lean();
    const totalOverRuns = balls.reduce((total, item) => total + Number(item.totalRuns || 0), 0);
    const leaderboard = await scoreOverPredictions({
      matchId: ball.matchId,
      cycleNumber: ball.cycleNumber,
      innings: ball.innings,
      over: ball.over,
      totalOverRuns
    });
    const payload = { type: 'leaderboard', leaderboard };
    hub.broadcast(ball.matchId, payload);
    await publishToOtherInstances(ball.matchId, payload);
  })();

  scoringOver.set(key, task);
  task
    .catch((error) => console.error('Failed to score over predictions:', error))
    .finally(() => scoringOver.delete(key));
}

simulator.on('overComplete', scoreCompletedOver);
simulator.on('inningsEnd', ({ ball }) => {
  if (ball && !(ball.isLegal && ball.ballInOver === 6)) {
    scoreCompletedOver(ball);
  }
  if (!ball) return;
  const savedBall = typeof ball.toObject === 'function' ? ball.toObject() : ball;
  void generateInningsSummary({
    matchId: savedBall.matchId,
    cycleNumber: savedBall.cycleNumber,
    innings: savedBall.innings,
    hub,
    publishEvent: publishToOtherInstances
  }).catch((error) => console.error('Failed to generate innings summary:', error));
});

async function startServer() {
  if (process.env.MONGODB_URI) {
    await connectDB(process.env.MONGODB_URI);
    await seedDefaults();
    if (process.env.ENABLE_SIMULATOR !== 'false' && process.env.NODE_ENV !== 'test') {
      simulator.on('simulatorError', (error) => {
        console.error('Demo simulator error:', error);
      });
      await simulator.start();
    }
  }

  server.listen(port, () => {
    console.log(`Krikbuzz Live server listening on port ${port}`);
  });
}

startServer().catch((error) => {
  console.error('Server startup failed:', error);
  process.exitCode = 1;
});
