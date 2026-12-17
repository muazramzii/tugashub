const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, tx } = require('../db');
const { planFor } = require('../plans');
const { setFlash } = require('../middleware');
const { logActivity } = require('../services/activity');
const loginLimit = require('../services/login-limit');
const passwordReset = require('../services/password-reset');
const mailer = require('../mailer');
const account = require('../services/account');

const router = express.Router();
const DEFAULT_LABELS = [['Bug', '#e34948'], ['Design', '#e87ba4'], ['Docs', '#2a78d6'], ['Research', '#6250d6']];
const insertLabel = db.prepare('INSERT INTO labels (workspace_id, name, color) VALUES (?, ?, ?)');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const workspaceByInvite = db.prepare('SELECT * FROM workspaces WHERE invite_code = ?');
const memberCount = db.prepare('SELECT COUNT(*) AS n FROM users WHERE workspace_id = ?');
// One person can have a membership row in several workspaces. Prefer the one used last.
const usersByEmail = db.prepare(`
  SELECT * FROM users WHERE email = ?
  ORDER BY last_login_at IS NULL, last_login_at DESC, id`);
const touchLogin = db.prepare("UPDATE users SET last_login_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?");
const insertWorkspace = db.prepare('INSERT INTO workspaces (name, invite_code) VALUES (?, ?)');
const insertUser = db.prepare('INSERT INTO users (workspace_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)');

function newInviteCode() {
  return crypto.randomBytes(9).toString('base64url');
}

/** Log a membership in. email ties the session to the person, not one workspace. */
function startSession(req, user) {
  req.session.userId = user.id;
  req.session.email = user.email.toLowerCase();
  req.session.sv = account.sessionVersion(user.email);
  req.session.csrf = crypto.randomBytes(24).toString('hex');
  touchLogin.run(user.id);
}

router.get('/signup', (req, res) => {
  // Someone already logged in who opens an invite link joins from their account.
  if (req.user && req.query.invite) return res.redirect(`/join/${encodeURIComponent(String(req.query.invite))}`);
  if (req.user) return res.redirect('/dashboard');
  const invite = req.query.invite ? workspaceByInvite.get(String(req.query.invite)) : null;
  res.render('auth/signup', { title: 'Create account', invite, inviteCode: req.query.invite || '', values: {}, error: null });
});

router.post('/signup', (req, res) => {
  const name = (req.body.name || '').trim();
  const email = (req.body.email || '').trim().toLowerCase();
  const password = req.body.password || '';
  const workspaceName = (req.body.workspace || '').trim();
  const inviteCode = (req.body.invite || '').trim();
  const invite = inviteCode ? workspaceByInvite.get(inviteCode) : null;

  const fail = (error) => res.status(400).render('auth/signup', {
    title: 'Create account', invite, inviteCode, values: { name, email, workspace: workspaceName }, error,
  });

  if (inviteCode && !invite) return fail('This invite link is no longer valid. Ask your team owner for a new one.');
  if (!name || name.length > 80) return fail('Enter your name.');
  if (!EMAIL_RE.test(email)) return fail('Enter a valid email address.');
  if (password.length < 8) return fail('Password must be at least 8 characters.');
  if (!invite && !workspaceName) return fail('Give your workspace a name.');
  // .test is a reserved TLD that can never be a real mailbox; the demo accounts live there.
  if (/@demo\.test$/i.test(email)) return fail('That email domain is reserved for demo accounts. Use your own email.');
  if (usersByEmail.get(email)) return fail('An account with this email already exists. Log in instead.');

  if (invite) {
    const limit = planFor(invite).maxMembers;
    if (memberCount.get(invite.id).n >= limit) {
      return fail(`${invite.name} has reached the ${limit}-member limit of the Free plan. Ask the owner to upgrade to Pro.`);
    }
  }

  const hash = bcrypt.hashSync(password, 10);
  const userId = tx(() => {
    if (invite) {
      const id = Number(insertUser.run(invite.id, name, email, hash, 'member').lastInsertRowid);
      logActivity({ workspaceId: invite.id, userId: id, action: 'member.joined', summary: 'joined the workspace' });
      return id;
    }
    const wsId = Number(insertWorkspace.run(workspaceName.slice(0, 80), newInviteCode()).lastInsertRowid);
    const id = Number(insertUser.run(wsId, name, email, hash, 'owner').lastInsertRowid);
    for (const [label, color] of DEFAULT_LABELS) insertLabel.run(wsId, label, color);
    logActivity({ workspaceId: wsId, userId: id, action: 'workspace.created', summary: 'created the workspace' });
    return id;
  });

  startSession(req, { id: userId, email });
  req.session.offerTour = true;
  setFlash(req, 'success', invite ? `Welcome to ${invite.name}!` : 'Your workspace is ready. Create your first project.');
  res.redirect('/dashboard');
});

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/dashboard');
  res.render('auth/login', { title: 'Log in', values: {}, error: null, demo: Boolean(demoUser()) });
});

router.post('/login', (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  const password = req.body.password || '';
  const ip = loginLimit.clientIp(req);
  const fail = (status, error) => res.status(status).render('auth/login', { title: 'Log in', values: { email }, error, demo: Boolean(demoUser()) });

  // Checked before the password, so a blocked guesser learns nothing from a lucky hit.
  const wait = loginLimit.retryAfter(ip, email);
  if (wait) {
    const minutes = Math.ceil(wait / 60);
    res.set('Retry-After', String(wait));
    return fail(429, `Too many failed attempts. Try again in ${minutes} minute${minutes > 1 ? 's' : ''}.`);
  }
  const user = usersByEmail.all(email).find((u) => bcrypt.compareSync(password, u.password_hash));
  if (!user) {
    loginLimit.recordFailure(ip, email);
    return fail(401, 'Email or password is incorrect.');
  }
  loginLimit.recordSuccess(ip, email);
  startSession(req, user);
  res.redirect('/dashboard');
});

