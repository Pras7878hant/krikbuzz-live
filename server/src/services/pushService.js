import { sendNotification, setVapidDetails } from 'web-push';
import PushSubscription from '../models/PushSubscription.js';

let configuredVapid;

export function configureVapid() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return false;

  const signature = `${publicKey}:${privateKey}:${subject}`;
  if (configuredVapid !== signature) {
    setVapidDetails(subject, publicKey, privateKey);
    configuredVapid = signature;
  }
  return true;
}

export async function sendWicketPush(ball) {
  if (!configureVapid()) return;

  const subscriptions = await PushSubscription.find({ matchId: ball.matchId }).lean();
  if (!subscriptions.length) return;

  const payload = JSON.stringify({
    title: 'WICKET!',
    body: `${ball.batter} out (${ball.wicketType}) - ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}`,
    url: '/'
  });

  await Promise.all(subscriptions.map(async (subscription) => {
    try {
      await sendNotification({
        endpoint: subscription.endpoint,
        keys: subscription.keys
      }, payload);
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await PushSubscription.deleteOne({ _id: subscription._id });
        return;
      }
      throw error;
    }
  }));
}
