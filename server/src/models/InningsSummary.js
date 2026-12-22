import mongoose from 'mongoose';

const inningsSummarySchema = new mongoose.Schema({
  matchId: { type: String, required: true },
  cycleNumber: { type: Number, required: true },
  innings: { type: Number, required: true },
  summaryText: { type: String, default: '' },
  highlights: { type: [String], default: [] },
  stats: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
  createdAt: { type: Date, default: Date.now }
});

inningsSummarySchema.index(
  { matchId: 1, cycleNumber: 1, innings: 1 },
  { unique: true }
);

export default mongoose.models.InningsSummary
  || mongoose.model('InningsSummary', inningsSummarySchema);
