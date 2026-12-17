// Slows down password guessing by counting failed logins per visitor address.
// The counts live in memory, which is enough for one server; a restart clears them.
//
// Blocking is by address, never by email alone, so nobody can lock another
// person out of their account by typing wrong passwords for it.
const WINDOW_MS = 15 * 60 * 1000;
const PER_ACCOUNT = 5; // one address trying one email
const PER_ADDRESS = 30; // one address trying many emails
const MAX_KEYS = 10000;

const failures = new Map(); // key -> { count, resetAt }

/** Railway's proxy puts the visitor's address in X-Real-IP. Elsewhere that header could be forged. */
function clientIp(req) {
  return (process.env.RAILWAY_ENVIRONMENT_NAME && req.get('x-real-ip')) || req.ip;
}

const accountKey = (ip, email) => `${ip} ${email.slice(0, 254)}`;

function current(key, now) {
  const entry = failures.get(key);
  if (entry && entry.resetAt <= now) {
    failures.delete(key);
    return undefined;
  }
  return entry;
}

/** Seconds until this address may try this email again; 0 when it may try now. */
function retryAfter(ip, email, now = Date.now()) {
  let until = 0;
  for (const [key, max] of [[accountKey(ip, email), PER_ACCOUNT], [ip, PER_ADDRESS]]) {
    const entry = current(key, now);
    if (entry && entry.count >= max) until = Math.max(until, entry.resetAt);
  }
  return until ? Math.ceil((until - now) / 1000) : 0;
}

function prune(now) {
  for (const key of failures.keys()) current(key, now);
  // Still full: drop the oldest, which Map keeps first.
  for (const key of failures.keys()) {
    if (failures.size < MAX_KEYS) break;
    failures.delete(key);
  }
}

function recordFailure(ip, email, now = Date.now()) {
  if (failures.size >= MAX_KEYS) prune(now);
  for (const key of [accountKey(ip, email), ip]) {
    const entry = current(key, now);
    if (entry) entry.count += 1;
    else failures.set(key, { count: 1, resetAt: now + WINDOW_MS });
  }
}

/** Forget the misses for this account. The address total stays, so one good password does not reset it. */
function recordSuccess(ip, email) {
  failures.delete(accountKey(ip, email));
}

module.exports = { clientIp, retryAfter, recordFailure, recordSuccess };
