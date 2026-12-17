// Changing the password, or asking to, logs the person out everywhere else.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { boot } = require('./helpers/boot');

const t = boot({ RAILWAY_ENVIRONMENT_NAME: 'test' });
const mailer = require('../src/mailer');
const mails = [];
before(async () => {
  mailer.setTransport(async (m) => { mails.push(m); });
  await t.start();
});
after(async () => {
  mailer.setTransport(null);
  await t.stop();
});

const signedIn = async (c) => (await c.get('/dashboard')).status === 200;
const cookieOf = (c) => [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; ');

test('a password change logs out the other devices but not this one', async () => {
  const laptop = await t.client().signup('Nur', 'nur@mail.example.org', { workspace: 'Nur Co' });
  const phone = await t.client().login('nur@mail.example.org');
  assert.ok(await signedIn(laptop));
  assert.ok(await signedIn(phone));

  await laptop.post('/settings/password', { current: 'testpass123', next: 'brand-new-pass' });
  assert.ok(await signedIn(laptop), 'the device that changed it stays in');
  const phoneAfter = await phone.get('/dashboard');
  assert.equal(phoneAfter.status, 302);
  assert.equal(phoneAfter.headers.get('location'), '/login');
  assert.ok(!(await signedIn(phone)));
});

test('"log out other devices" does the same without a new password', async () => {
  const laptop = await t.client().signup('Omar', 'omar@mail.example.org', { workspace: 'Omar Co' });
  const phone = await t.client().login('omar@mail.example.org');
  await laptop.post('/settings/sessions/revoke');
  assert.ok(await signedIn(laptop));
  assert.ok(!(await signedIn(phone)));
  assert.ok((await t.client().login('omar@mail.example.org')), 'logging in again works');
});

test('a password reset by email logs out a thief who is already in', async () => {
  const owner = await t.client().signup('Pia', 'pia@mail.example.org', { workspace: 'Pia Co' });
  const c = t.client();
  await c.refreshToken('/forgot');
  mails.length = 0;
  await c.req('/forgot', { method: 'POST', form: { email: 'pia@mail.example.org' }, headers: { 'x-real-ip': '203.0.113.50' } });
  await new Promise((r) => setTimeout(r, 40));
  const link = mails[0].text.match(/\/reset\/[\w-]+/)[0];
  await c.refreshToken(link);
  await c.post(link, { password: 'recovered-pass', confirm: 'recovered-pass' });
  assert.ok(!(await signedIn(owner)), 'the old session is gone');
});

test('joining another workspace does not log anyone out', async () => {
  const quin = await t.client().signup('Quin', 'quin@mail.example.org', { workspace: 'Quin Co' });
  await quin.post('/settings/sessions/revoke'); // versions are now above zero
  await t.client().signup('Rafi', 'rafi@mail.example.org', { workspace: 'Rafi Co' });
  const code = t.db.prepare('SELECT invite_code FROM workspaces WHERE name = ?').get('Rafi Co').invite_code;
  await quin.post('/workspaces/join', { invite: code });
  assert.ok(await signedIn(quin));
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM users WHERE email = ?').get('quin@mail.example.org').n, 2);
});

test('the demo account is never logged out for everyone by one visitor', async () => {
  const { seedDemo } = require('../src/seed');
  seedDemo();
  const before = t.db.prepare('SELECT MAX(session_version) AS v FROM users WHERE email = ?').get('aina@demo.test').v;
  const account = require('../src/services/account');
  account.bumpSessions('aina@demo.test');
  assert.equal(t.db.prepare('SELECT MAX(session_version) AS v FROM users WHERE email = ?').get('aina@demo.test').v, before);
});

test('open sockets of the other devices are cut, and a stale session cannot open new ones', async () => {
  const laptop = await t.client().signup('Sari', 'sari@mail.example.org', { workspace: 'Sari Co' });
  const phone = await t.client().login('sari@mail.example.org');
  const socket = connect(t.base, { extraHeaders: { cookie: cookieOf(phone) }, reconnection: false, transports: ['websocket'] });
  await new Promise((resolve, reject) => { socket.on('connect', resolve); socket.on('connect_error', reject); });
  const closed = new Promise((r) => socket.on('disconnect', r));
  await laptop.post('/settings/sessions/revoke');
  await closed;

  const again = connect(t.base, { extraHeaders: { cookie: cookieOf(phone) }, reconnection: false, transports: ['websocket'] });
  const error = await new Promise((resolve) => { again.on('connect_error', resolve); again.on('connect', () => resolve(null)); });
  assert.ok(error, 'the old cookie is refused');
  again.close();
  socket.close();
});
