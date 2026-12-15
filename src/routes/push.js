// Browser push subscriptions and notification preferences.
const express = require('express');
const { db } = require('../db');
const { requireAuth, setFlash } = require('../middleware');
const push = require('../push');

const router = express.Router();
router.use(requireAuth);

const MAX_SUBSCRIPTIONS = 10;
const B64URL = /^[A-Za-z0-9_-]{1,200}={0,2}$/;

const q = {
  count: db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?'),
  upsert: db.prepare(`
    INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`),
  remove: db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?'),
  mine: db.prepare('SELECT endpoint FROM push_subscriptions WHERE user_id = ?'),
  // Email preference is per person, so it applies to every workspace they belong to.
  setEmail: db.prepare('UPDATE users SET email_notify = ? WHERE email = ?'),
};

router.get('/push/public-key', (req, res) => {
  if (!push.enabled()) return res.status(404).json({ error: 'Push notifications are not set up on this server.' });
  res.json({ key: push.publicKey() });
});

router.post('/push/subscribe', (req, res) => {
  if (!push.enabled()) return res.status(404).json({ error: 'Push notifications are not set up on this server.' });
  const { endpoint, keys } = req.body || {};
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || !push.isPushEndpoint(endpoint)) {
    return res.status(400).json({ error: 'That is not a valid push endpoint.' });
  }
  if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string' || !B64URL.test(keys.p256dh) || !B64URL.test(keys.auth)) {
    return res.status(400).json({ error: 'The subscription keys are invalid.' });
  }
  const known = q.mine.all(req.user.id).some((r) => r.endpoint === endpoint);
  if (!known && q.count.get(req.user.id).n >= MAX_SUBSCRIPTIONS) {
    return res.status(400).json({ error: `You can enable notifications on up to ${MAX_SUBSCRIPTIONS} browsers.` });
  }
  q.upsert.run(req.user.id, endpoint, keys.p256dh, keys.auth);
  res.json({ ok: true });
});

router.post('/push/unsubscribe', (req, res) => {
  const { endpoint } = req.body || {};
  if (typeof endpoint === 'string') q.remove.run(endpoint, req.user.id);
  res.json({ ok: true });
});

router.post('/settings/notifications', (req, res) => {
  q.setEmail.run(req.body.email_notify === 'on' ? 1 : 0, req.user.email);
  setFlash(req, 'success', 'Notification settings saved.');
  res.redirect('/settings#notifications');
});

module.exports = { router };
