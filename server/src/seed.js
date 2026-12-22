import bcrypt from 'bcryptjs';
import Match from './models/Match.js';
import User from './models/User.js';

export async function seedDefaults() {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;

  if (adminEmail && adminPassword) {
    const passwordHash = await bcrypt.hash(adminPassword, 10);
    await User.findOneAndUpdate(
      { email: adminEmail },
      {
        $set: { name: 'Admin', passwordHash, role: 'admin' },
        $setOnInsert: { email: adminEmail }
      },
      { upsert: true, setDefaultsOnInsert: true }
    );
  }

  await Match.updateOne(
    { _id: 'demo' },
    {
      $setOnInsert: {
        _id: 'demo',
        title: 'India Legends vs Australia XI',
        teams: { a: 'India Legends', b: 'Australia XI' },
        format: 'T20',
        status: 'live',
        currentInnings: 1,
        cycleNumber: 1,
        lastSeq: 0,
        scorecard: {}
      }
    },
    { upsert: true }
  );
}
