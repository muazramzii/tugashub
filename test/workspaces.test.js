// One person in several workspaces, and the demo login.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { boot } = require('./helpers/boot');

const t = boot({ DEMO_LOGIN: '1' });
const { db } = t;
before(() => t.start());
after(() => t.stop());

const wsName = (html) => html.match(/class="ws-title">([^<]*)</)[1];
const userRow = (email, workspaceName) => db.prepare(
  'SELECT u.* FROM users u JOIN workspaces w ON w.id = u.workspace_id WHERE u.email = ? AND w.name = ?').get(email, workspaceName);

test('a person can create a second workspace and switch between them', async () => {
  const c = t.client();
  await c.signup('Wanda Multi', 'wanda@test.test', { workspace: 'Wanda One' });
  const proj = await c.project('Only in one');

  let res = await c.post('/workspaces/new', { name: 'Wanda Two' });
  assert.equal(res.status, 302);
  let dash = await c.get('/dashboard');
  assert.equal(wsName(dash.body_), 'Wanda Two');
  assert.doesNotMatch(dash.body_, /Only in one/, 'projects belong to one workspace');

  // Both workspaces are listed in the switcher, and the second one is owned by her.
  assert.match(dash.body_, /Wanda One/);
  assert.equal(userRow('wanda@test.test', 'Wanda Two').role, 'owner');

  const first = userRow('wanda@test.test', 'Wanda One');
  res = await c.post('/workspaces/switch', { user_id: first.id });
  assert.equal(res.status, 302);
  dash = await c.get('/dashboard');
  assert.equal(wsName(dash.body_), 'Wanda One');
  assert.match(dash.body_, /Only in one/);
  assert.equal((await c.get(`/projects/${proj}`)).status, 200);
});

test('the other workspace cannot be reached by guessing ids', async () => {
  const c = t.client();
  await c.signup('Gary Guess', 'gary@test.test', { workspace: 'Gary Co' });
  const other = t.client();
  await other.signup('Olga Other', 'olga@test.test', { workspace: 'Olga Co' });
  const olga = userRow('olga@test.test', 'Olga Co');

  const res = await c.post('/workspaces/switch', { user_id: olga.id });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/workspaces');
  assert.equal(wsName((await c.get('/dashboard')).body_), 'Gary Co', 'still in their own workspace');
});

test('a logged-in person joins another workspace from an invite link', async () => {
  const owner = t.client();
  await owner.signup('Ivy Inviter', 'ivy@test.test', { workspace: 'Ivy Team' });
  const invite = db.prepare('SELECT invite_code FROM workspaces WHERE name = ?').get('Ivy Team').invite_code;

  const joiner = t.client();
  await joiner.signup('Jon Joiner', 'jon@test.test', { workspace: 'Jon Co' });

  // The old sign-up link now leads logged-in people to a confirmation page.
  let res = await joiner.get(`/signup?invite=${invite}`);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), `/join/${invite}`);
  res = await joiner.get(`/join/${invite}`);
  assert.equal(res.status, 200);
  assert.match(res.body_, /Join Ivy Team/);

  res = await joiner.post('/workspaces/join', { invite });
  assert.equal(res.status, 302);
  assert.equal(wsName((await joiner.get('/dashboard')).body_), 'Ivy Team');
  assert.equal(userRow('jon@test.test', 'Ivy Team').role, 'member');

  // Joining twice does not create a second membership.
  await joiner.post('/workspaces/join', { invite });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE email = ?').get('jon@test.test').n, 2);
});

test('logged-out invite links still go through sign-up', async () => {
  const c = t.client();
  const invite = db.prepare('SELECT invite_code FROM workspaces WHERE name = ?').get('Ivy Team').invite_code;
  const res = await c.get(`/join/${invite}`);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), `/signup?invite=${invite}`);
});

test('the Free member limit also applies to people who already have an account', async () => {
  const owner = t.client();
  await owner.signup('Lena Limit', 'lena@test.test', { workspace: 'Lena Full' });
  const invite = db.prepare('SELECT invite_code FROM workspaces WHERE name = ?').get('Lena Full').invite_code;
  for (const n of ['one', 'two']) await t.client().signup(`Member ${n}`, `${n}@limit.test`, { invite });

  const late = t.client();
  await late.signup('Late Larry', 'larry@test.test', { workspace: 'Larry Co' });
  const res = await late.post('/workspaces/join', { invite });
  assert.equal(res.headers.get('location'), '/workspaces');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE email = ?').get('larry@test.test').n, 1);
});

