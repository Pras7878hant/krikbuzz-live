import 'dotenv/config';
import { createServer } from 'node:http';
import app from './app.js';
import { connectDB } from './db.js';
import { simulator } from './engine/simulator.js';
import { seedDefaults } from './seed.js';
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

simulator.on('ball', (ball) => {
  const savedBall = typeof ball.toObject === 'function' ? ball.toObject() : ball;
  const payload = { type: 'ball', ...savedBall };
  pushBall(savedBall.matchId, savedBall);
  if (process.env.REDIS_URL) {
    publishEvent(savedBall.matchId, payload)
      .catch((error) => console.error('Failed to publish match event:', error));
  } else {
    hub.broadcast(savedBall.matchId, payload);
  }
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
    if (process.env.REDIS_URL) {
      await publishEvent(ball.matchId, payload);
    } else {
      hub.broadcast(ball.matchId, payload);
    }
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
