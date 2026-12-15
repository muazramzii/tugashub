// One person, several workspaces. Each workspace has its own membership row in
// `users`; rows that share an email are the same person, so switching is just
// pointing the session at a different row.
const express = require('express');
const { db, tx } = require('../db');
const { planFor } = require('../plans');
const { requireAuth, setFlash } = require('../middleware');
const { logActivity } = require('../services/activity');
const { newInviteCode, startSession, DEFAULT_LABELS } = require('./auth');

const router = express.Router();

const MAX_WORKSPACES = 5;

const q = {
  mine: db.prepare(`
    SELECT u.id AS user_id, u.role, w.id, w.name, w.plan,
           (SELECT COUNT(*) FROM users m WHERE m.workspace_id = w.id) AS members
    FROM users u JOIN workspaces w ON w.id = u.workspace_id
    WHERE u.email = ? ORDER BY w.name COLLATE NOCASE`),
  membership: db.prepare('SELECT * FROM users WHERE id = ? AND email = ?'),
  byInvite: db.prepare('SELECT * FROM workspaces WHERE invite_code = ?'),
  alreadyIn: db.prepare('SELECT id FROM users WHERE workspace_id = ? AND email = ?'),
  memberCount: db.prepare('SELECT COUNT(*) AS n FROM users WHERE workspace_id = ?'),
  insertWorkspace: db.prepare('INSERT INTO workspaces (name, invite_code) VALUES (?, ?)'),
  insertUser: db.prepare('INSERT INTO users (workspace_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)'),
  insertLabel: db.prepare('INSERT INTO labels (workspace_id, name, color) VALUES (?, ?, ?)'),
  // Any one of the person's rows carries their name and password hash.
  profile: db.prepare('SELECT name, email, password_hash FROM users WHERE id = ?'),
};

/** Invite page for people who are not logged in yet go through sign-up. */
router.get('/join/:code', (req, res) => {
  const code = String(req.params.code);
  if (!req.user) return res.redirect(`/signup?invite=${encodeURIComponent(code)}`);
  const invite = q.byInvite.get(code);
  if (!invite) {
    return res.status(404).render('error', { title: 'Invite not found', message: 'This invite link is no longer valid. Ask the workspace owner for a new one.' });
  }
  res.render('join', {
    title: `Join ${invite.name}`,
    invite,
    code,
    already: Boolean(q.alreadyIn.get(invite.id, req.user.email)),
  });
});

router.use(requireAuth);

router.get('/workspaces', (req, res) => {
  const mine = q.mine.all(req.user.email);
  res.render('workspaces', { title: 'Workspaces', mine, canCreate: mine.length < MAX_WORKSPACES, max: MAX_WORKSPACES });
});

router.post('/workspaces/switch', (req, res) => {
  const target = q.membership.get(Number(req.body.user_id), req.user.email);
  if (!target) {
    setFlash(req, 'error', 'You are not a member of that workspace.');
    return res.redirect('/workspaces');
  }
  // Keep the CSRF token; only the active membership changes.
  req.session.userId = target.id;
  db.prepare("UPDATE users SET last_login_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?").run(target.id);
  res.redirect('/dashboard');
});

router.post('/workspaces/new', (req, res) => {
  const name = (req.body.name || '').trim();
  if (!name || name.length > 80) {
    setFlash(req, 'error', 'Give the workspace a name (up to 80 characters).');
    return res.redirect('/workspaces');
  }
  if (q.mine.all(req.user.email).length >= MAX_WORKSPACES) {
    setFlash(req, 'error', `You can belong to at most ${MAX_WORKSPACES} workspaces.`);
    return res.redirect('/workspaces');
  }
  const me = q.profile.get(req.user.id);
  const userId = tx(() => {
    const wsId = Number(q.insertWorkspace.run(name, newInviteCode()).lastInsertRowid);
    const id = Number(q.insertUser.run(wsId, me.name, me.email, me.password_hash, 'owner').lastInsertRowid);
    for (const [label, color] of DEFAULT_LABELS) q.insertLabel.run(wsId, label, color);
    logActivity({ workspaceId: wsId, userId: id, action: 'workspace.created', summary: 'created the workspace' });
    return id;
  });
  req.session.userId = userId;
  db.prepare("UPDATE users SET last_login_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?").run(userId);
  setFlash(req, 'success', `Workspace "${name}" is ready. Create your first project.`);
  res.redirect('/dashboard');
});

router.post('/workspaces/join', (req, res) => {
  const invite = q.byInvite.get(String(req.body.invite || '').trim());
  if (!invite) {
    setFlash(req, 'error', 'This invite link is no longer valid. Ask the workspace owner for a new one.');
    return res.redirect('/workspaces');
  }
  const existing = q.alreadyIn.get(invite.id, req.user.email);
  if (existing) {
    req.session.userId = existing.id;
    setFlash(req, 'success', `You are already a member of ${invite.name}.`);
    return res.redirect('/dashboard');
  }
  if (q.mine.all(req.user.email).length >= MAX_WORKSPACES) {
    setFlash(req, 'error', `You can belong to at most ${MAX_WORKSPACES} workspaces.`);
    return res.redirect('/workspaces');
  }
  const limit = planFor(invite).maxMembers;
  if (q.memberCount.get(invite.id).n >= limit) {
    setFlash(req, 'error', `${invite.name} has reached the ${limit}-member limit of the Free plan. Ask the owner to upgrade to Pro.`);
    return res.redirect('/workspaces');
  }
  const me = q.profile.get(req.user.id);
  const userId = tx(() => {
    const id = Number(q.insertUser.run(invite.id, me.name, me.email, me.password_hash, 'member').lastInsertRowid);
    logActivity({ workspaceId: invite.id, userId: id, action: 'member.joined', summary: 'joined the workspace' });
    return id;
  });
  req.session.userId = userId;
  db.prepare("UPDATE users SET last_login_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?").run(userId);
  setFlash(req, 'success', `Welcome to ${invite.name}!`);
  res.redirect('/dashboard');
});

module.exports = { router, MAX_WORKSPACES };
