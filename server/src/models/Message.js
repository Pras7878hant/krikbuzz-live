import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema({
  matchId: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  userName: { type: String, required: true },
  text: { type: String, required: true },
  createdAt: { type: Date, default: Date.now }
});

messageSchema.index({ matchId: 1, createdAt: -1 });

export default mongoose.models.Message || mongoose.model('Message', messageSchema);
