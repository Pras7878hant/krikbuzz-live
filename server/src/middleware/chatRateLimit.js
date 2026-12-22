const maxMessages = 5;
const windowMs = 10_000;
const messagesByUser = new Map();

export function chatRateLimit(req, res, next) {
  const userId = String(req.user.id);
  const now = Date.now();
  const cutoff = now - windowMs;
  const recentMessages = (messagesByUser.get(userId) || [])
    .filter((timestamp) => timestamp > cutoff);

  if (recentMessages.length >= maxMessages) {
    const retryAfter = Math.max(1, Math.ceil((recentMessages[0] + windowMs - now) / 1000));
    res.set('Retry-After', String(retryAfter));
    return res.status(429).json({ error: 'Rate limit exceeded' });
  }

  recentMessages.push(now);
  messagesByUser.set(userId, recentMessages);
  return next();
}

export function resetRateLimits() {
  messagesByUser.clear();
}
