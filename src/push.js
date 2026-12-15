// Web push notifications (the browser alerts that work with the app closed).
// Needs VAPID keys: run `npx web-push generate-vapid-keys` and set
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and (optionally) VAPID_SUBJECT (a mailto: or https: URL).
const webpush = require('web-push');
const { db } = require('./db');

// The server POSTs to whatever endpoint a browser registers, so only the real push
// services are accepted. Anything else would let a user aim the server at internal URLs.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9.-]+\.notify\.windows\.com$/,
];

function isPushEndpoint(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && PUSH_HOSTS.some((re) => re.test(url.hostname));
  } catch {
    return false;
  }
}

const publicKey = () => process.env.VAPID_PUBLIC_KEY || null;
const enabled = () => Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

let configuredFor = null;
function configure() {
  const id = `${process.env.VAPID_PUBLIC_KEY}:${process.env.VAPID_PRIVATE_KEY}:${process.env.VAPID_SUBJECT || ''}`;
  if (configuredFor === id) return;
  const subject = process.env.VAPID_SUBJECT || process.env.APP_URL || 'mailto:admin@example.com';
  webpush.setVapidDetails(subject, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  configuredFor = id;
}

const defaultSender = (subscription, payload) => webpush.sendNotification(subscription, payload, { TTL: 60 * 60 * 12 });
let sender = defaultSender;
/** Swap the sender (tests use this to capture pushes). Pass null to restore the default. */
function setSender(fn) {
  sender = fn || defaultSender;
}

// Subscriptions belong to a browser, so they follow the person (email), not one workspace membership.
const subsForUser = db.prepare(`
  SELECT ps.* FROM push_subscriptions ps JOIN users u ON u.id = ps.user_id
  WHERE u.email = (SELECT email FROM users WHERE id = ?)`);
const dropSub = db.prepare('DELETE FROM push_subscriptions WHERE id = ?');

/** Push a notification to every browser the user has enabled. Never throws. */
async function sendToUser(userId, { title, body, url }) {
  if (!enabled() && sender === defaultSender) return 0;
  const subs = subsForUser.all(userId);
  if (!subs.length) return 0;
  if (sender === defaultSender) configure();
  const payload = JSON.stringify({ title, body, url });
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
      sent++;
    } catch (err) {
      // The browser unsubscribed or the subscription expired.
      if (err && (err.statusCode === 404 || err.statusCode === 410)) dropSub.run(s.id);
      else console.error('Could not send push notification:', err && err.statusCode ? `status ${err.statusCode}` : err && err.message);
    }
  }));
  return sent;
}

module.exports = { isPushEndpoint, enabled, publicKey, sendToUser, setSender };
