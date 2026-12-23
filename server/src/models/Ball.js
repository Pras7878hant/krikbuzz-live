import mongoose from 'mongoose';

const extrasSchema = new mongoose.Schema({
  type: { type: String, default: null },
  runs: { type: Number, default: 0 }
}, { _id: false });

const scoreSnapshotSchema = new mongoose.Schema({
  runs: { type: Number, default: 0 },
  wickets: { type: Number, default: 0 },
  overs: { type: Number, default: 0 },
  legalBalls: { type: Number, default: 0 },
  runRate: { type: Number, default: 0 }
}, { _id: false });

const ballSchema = new mongoose.Schema({
  matchId: { type: String, required: true },
  seq: { type: Number, required: true },
  cycleNumber: { type: Number, required: true },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  ballInOver: { type: Number, required: true },
  isLegal: { type: Boolean, default: true },
  runsOffBat: { type: Number, default: 0 },
  extras: { type: extrasSchema, default: () => ({}) },
  totalRuns: { type: Number, default: 0 },
  isWicket: { type: Boolean, default: false },
  wicketType: { type: String, default: null },
  batter: { type: String, default: '' },
  nonStriker: { type: String, default: '' },
  bowler: { type: String, default: '' },
  commentary: { type: String, default: '' },
  commentarySource: { type: String, enum: ['ai', 'fallback'], default: 'fallback' },
  scorecardSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
  scoreSnapshot: { type: scoreSnapshotSchema, default: () => ({}) },
  ts: { type: Date, default: Date.now }
});

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, innings: 1, over: 1 });

export default mongoose.models.Ball || mongoose.model('Ball', ballSchema);
