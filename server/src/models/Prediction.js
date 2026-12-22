import mongoose from 'mongoose';

const predictionSchema = new mongoose.Schema({
  matchId: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  userName: { type: String, required: true },
  cycleNumber: { type: Number, required: true },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  bucket: { type: String, enum: ['0-5', '6-10', '11+'], required: true },
  status: { type: String, enum: ['pending', 'scored'], default: 'pending' },
  points: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now }
});

predictionSchema.index(
  { matchId: 1, userId: 1, cycleNumber: 1, innings: 1, over: 1 },
  { unique: true }
);

export default mongoose.models.Prediction || mongoose.model('Prediction', predictionSchema);
