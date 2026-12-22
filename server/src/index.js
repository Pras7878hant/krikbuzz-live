import 'dotenv/config';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import app from './app.js';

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

server.listen(port, () => {
  console.log(`Krikbuzz Live server listening on port ${port}`);
});
