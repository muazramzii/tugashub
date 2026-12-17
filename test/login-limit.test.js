// Guessing passwords on the login form is slowed down.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

// With Railway's variable set, the visitor's address comes from X-Real-IP.
const t = boot({ RAILWAY_ENVIRONMENT_NAME: 'test' });
before(() => t.start());
after(() => t.stop());
const limit = require('../src/services/login-limit');

async function visitor(ip) {
  const c = t.client();
  await c.refreshToken('/login');
  c.tryLogin = (email, password) => c.req('/login', {
    method: 'POST', form: { email, password }, headers: { 'x-real-ip': ip },
  });
  return c;
}

async function account(name, email) {
  await t.client().signup(name, email, { workspace: `${name} Co` });
}

test('five wrong passwords block that address, even with the right password', async () => {
  await account('Ali', 'ali@mail.example.org');
  const guesser = await visitor('203.0.113.1');
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await guesser.tryLogin('ali@mail.example.org', 'wrong-guess')).status, 401);
  }
  const blocked = await guesser.tryLogin('ALI@mail.example.org', 'testpass123');
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.match(blocked.body_, /Too many failed attempts\. Try again in 15 minutes\./);

  // The owner, somewhere else, is not locked out.
  const owner = await visitor('198.51.100.7');
  assert.equal((await owner.tryLogin('ali@mail.example.org', 'testpass123')).status, 302);
});

test('a successful login clears the count', async () => {
  await account('Siti', 'siti@mail.example.org');
  for (let round = 0; round < 2; round += 1) {
    const c = await visitor('203.0.113.2');
    for (let i = 0; i < 4; i += 1) await c.tryLogin('siti@mail.example.org', 'wrong-guess');
    assert.equal((await c.tryLogin('siti@mail.example.org', 'testpass123')).status, 302);
  }
});

test('one address trying many emails is blocked too', async () => {
  const sprayer = await visitor('203.0.113.3');
  for (let i = 0; i < 30; i += 1) {
    assert.equal((await sprayer.tryLogin(`nobody${i}@mail.example.org`, 'wrong-guess')).status, 401);
  }
  assert.equal((await sprayer.tryLogin('someone-else@mail.example.org', 'wrong-guess')).status, 429);
});

test('the block ends after fifteen minutes', () => {
  const start = 1_000_000;
  for (let i = 0; i < 5; i += 1) limit.recordFailure('203.0.113.4', 'a@b.co', start);
  assert.equal(limit.retryAfter('203.0.113.4', 'a@b.co', start), 900);
  assert.equal(limit.retryAfter('203.0.113.4', 'a@b.co', start + 15 * 60 * 1000), 0);
});
