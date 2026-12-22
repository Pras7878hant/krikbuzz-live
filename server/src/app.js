import cors from 'cors';
import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import authRoutes from './routes/auth.js';
import askRoutes from './routes/ask.js';
import chatRoutes from './routes/chat.js';
import matchRoutes from './routes/matches.js';
import predictionRoutes from './routes/predictions.js';
import pushRoutes from './routes/push.js';

const app = express();
const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(currentDirectory, '../../client/dist');

app.use(cors());
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.use('/api/auth', authRoutes);
app.use('/api/matches', matchRoutes);
app.use('/api/matches', askRoutes);
app.use('/api/matches', predictionRoutes);
app.use('/api/matches', chatRoutes);
app.use('/api/push', pushRoutes);

if (process.env.NODE_ENV === 'production' || existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get(/^(?!\/(?:api|ws)(?:\/|$)).*/, (_req, res, next) => {
    res.sendFile(path.join(clientDist, 'index.html'), (error) => {
      if (error) next(error);
    });
  });
}

export default app;
