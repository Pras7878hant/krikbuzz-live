import 'dotenv/config';
import { createServer } from 'node:http';
import app from './app.js';
import { connectDB } from './db.js';
import { simulator } from './engine/simulator.js';
import { seedDefaults } from './seed.js';
import { publishEvent } from './services/redisBus.js';
import { pushBall } from './ws/ringBuffer.js';
import { createWsHub } from './ws/hub.js';

const port = process.env.PORT || 4000;
const server = createServer(app);
const hub = createWsHub(server);

simulator.on('ball', (ball) => {
  const savedBall = typeof ball.toObject === 'function' ? ball.toObject() : ball;
  const payload = { type: 'ball', ...savedBall };
  pushBall(savedBall.matchId, savedBall);
  hub.broadcast(savedBall.matchId, payload);
  publishEvent(savedBall.matchId, payload)
    .catch((error) => console.error('Failed to publish match event:', error));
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
