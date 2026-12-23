import mongoose from 'mongoose';

const simulatorLeaseSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  owner: { type: String, default: null },
  leaseUntil: { type: Date, default: new Date(0) },
  paused: { type: Boolean, default: false }
}, { versionKey: false });

export default mongoose.models.SimulatorLease
  || mongoose.model('SimulatorLease', simulatorLeaseSchema);
