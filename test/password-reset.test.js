// "Forgot password": an emailed, single-use link that sets a new password.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { boot } = require('./helpers/boot');

// With Railway's variable set, the visitor's address comes from X-Real-IP, so each test can be its own visitor.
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

const settle = () => new Promise((r) => setTimeout(r, 40)); // mail goes out just after the reply

async function ask(email, ip) {
  const c = t.client();
  await c.refreshToken('/forgot');
  const res = await c.req('/forgot', { method: 'POST', form: { email }, headers: { 'x-real-ip': ip } });
  await settle();
  return res;
}

async function loginStatus(email, password, ip = '198.51.100.99') {
  const c = t.client();
  await c.refreshToken('/login');
  return (await c.req('/login', { method: 'POST', form: { email, password }, headers: { 'x-real-ip': ip } })).status;
}

const linkIn = (mail) => mail.text.match(/\/reset\/[\w-]+/)[0];

test('without email set up, the pages and the link are not there', async () => {
  mailer.setTransport(null);
  try {
    assert.doesNotMatch((await t.client().get('/login')).body_, /Forgot password/);
    assert.equal((await t.client().get('/forgot')).status, 404);
    const c = t.client();
    await c.refreshToken('/login');
    assert.equal((await c.post('/forgot', { email: 'a@mail.example.org' })).status, 404);
  } finally {
    mailer.setTransport(async (m) => { mails.push(m); });
  }
});

test('the login page links to it', async () => {
  assert.match((await t.client().get('/login')).body_, /href="\/forgot"/);
  assert.equal((await t.client().get('/forgot')).status, 200);
});

test('an account gets a link; an unknown email gets the same answer and no mail', async () => {
  await t.client().signup('Wati', 'wati@mail.example.org', { workspace: 'Wati Co' });
  mails.length = 0;
  const known = await ask('Wati@mail.example.org', '203.0.113.11');
  const unknown = await ask('nobody@mail.example.org', '203.0.113.12');
  assert.equal(known.status, 200);
  assert.equal(unknown.status, 200);
  const page = (res) => res.body_.replace(/name="_csrf" value="[^"]+"/, '');
  assert.equal(page(known), page(unknown));
  assert.match(known.body_, /If an account exists/);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'wati@mail.example.org');
  assert.match(mails[0].text, /\/reset\/[\w-]+/);
  assert.match(mails[0].text, /1 hour/);
});

test('the link sets a new password in every workspace, once', async () => {
  const owner = await t.client().signup('Lina', 'lina@mail.example.org', { workspace: 'Lina Co' });
  await t.client().signup('Other', 'other@mail.example.org', { workspace: 'Other Co' });
  // Lina also belongs to a second workspace.
  const inviteCode = t.db.prepare('SELECT invite_code FROM workspaces WHERE name = ?').get('Other Co').invite_code;
  await owner.post('/workspaces/join', { invite: inviteCode });
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM users WHERE email = ?').get('lina@mail.example.org').n, 2);

  mails.length = 0;
  await ask('lina@mail.example.org', '203.0.113.13');
  const link = linkIn(mails[0]);
  assert.ok(!t.db.prepare('SELECT * FROM password_resets').all().some((r) => link.includes(r.token_hash)), 'only a hash is stored');

  const page = t.client();
  assert.equal((await page.refreshToken(link)).status, 200);
  assert.equal((await page.post(link, { password: 'short', confirm: 'short' })).status, 400);
  assert.equal((await page.post(link, { password: 'brand-new-pass', confirm: 'different-pass' })).status, 400);
  assert.equal((await page.get(link)).status, 200, 'the link survives a typo');

  mails.length = 0;
  const done = await page.post(link, { password: 'brand-new-pass', confirm: 'brand-new-pass' });
  assert.equal(done.status, 302);
  assert.equal(done.headers.get('location'), '/login');
  assert.equal(await loginStatus('lina@mail.example.org', 'testpass123'), 401, 'the old password is gone');
  assert.equal(await loginStatus('lina@mail.example.org', 'brand-new-pass'), 302);
  assert.equal(new Set(t.db.prepare('SELECT password_hash FROM users WHERE email = ?').all('lina@mail.example.org').map((r) => r.password_hash)).size, 1);

  await settle();
  assert.equal(mails.length, 1, 'she is told that it changed');
  assert.match(mails[0].subject, /changed/i);

  assert.equal((await t.client().get(link)).status, 400, 'a used link does not work again');
});

test('an expired link does not work', async () => {
  await t.client().signup('Joko', 'joko@mail.example.org', { workspace: 'Joko Co' });
  mails.length = 0;
  await ask('joko@mail.example.org', '203.0.113.14');
  const link = linkIn(mails[0]);
  t.db.prepare('UPDATE password_resets SET expires_at = ?').run(Date.now() - 1000);
  const c = t.client();
  assert.equal((await c.get(link)).status, 400);
  await c.refreshToken('/forgot');
  assert.equal((await c.post(link, { password: 'brand-new-pass', confirm: 'brand-new-pass' })).status, 400);
  assert.equal(await loginStatus('joko@mail.example.org', 'testpass123'), 302);
});

test('asking again too soon sends nothing; asking later replaces the old link', async () => {
  await t.client().signup('Dewi', 'dewi@mail.example.org', { workspace: 'Dewi Co' });
  mails.length = 0;
  await ask('dewi@mail.example.org', '203.0.113.15');
  await ask('dewi@mail.example.org', '203.0.113.16');
  assert.equal(mails.length, 1, 'a second mail within five minutes is not sent');
  const first = linkIn(mails[0]);

  t.db.prepare('UPDATE password_resets SET created_at = ?').run(Date.now() - 10 * 60 * 1000);
  await ask('dewi@mail.example.org', '203.0.113.17');
  assert.equal(mails.length, 2);
  assert.equal((await t.client().get(first)).status, 400, 'the earlier link is replaced');
  assert.equal((await t.client().get(linkIn(mails[1]))).status, 200);
});

test('one address can only ask five times in fifteen minutes', async () => {
  for (let i = 0; i < 5; i += 1) assert.equal((await ask(`nobody${i}@mail.example.org`, '203.0.113.20')).status, 200);
  const blocked = await ask('nobody9@mail.example.org', '203.0.113.20');
  assert.equal(blocked.status, 429);
  assert.match(blocked.body_, /Too many requests/);
});

test('the reset page is not cached and sends no referrer', async () => {
  await t.client().signup('Hadi', 'hadi@mail.example.org', { workspace: 'Hadi Co' });
  mails.length = 0;
  await ask('hadi@mail.example.org', '203.0.113.21');
  const res = await t.client().get(linkIn(mails[0]));
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
});
