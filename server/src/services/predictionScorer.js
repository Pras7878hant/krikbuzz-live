import Prediction from '../models/Prediction.js';

const bucketIndices = new Map([
  ['0-5', 0],
  ['6-10', 1],
  ['11+', 2]
]);

export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scoreBucket(predictedBucket, actualRuns) {
  const predictedIndex = bucketIndices.get(predictedBucket);
  const actualIndex = bucketIndices.get(bucketForRuns(actualRuns));
  if (predictedIndex === undefined) return 0;

  const difference = Math.abs(predictedIndex - actualIndex);
  if (difference === 0) return 10;
  if (difference === 1) return 3;
  return 0;
}

export async function getLeaderboard(matchId) {
  return Prediction.aggregate([
    { $match: { matchId, status: 'scored' } },
    {
      $group: {
        _id: '$userId',
        userName: { $last: '$userName' },
        points: { $sum: '$points' },
        exactHits: {
          $sum: { $cond: [{ $eq: ['$points', 10] }, 1, 0] }
        },
        totalPredictions: { $sum: 1 }
      }
    },
    { $sort: { points: -1, exactHits: -1, _id: 1 } },
    {
      $project: {
        _id: 0,
        userId: '$_id',
        userName: 1,
        points: 1,
        exactHits: 1,
        totalPredictions: 1
      }
    }
  ]);
}

export async function scoreOverPredictions({
  matchId,
  cycleNumber,
  innings,
  over,
  totalOverRuns
}) {
  const predictions = await Prediction.find({
    matchId,
    cycleNumber,
    innings,
    over,
    status: 'pending'
  }).lean();

  if (predictions.length) {
    await Prediction.bulkWrite(predictions.map((prediction) => ({
      updateOne: {
        filter: { _id: prediction._id, status: 'pending' },
        update: {
          $set: {
            status: 'scored',
            points: scoreBucket(prediction.bucket, totalOverRuns)
          }
        }
      }
    })));
  }

  return getLeaderboard(matchId);
}