// ---- One-click demo ----
// Only when DEMO_LOGIN=1 (set on the live portfolio site) and the seeded demo owner exists.
const DEMO_EMAIL = 'aina@demo.test';
function demoUser() {
  if (process.env.DEMO_LOGIN !== '1') return null;
  return usersByEmail.get(DEMO_EMAIL) || null;
}

router.post('/demo', (req, res) => {
  const user = demoUser();
  if (!user) return res.status(404).render('error', { title: 'Not found', message: 'The demo is not available on this site.' });
  startSession(req, user);
  req.session.offerTour = true;
  res.redirect('/dashboard');
});

// ---- Forgot password ----
// Whoever asks gets the same answer whether or not the email has an account, so the
// form cannot be used to find out who is registered.
const FORGOT_KEY = '#forgot'; // shares the failed-login counters: five requests per address per 15 minutes
const noStore = (res) => res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
const hasAccount = db.prepare('SELECT 1 FROM users WHERE email = ? LIMIT 1');

/** Where links in email point. Only a configured address in production: a Host header can be forged. */
function appBase(req) {
  const configured = (process.env.APP_URL || '').replace(/\/+$/, '');
  if (configured) return configured;
  return production() ? '' : `${req.protocol}://${req.get('host')}`;
}
const production = () => process.env.NODE_ENV === 'production';

const escapeHtml = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Without email set up, "we have sent a link" would be a lie, so the pages do not exist.
const needsEmail = (req, res, next) => (mailer.configured() ? next() : res.status(404).render('error', { title: 'Page not found', message: 'We could not find that page.' }));

router.get('/forgot', needsEmail, (req, res) => {
  if (req.user) return res.redirect('/settings');
  res.render('auth/forgot', { title: 'Forgot password', sent: false, error: null });
});

router.post('/forgot', needsEmail, (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase().slice(0, 254);
  const ip = loginLimit.clientIp(req);
  const wait = loginLimit.retryAfter(ip, FORGOT_KEY);
  if (wait) {
    const minutes = Math.ceil(wait / 60);
    res.set('Retry-After', String(wait));
    return res.status(429).render('auth/forgot', { title: 'Forgot password', sent: false, error: `Too many requests. Try again in ${minutes} minute${minutes > 1 ? 's' : ''}.` });
  }
  loginLimit.recordFailure(ip, FORGOT_KEY);

  const base = appBase(req);
  if (EMAIL_RE.test(email) && mailer.deliverable(email) && hasAccount.get(email) && base) {
    const token = passwordReset.create(email);
    if (token) {
      const link = `${base}/reset/${token}`;
      // After the reply, so the time taken does not depend on whether the account exists.
      setImmediate(() => mailer.send({
        to: email,
        subject: 'Reset your TugasHub password',
        text: `Someone asked to reset the password for this email address.\n\nSet a new password: ${link}\n\nThe link works once and expires in 1 hour. If it was not you, ignore this email and your password stays the same.`,
        html: `<p>Someone asked to reset the password for this email address.</p><p><a href="${escapeHtml(link)}">Set a new password</a></p>` +
          '<p style="color:#676b71;font-size:12px">The link works once and expires in 1 hour. If it was not you, ignore this email and your password stays the same.</p>',
      }));
    }
  }
  res.render('auth/forgot', { title: 'Forgot password', sent: true, error: null });
});

function resetPage(res, status, token, error) {
  noStore(res);
  res.status(status).render('auth/reset', { title: 'Set a new password', token, error });
}

router.get('/reset/:token', (req, res) => {
  if (!passwordReset.emailFor(req.params.token)) {
    noStore(res);
    return res.status(400).render('auth/forgot', { title: 'Forgot password', sent: false, error: 'This link has expired or was already used. Ask for a new one.' });
  }
  resetPage(res, 200, req.params.token, null);
});

router.post('/reset/:token', (req, res) => {
  const { token } = req.params;
  if (!passwordReset.emailFor(token)) {
    noStore(res);
    return res.status(400).render('auth/forgot', { title: 'Forgot password', sent: false, error: 'This link has expired or was already used. Ask for a new one.' });
  }
  const password = String(req.body.password || '');
  if (password.length < 8) return resetPage(res, 400, token, 'Password must be at least 8 characters.');
  if (password !== String(req.body.confirm || '')) return resetPage(res, 400, token, 'The two passwords do not match.');

  const email = passwordReset.use(token, bcrypt.hashSync(password, 10));
  if (!email) return resetPage(res, 400, token, 'This link has expired or was already used. Ask for a new one.');
  // They proved they own the address, so earlier failed guesses should not keep them out.
  loginLimit.recordSuccess(loginLimit.clientIp(req), email);
  account.bumpSessions(email); // if someone else had got in, they are out now
  setImmediate(() => mailer.send({
    to: email,
    subject: 'Your TugasHub password was changed',
    text: 'The password for this email address was just changed. If it was not you, reset it again now with "Forgot password" on the login page.',
    html: '<p>The password for this email address was just changed.</p><p>If it was not you, reset it again now with "Forgot password" on the login page.</p>',
  }));
  setFlash(req, 'success', 'Password changed. Log in with your new password.');
  res.redirect('/login');
});

router.post('/logout', (req, res) => {
  req.session = null;
  res.redirect('/');
});

module.exports = { router, newInviteCode, startSession, demoUser, DEFAULT_LABELS };
