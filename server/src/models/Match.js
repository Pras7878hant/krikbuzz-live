import mongoose from 'mongoose';

const matchSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  title: { type: String, default: '' },
  teams: {
    a: { type: String, default: '' },
    b: { type: String, default: '' }
  },
  format: { type: String, default: 'T20' },
  status: { type: String, default: 'live' },
  currentInnings: { type: Number, default: 1 },
  cycleNumber: { type: Number, default: 1 },
  lastSeq: { type: Number, default: 0 },
  scorecard: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
  updatedAt: { type: Date, default: Date.now }
});

export default mongoose.models.Match || mongoose.model('Match', matchSchema);