test('changing the password applies to every workspace of the same person', async () => {
  const c = t.client();
  await c.signup('Pam Pass', 'pam@test.test', { workspace: 'Pam One' });
  await c.post('/workspaces/new', { name: 'Pam Two' });
  await c.post('/settings/password', { current: 'testpass123', next: 'brand-new-pass' });

  const fresh = t.client();
  await assert.rejects(() => fresh.login('pam@test.test', 'testpass123'));
  await fresh.login('pam@test.test', 'brand-new-pass');
  const hashes = db.prepare('SELECT DISTINCT password_hash FROM users WHERE email = ?').all('pam@test.test');
  assert.equal(hashes.length, 1);
});

test('login lands in the workspace used last', async () => {
  const c = t.client();
  await c.signup('Lou Last', 'lou@test.test', { workspace: 'Lou One' });
  await c.post('/workspaces/new', { name: 'Lou Two' });
  const back = t.client();
  await back.login('lou@test.test');
  assert.equal(wsName((await back.get('/dashboard')).body_), 'Lou Two');
});

test('removing someone from one workspace keeps their other memberships and session', async () => {
  const owner = t.client();
  await owner.signup('Rita Remover', 'rita@test.test', { workspace: 'Rita Team' });
  const invite = db.prepare('SELECT invite_code FROM workspaces WHERE name = ?').get('Rita Team').invite_code;

  const member = t.client();
  await member.signup('Rex Removed', 'rex@test.test', { workspace: 'Rex Own' });
  await member.post('/workspaces/join', { invite });
  assert.equal(wsName((await member.get('/dashboard')).body_), 'Rita Team');

  const rex = userRow('rex@test.test', 'Rita Team');
  await owner.post(`/team/${rex.id}/remove`);

  // Rex is not logged out: the session falls back to the workspace he still belongs to.
  const dash = await member.get('/dashboard');
  assert.equal(dash.status, 200);
  assert.equal(wsName(dash.body_), 'Rex Own');
});

test('a workspace owner can have at most five workspaces', async () => {
  const c = t.client();
  await c.signup('Max Many', 'max@test.test', { workspace: 'Max 1' });
  for (let i = 2; i <= 6; i++) await c.post('/workspaces/new', { name: `Max ${i}` });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE email = ?').get('max@test.test').n, 5);
});

test('the reserved demo domain cannot be registered', async () => {
  const c = t.client();
  await c.refreshToken('/signup');
  const res = await c.post('/signup', { name: 'Faker', email: 'aina@demo.test', password: 'testpass123', workspace: 'Fake' });
  assert.equal(res.status, 400);
  assert.match(res.body_, /reserved for demo accounts/);
});

test('"Try the demo" logs in as the demo owner only when enabled', async () => {
  const hash = bcrypt.hashSync('password123', 4);
  const ws = Number(db.prepare("INSERT INTO workspaces (name, invite_code, plan) VALUES ('Demo Team', 'demo-code', 'pro')").run().lastInsertRowid);
  db.prepare("INSERT INTO users (workspace_id, name, email, password_hash, role) VALUES (?, 'Aina Rahman', 'aina@demo.test', ?, 'owner')").run(ws, hash);

  const visitor = t.client();
  const landing = await visitor.get('/');
  assert.match(landing.body_, /action="\/demo"/, 'landing page offers the demo');
  await visitor.refreshToken('/');
  const res = await visitor.post('/demo');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/dashboard');
  assert.match((await visitor.get('/dashboard')).body_, /Demo Team/);

  // Without the CSRF token it is refused like every other form.
  const bad = t.client();
  await bad.refreshToken('/');
  bad.token = 'wrong';
  assert.equal((await bad.post('/demo')).status, 403);

  // Switched off: no button and the route does nothing.
  process.env.DEMO_LOGIN = '0';
  const off = t.client();
  assert.doesNotMatch((await off.get('/')).body_, /action="\/demo"/);
  await off.refreshToken('/login');
  assert.equal((await off.post('/demo')).status, 404);
  process.env.DEMO_LOGIN = '1';
});
