import Redis from 'ioredis';

const channelPrefix = 'krikbuzz:match:';
const handlers = new Set();
const instanceId = `${process.pid}:${Date.now()}:${Math.random()}`;
let publisher;
let subscriber;
let activeUrl;
let subscription;

function dispatch(matchId, payload) {
  for (const handler of handlers) {
    try {
      handler(matchId, payload);
    } catch (error) {
      console.error('Redis match handler error:', error);
    }
  }
}

function ensureRedisClients() {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) return false;
  if (publisher && activeUrl === redisUrl) return true;

  if (publisher) publisher.disconnect();
  if (subscriber) subscriber.disconnect();

  const options = {
    maxRetriesPerRequest: null,
    retryStrategy: (attempt) => Math.min(100 * (2 ** Math.min(attempt - 1, 6)), 5000)
  };

  publisher = new Redis(redisUrl, options);
  subscriber = new Redis(redisUrl, options);
  activeUrl = redisUrl;
  publisher.on('error', (error) => console.error('Redis publisher error:', error));
  subscriber.on('error', (error) => console.error('Redis subscriber error:', error));
  subscriber.on('pmessage', (pattern, channel, message) => {
    try {
      const matchId = channel.slice(channelPrefix.length);
      const event = JSON.parse(message);
      if (
        event?.__krikbuzzBus?.origin === instanceId
        && event.__krikbuzzBus.localAlreadyBroadcast
      ) {
        return;
      }
      dispatch(matchId, event?.__krikbuzzBus ? event.payload : event);
    } catch (error) {
      console.error('Redis match message error:', error);
    }
  });
  subscription = subscriber.psubscribe('krikbuzz:match:*');
  subscription.catch((error) => console.error('Redis subscription error:', error));
  return true;
}

export function onMessage(handler) {
  if (typeof handler !== 'function') throw new TypeError('Message handler must be a function');
  handlers.add(handler);
  ensureRedisClients();
  return () => handlers.delete(handler);
}

export async function publishEvent(matchId, payload, { localAlreadyBroadcast = false } = {}) {
  if (!matchId) throw new TypeError('A match id is required');
  if (!ensureRedisClients()) {
    if (!localAlreadyBroadcast) dispatch(matchId, payload);
    return;
  }

  await subscription;
  await publisher.publish(
    `${channelPrefix}${matchId}`,
    JSON.stringify({
      __krikbuzzBus: { origin: instanceId, localAlreadyBroadcast },
      payload
    })
  );
}

export async function closeRedis() {
  const clients = [publisher, subscriber].filter(Boolean);
  publisher = undefined;
  subscriber = undefined;
  activeUrl = undefined;
  subscription = undefined;
  for (const client of clients) client.disconnect();
}
