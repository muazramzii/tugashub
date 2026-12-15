// The public demo: seeded team, one-click entry, and the reset that cleans up after visitors.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const t = boot({ DEMO_LOGIN: '1' });
const { db } = t;
before(() => t.start());
after(() => t.stop());
const { seedDemo, resetDemo } = require('../src/seed');

const demoWorkspace = () => db.prepare("SELECT w.* FROM workspaces w JOIN users u ON u.workspace_id = w.id WHERE u.email = 'aina@demo.test'").get();

test('seeding creates a Pro workspace with five people, all with work to do', () => {
  assert.equal(seedDemo(), true);
  assert.equal(seedDemo(), false, 'seeding twice does nothing');
  const ws = demoWorkspace();
  assert.equal(ws.plan, 'pro');
  const people = db.prepare('SELECT name, email, role FROM users WHERE workspace_id = ? ORDER BY id').all(ws.id).map((r) => ({ ...r }));
  assert.deepEqual(people.map((p) => p.email), ['aina@demo.test', 'farid@demo.test', 'mei@demo.test', 'daniel@demo.test', 'nurul@demo.test']);
  assert.deepEqual(people.map((p) => p.role), ['owner', 'admin', 'member', 'member', 'member']);
  for (const p of people) {
    const open = db.prepare(`SELECT COUNT(*) AS n FROM tasks t JOIN users u ON u.id = t.assignee_id
      WHERE u.email = ? AND t.status != 'done'`).get(p.email).n;
    assert.ok(open >= 3, `${p.name} has open tasks (${open})`);
  }
  // Every feature has something to show.
  const count = (sql) => db.prepare(sql).get(ws.id).n;
  assert.ok(count("SELECT COUNT(*) AS n FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.workspace_id = ? AND t.parent_id IS NOT NULL") >= 5, 'subtasks');
  assert.ok(count("SELECT COUNT(*) AS n FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.workspace_id = ? AND t.recurrence IS NOT NULL") >= 2, 'repeating tasks');
  assert.ok(count('SELECT COUNT(*) AS n FROM messages m JOIN channels c ON c.id = m.channel_id WHERE c.workspace_id = ?') >= 10, 'chat');
  assert.ok(count('SELECT COUNT(*) AS n FROM meetings WHERE workspace_id = ?') >= 1, 'a meeting with minutes');
  assert.ok(count('SELECT COUNT(*) AS n FROM activity WHERE workspace_id = ?') >= 50, 'activity history');
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
});

test('the demo button signs a visitor in as the Pro owner with no password', async () => {
  const visitor = t.client();
  const landing = await visitor.get('/');
  assert.match(landing.body_, /Try the live demo/);
  assert.equal((await visitor.get('/login')).body_.includes('action="/demo"'), true, 'also on the login page');

  await visitor.refreshToken('/');
  const res = await visitor.post('/demo');
  assert.equal(res.headers.get('location'), '/dashboard');
  const dash = await visitor.get('/dashboard');
  assert.equal(dash.status, 200);
  assert.match(dash.body_, /Good to see you, Aina/);
  assert.match(dash.body_, /Pro plan/);
  // Pro features are open: reports and CSV export.
  assert.equal((await visitor.get('/reports')).status, 200);
  assert.equal((await visitor.get('/tasks/export.csv')).status, 200);
  // Five people on the team page.
  const team = await visitor.get('/team');
  for (const name of ['Aina Rahman', 'Farid Hakim', 'Tan Mei Ling', 'Daniel Lee', 'Nurul Aisyah']) assert.match(team.body_, new RegExp(name));
});

test('resetting the demo undoes visitors\' edits but never touches real workspaces', async () => {
  const real = t.client();
  await real.signup('Real Rita', 'rita@mail.example.org', { workspace: 'Real Co' });
  const pid = await real.project('Real project');

  const visitor = t.client();
  await visitor.refreshToken('/');
  await visitor.post('/demo');
  await visitor.refreshToken('/dashboard');
  await visitor.project('Vandalism');
  assert.ok(db.prepare("SELECT 1 FROM projects WHERE name = 'Vandalism'").get());
  const oldId = demoWorkspace().id;

  assert.equal(resetDemo(), true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects WHERE name = 'Vandalism'").get().n, 0);
  assert.notEqual(demoWorkspace().id, oldId, 'a fresh workspace was built');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE workspace_id = ?').get(demoWorkspace().id).n, 5);
  assert.ok(db.prepare("SELECT 1 FROM workspaces WHERE name = 'Real Co'").get(), 'real workspace survives');
  assert.equal((await real.get(`/projects/${pid}`)).status, 200, 'and so does its data');
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);

  // A visitor mid-demo is not thrown out: their session follows the email to the fresh demo workspace.
  const stale = await visitor.get('/dashboard');
  assert.equal(stale.status, 200);
  assert.match(stale.body_, /Good to see you, Aina/);
  assert.doesNotMatch(stale.body_, /Vandalism/);
});
