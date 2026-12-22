import 'dotenv/config';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import app from './app.js';
import { connectDB } from './db.js';
import { seedDefaults } from './seed.js';

const port = process.env.PORT || 4000;
const server = createServer(app);
const webSocketServer = new WebSocketServer({ server, path: '/ws' });

webSocketServer.on('connection', (socket) => {
  socket.on('message', (message) => {
    if (message.toString() === 'ping') {
      socket.send('pong');
    }
  });
});

async function startServer() {
  if (process.env.MONGODB_URI) {
    await connectDB(process.env.MONGODB_URI);
    await seedDefaults();
  }

  server.listen(port, () => {
    console.log(`Krikbuzz Live server listening on port ${port}`);
  });
}

startServer().catch((error) => {
  console.error('Server startup failed:', error);
  process.exitCode = 1;
});
