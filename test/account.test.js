// Leaving a workspace, deleting a workspace or an account, and handing over ownership.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot } = require('./helpers/boot');

const t = boot({ DEMO_LOGIN: '1' });
const { seedDemo } = require('../src/seed');
const attachments = require('../src/services/attachments');
const { db } = t;
before(() => t.start());
after(() => t.stop());

const n = (sql, ...args) => db.prepare(sql).get(...args).n;
const userRow = (email, workspace) => db.prepare(
  'SELECT u.* FROM users u JOIN workspaces w ON w.id = u.workspace_id WHERE u.email = ? AND w.name = ?').get(email, workspace);
const inviteOf = (workspace) => db.prepare('SELECT invite_code FROM workspaces WHERE name = ?').get(workspace).invite_code;
const flashOf = async (c, url = '/dashboard') => ((await c.get(url)).body_.match(/class="flash-inner">([^<]*)</) || [])[1];

/** Founder of `<name> Co` plus a member who joined it. */
async function team(name, founderEmail, memberEmail) {
  const founder = await t.client().signup(name, founderEmail, { workspace: `${name} Co` });
  const member = await t.client().signup(`${name} Mate`, memberEmail, { invite: inviteOf(`${name} Co`) });
  return { founder, member };
}

test('the owner can hand ownership to someone else; nobody else can', async () => {
  const { founder, member } = await team('Aziz', 'aziz@mail.example.org', 'aziz-mate@mail.example.org');
  const mate = userRow('aziz-mate@mail.example.org', 'Aziz Co');
  const boss = userRow('aziz@mail.example.org', 'Aziz Co');

  await member.post(`/team/${boss.id}/owner`);
  assert.equal(userRow('aziz@mail.example.org', 'Aziz Co').role, 'owner', 'a member cannot take it');
  await founder.post(`/team/${boss.id}/owner`);
  assert.equal(userRow('aziz@mail.example.org', 'Aziz Co').role, 'owner', 'you cannot hand it to yourself');

  await founder.post(`/team/${mate.id}/owner`);
  assert.equal(userRow('aziz-mate@mail.example.org', 'Aziz Co').role, 'owner');
  assert.equal(userRow('aziz@mail.example.org', 'Aziz Co').role, 'admin', 'the old owner becomes an admin');
  assert.equal(n("SELECT COUNT(*) AS n FROM users WHERE workspace_id = ? AND role = 'owner'", mate.workspace_id), 1);
});

test('someone with two workspaces can leave one; tasks stay and become unassigned', async () => {
  const { founder, member } = await team('Bakar', 'bakar@mail.example.org', 'bakar-mate@mail.example.org');
  await t.client().signup('Other', 'bakar-other@mail.example.org', { workspace: 'Other Co' });
  await member.post('/workspaces/join', { invite: inviteOf('Other Co') });
  assert.equal(n('SELECT COUNT(*) AS n FROM users WHERE email = ?', 'bakar-mate@mail.example.org'), 2);

  const pid = await founder.project('Shared');
  const mate = userRow('bakar-mate@mail.example.org', 'Bakar Co');
  await founder.post(`/projects/${pid}/tasks`, { title: 'Theirs', assignee_id: mate.id });

  await member.post('/workspaces/switch', { user_id: mate.id });
  const res = await member.post('/settings/leave');
  assert.equal(res.status, 302);
  assert.equal(userRow('bakar-mate@mail.example.org', 'Bakar Co'), undefined);
  assert.equal(db.prepare("SELECT assignee_id FROM tasks WHERE title = 'Theirs'").get().assignee_id, null);
  assert.match((await member.get('/dashboard')).body_, /Other Co/, 'they land in their other workspace');
  assert.match(db.prepare("SELECT summary FROM activity WHERE action = 'member.left' ORDER BY id DESC LIMIT 1").get().summary, /left the workspace/);
});

test('leaving is refused for the only workspace and for an owner with a team', async () => {
  const { founder, member } = await team('Chong', 'chong@mail.example.org', 'chong-mate@mail.example.org');
  await member.post('/settings/leave');
  assert.ok(userRow('chong-mate@mail.example.org', 'Chong Co'), 'their only workspace stays');
  assert.match(await flashOf(member), /only workspace/);

  await t.client().signup('Other', 'chong-other@mail.example.org', { workspace: 'Chong Other Co' });
  await founder.post('/workspaces/join', { invite: inviteOf('Chong Other Co') });
  await founder.post('/workspaces/switch', { user_id: userRow('chong@mail.example.org', 'Chong Co').id });
  await founder.post('/settings/leave');
  assert.ok(userRow('chong@mail.example.org', 'Chong Co'), 'an owner with a team cannot walk out');
  assert.match(await flashOf(founder), /owner/i);
});

