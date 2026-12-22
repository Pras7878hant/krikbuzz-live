const capacity = 500;
const buffers = new Map();

function toPlainBall(ball) {
  return typeof ball?.toObject === 'function' ? ball.toObject() : ball;
}

export function pushBall(matchId, ball) {
  const plainBall = toPlainBall(ball);
  if (!matchId || !Number.isSafeInteger(Number(plainBall?.seq))) {
    throw new TypeError('A match id and integer ball sequence are required');
  }

  const entries = buffers.get(matchId) || [];
  const existingIndex = entries.findIndex((entry) => entry.seq === Number(plainBall.seq));
  if (existingIndex !== -1) entries.splice(existingIndex, 1);

  const storedBall = { ...plainBall, seq: Number(plainBall.seq) };
  const insertionIndex = entries.findIndex((entry) => entry.seq > storedBall.seq);
  if (insertionIndex === -1) {
    entries.push(storedBall);
  } else {
    entries.splice(insertionIndex, 0, storedBall);
  }

  if (entries.length > capacity) entries.splice(0, entries.length - capacity);
  buffers.set(matchId, entries);
}

export function getBallsSince(matchId, since) {
  const entries = buffers.get(matchId);
  if (!entries?.length) return { hit: false };

  const oldestSeq = entries[0].seq;
  if (oldestSeq !== 1 && since < oldestSeq - 1) return { hit: false };

  return {
    hit: true,
    balls: entries.filter((ball) => ball.seq > since)
  };
}

export function updateBall(matchId, seq, updates) {
  const entries = buffers.get(matchId);
  const index = entries?.findIndex((ball) => ball.seq === Number(seq)) ?? -1;
  if (index === -1) return false;
  entries[index] = { ...entries[index], ...updates };
  return true;
}

export function clearBuffer(matchId) {
  buffers.delete(matchId);
}
