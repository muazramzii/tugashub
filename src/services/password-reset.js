// Single-use "forgot password" links. Only a SHA-256 hash of each token is stored,
// so a copy of the database cannot be used to reset anyone's password.
const crypto = require('crypto');
const { db, tx } = require('../db');

const LIFETIME_MS = 60 * 60 * 1000; // a link works for one hour
const COOLDOWN_MS = 5 * 60 * 1000; // no new link within five minutes of the last one

const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const q = {
  recent: db.prepare('SELECT 1 FROM password_resets WHERE email = ? AND created_at > ?'),
  clearFor: db.prepare('DELETE FROM password_resets WHERE email = ?'),
  clearOld: db.prepare('DELETE FROM password_resets WHERE expires_at <= ?'),
  add: db.prepare('INSERT INTO password_resets (email, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?)'),
  find: db.prepare('SELECT email FROM password_resets WHERE token_hash = ? AND expires_at > ?'),
  setPassword: db.prepare('UPDATE users SET password_hash = ? WHERE email = ?'),
};

/** A new link for this email, replacing any earlier one. Null when one was made a moment ago. */
function create(email, now = Date.now()) {
  q.clearOld.run(now);
  if (q.recent.get(email, now - COOLDOWN_MS)) return null;
  const token = crypto.randomBytes(32).toString('base64url');
  tx(() => {
    q.clearFor.run(email);
    q.add.run(email, hash(token), now, now + LIFETIME_MS);
  });
  return token;
}

/** The email a valid, unexpired link belongs to, or null. */
function emailFor(token, now = Date.now()) {
  const row = q.find.get(hash(token), now);
  return row ? row.email : null;
}

/** Set the new password hash for every workspace membership of that email and spend the link. Returns the email, or null. */
function use(token, passwordHash, now = Date.now()) {
  return tx(() => {
    const email = emailFor(token, now);
    if (!email) return null;
    q.setPassword.run(passwordHash, email);
    q.clearFor.run(email);
    return email;
  });
}

module.exports = { create, emailFor, use };