test('an owner can delete a workspace they are alone in, files included, with the password', async () => {
  const solo = await t.client().signup('Dani', 'dani@mail.example.org', { workspace: 'Dani Solo' });
  const pid = await solo.project('Doomed');
  await solo.post(`/projects/${pid}/tasks`, { title: 'With a file' });
  const task = db.prepare('SELECT * FROM tasks WHERE project_id = ?').get(pid);
  await solo.upload(`/tasks/${task.id}/attachments`, { file: { name: 'a.txt', type: 'text/plain', data: 'bye' } });
  const file = path.join(attachments.UPLOAD_DIR, db.prepare('SELECT stored_name FROM attachments WHERE task_id = ?').get(task.id).stored_name);
  assert.ok(fs.existsSync(file));

  // Dani needs a second workspace, otherwise this would be deleting the account.
  await solo.post('/workspaces/new', { name: 'Dani Second' });
  await solo.post('/workspaces/switch', { user_id: userRow('dani@mail.example.org', 'Dani Solo').id });
  await solo.post('/settings/workspace/delete', { password: 'wrong-password' });
  assert.ok(userRow('dani@mail.example.org', 'Dani Solo'), 'the wrong password deletes nothing');

  await solo.post('/settings/workspace/delete', { password: 'testpass123' });
  assert.equal(n("SELECT COUNT(*) AS n FROM workspaces WHERE name = 'Dani Solo'"), 0);
  assert.equal(n('SELECT COUNT(*) AS n FROM tasks WHERE id = ?', task.id), 0);
  assert.equal(n('SELECT COUNT(*) AS n FROM attachments WHERE task_id = ?', task.id), 0);
  assert.ok(!fs.existsSync(file), 'the file is removed from disk');
  assert.ok(userRow('dani@mail.example.org', 'Dani Second'), 'their other workspace is untouched');
});

test('a workspace with other people in it cannot be deleted', async () => {
  const { founder } = await team('Eli', 'eli@mail.example.org', 'eli-mate@mail.example.org');
  await founder.post('/workspaces/new', { name: 'Eli Second' });
  await founder.post('/workspaces/switch', { user_id: userRow('eli@mail.example.org', 'Eli Co').id });
  await founder.post('/settings/workspace/delete', { password: 'testpass123' });
  assert.equal(n("SELECT COUNT(*) AS n FROM workspaces WHERE name = 'Eli Co'"), 1);
});

test('deleting an account needs the password and is blocked while you own a team', async () => {
  const { founder } = await team('Fika', 'fika@mail.example.org', 'fika-mate@mail.example.org');
  await founder.post('/settings/account/delete', { password: 'testpass123' });
  assert.ok(userRow('fika@mail.example.org', 'Fika Co'), 'still there');
  assert.match(await flashOf(founder), /Fika Co/);

  const lone = await t.client().signup('Gina', 'gina@mail.example.org', { workspace: 'Gina Co' });
  await lone.post('/settings/account/delete', { password: 'wrong-password' });
  assert.equal(n('SELECT COUNT(*) AS n FROM users WHERE email = ?', 'gina@mail.example.org'), 1);
});

test('deleting an account removes the person everywhere and the email can sign up again', async () => {
  const { founder, member } = await team('Hana', 'hana@mail.example.org', 'hana-mate@mail.example.org');
  await t.client().signup('Other', 'hana-other@mail.example.org', { workspace: 'Hana Other Co' });
  await member.post('/workspaces/join', { invite: inviteOf('Hana Other Co') });
  db.prepare('INSERT INTO password_resets (email, token_hash, created_at, expires_at) VALUES (?, ?, 1, 2)').run('hana-mate@mail.example.org', 'hash-hana');

  const res = await member.post('/settings/account/delete', { password: 'testpass123' });
  assert.equal(res.status, 302);
  assert.equal(n('SELECT COUNT(*) AS n FROM users WHERE email = ?', 'hana-mate@mail.example.org'), 0);
  assert.equal(n("SELECT COUNT(*) AS n FROM password_resets WHERE email = 'hana-mate@mail.example.org'"), 0);
  assert.equal((await member.get('/dashboard')).status, 302, 'they are logged out');
  assert.ok(userRow('hana@mail.example.org', 'Hana Co'), 'the team they left is still there');
  await t.client().signup('Hana Again', 'hana-mate@mail.example.org', { workspace: 'Fresh Start' });
});

test('deleting the account of someone alone in their only workspace deletes that workspace', async () => {
  await t.client().signup('Ivan', 'ivan@mail.example.org', { workspace: 'Ivan Solo' });
  const c = t.client();
  await c.login('ivan@mail.example.org');
  await c.post('/settings/account/delete', { password: 'testpass123' });
  assert.equal(n("SELECT COUNT(*) AS n FROM workspaces WHERE name = 'Ivan Solo'"), 0);
  assert.equal(n("SELECT COUNT(*) AS n FROM users WHERE email = 'ivan@mail.example.org'"), 0);
});

test('the shared demo account cannot leave, delete or hand over anything', async () => {
  seedDemo();
  const visitor = t.client();
  await visitor.refreshToken('/');
  await visitor.post('/demo');
  await visitor.refreshToken('/dashboard');
  const before = n('SELECT COUNT(*) AS n FROM users');
  const demoWorkspace = db.prepare("SELECT workspace_id FROM users WHERE email = 'aina@demo.test'").get().workspace_id;
  const mei = db.prepare("SELECT id FROM users WHERE email = 'mei@demo.test'").get();
  await visitor.post(`/team/${mei.id}/owner`);
  await visitor.post('/settings/leave');
  await visitor.post('/settings/workspace/delete', { password: 'anything-at-all' });
  await visitor.post('/settings/account/delete', { password: 'anything-at-all' });
  assert.equal(n('SELECT COUNT(*) AS n FROM users'), before);
  assert.equal(db.prepare("SELECT role FROM users WHERE email = 'aina@demo.test'").get().role, 'owner');
  assert.equal(n('SELECT COUNT(*) AS n FROM workspaces WHERE id = ?', demoWorkspace), 1);
});
