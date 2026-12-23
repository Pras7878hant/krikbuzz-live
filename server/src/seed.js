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

  const defaultMatches = [
    {
      _id: 'demo',
      title: 'India Legends vs Australia XI',
      teams: { a: 'India Legends', b: 'Australia XI' },
      format: 'T20',
      status: 'live',
      currentInnings: 1,
      cycleNumber: 1,
      lastSeq: 0,
      scorecard: {}
    },
    {
      _id: 'eng-sa-t20',
      title: 'England vs South Africa',
      teams: { a: 'England', b: 'South Africa' },
      format: 'T20',
      status: 'upcoming',
      currentInnings: 1,
      cycleNumber: 1,
      lastSeq: 0,
      scorecard: {}
    },
    {
      _id: 'nz-pak-odi',
      title: 'New Zealand vs Pakistan',
      teams: { a: 'New Zealand', b: 'Pakistan' },
      format: 'ODI',
      status: 'completed',
      currentInnings: 2,
      cycleNumber: 1,
      lastSeq: 0,
      scorecard: {
        innings: 2,
        result: 'New Zealand won by 11 runs',
        opposition: { team: 'Pakistan', runs: 278, wickets: 9, overs: '50.0' },
        runs: 289,
        wickets: 7,
        legalBalls: 300,
        overs: '50.0',
        runRate: 5.78,
        batting: [
          { batter: 'Devon Conway', runs: 102, balls: 116, fours: 10, sixes: 1, strikeRate: 87.93, out: true },
          { batter: 'Kane Williamson', runs: 74, balls: 82, fours: 6, sixes: 0, strikeRate: 90.24, out: true },
          { batter: 'Daryl Mitchell', runs: 48, balls: 39, fours: 4, sixes: 2, strikeRate: 123.08, out: true },
          { batter: 'Tom Latham', runs: 21, balls: 18, fours: 2, sixes: 0, strikeRate: 116.67, out: true },
          { batter: 'Glenn Phillips', runs: 16, balls: 12, fours: 1, sixes: 1, strikeRate: 133.33, out: true },
          { batter: 'Mark Chapman', runs: 12, balls: 11, fours: 1, sixes: 0, strikeRate: 109.09, out: true },
          { batter: 'Mitchell Santner', runs: 7, balls: 6, fours: 0, sixes: 0, strikeRate: 116.67, out: true },
          { batter: 'Jimmy Neesham', runs: 2, balls: 3, fours: 0, sixes: 0, strikeRate: 66.67, out: false },
          { batter: 'Michael Bracewell', runs: 1, balls: 2, fours: 0, sixes: 0, strikeRate: 50, out: false },
          { batter: 'Tim Southee', runs: 0, balls: 1, fours: 0, sixes: 0, strikeRate: 0, out: false }
        ],
        bowling: [
          { bowler: 'Shaheen Afridi', legalBalls: 60, overs: '10.0', runs: 57, wickets: 3, economy: 5.7 },
          { bowler: 'Haris Rauf', legalBalls: 60, overs: '10.0', runs: 63, wickets: 2, economy: 6.3 },
          { bowler: 'Naseem Shah', legalBalls: 60, overs: '10.0', runs: 54, wickets: 1, economy: 5.4 },
          { bowler: 'Shadab Khan', legalBalls: 60, overs: '10.0', runs: 59, wickets: 1, economy: 5.9 },
          { bowler: 'Iftikhar Ahmed', legalBalls: 60, overs: '10.0', runs: 56, wickets: 0, economy: 5.6 }
        ]
      }
    }
  ];

  await Promise.all(defaultMatches.map((match) => {
    const setOnInsert = { ...match };
    const update = { $setOnInsert: setOnInsert };
    if (match._id === 'demo') {
      delete update.$setOnInsert.status;
      update.$set = { status: 'live' };
    }
    return Match.updateOne({ _id: match._id }, update, { upsert: true });
  }));
}
