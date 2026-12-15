// Email and web-push notifications, and the installable-app files.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { boot } = require('./helpers/boot');

const t = boot({ APP_URL: 'https://tugashub.example.org/', VAPID_PUBLIC_KEY: 'test-public', VAPID_PRIVATE_KEY: 'test-private' });
const { db } = t;
before(() => t.start());
after(() => t.stop());

const mailer = require('../src/mailer');
const push = require('../src/push');

let mails;
let pushes;
beforeEach(() => {
  mails = [];
  pushes = [];
  mailer.setTransport(async (m) => { mails.push(m); });
  push.setSender(async (sub, payload) => { pushes.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) }); });
});
const settle = () => new Promise((r) => setTimeout(r, 60));
const lastTask = (pid) => db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(pid);

/** A workspace with an owner and one member, on addresses that can receive mail. */
async function team(tag) {
  const owner = t.client();
  await owner.signup(`Olly ${tag}`, `olly-${tag}@mail.example.org`, { workspace: `Team ${tag}` });
  const invite = db.prepare('SELECT invite_code FROM workspaces WHERE name = ?').get(`Team ${tag}`).invite_code;
  const member = t.client();
  await member.signup(`Mia ${tag}`, `mia-${tag}@mail.example.org`, { invite });
  const mia = db.prepare('SELECT * FROM users WHERE email = ?').get(`mia-${tag}@mail.example.org`);
  const pid = await owner.project('Work');
  return { owner, member, mia, pid, tag };
}

// ---------------------------------------------------------------- email

test('assigning a task emails the assignee with a link', async () => {
  const { owner, mia, pid, tag } = await team('a1');
  await owner.post(`/projects/${pid}/tasks`, { title: 'Write the <b>report</b>', assignee_id: mia.id });
  await settle();
  assert.equal(mails.length, 1);
  const m = mails[0];
  assert.equal(m.to, `mia-${tag}@mail.example.org`);
  assert.match(m.subject, /Olly a1 assigned you .Write the <b>report<\/b>. \(Team a1\)/);
  assert.match(m.text, /Open it: https:\/\/tugashub\.example\.org\/notifications\/\d+/, 'APP_URL has its trailing slash trimmed');
  assert.match(m.html, /Write the &lt;b&gt;report&lt;\/b&gt;/, 'task titles are escaped in the HTML part');
  assert.doesNotMatch(m.html, /<b>report<\/b>/);
});

test('an @mention emails, but a plain comment does not', async () => {
  const { owner, member, mia, pid } = await team('m1');
  await owner.post(`/projects/${pid}/tasks`, { title: 'Discuss', assignee_id: mia.id });
  await settle();
  mails.length = 0;
  const task = lastTask(pid);

  await owner.post(`/tasks/${task.id}/comments`, { body: 'FYI, nothing to do' });
  await settle();
  assert.equal(mails.length, 0, 'comments stay in the bell');

  await owner.post(`/tasks/${task.id}/comments`, { body: 'Can you check this, @mia?' });
  await settle();
  assert.equal(mails.length, 1);
  assert.match(mails[0].subject, /mentioned you/);

  // Nobody is emailed about their own actions.
  mails.length = 0;
  await member.post(`/tasks/${task.id}/comments`, { body: 'Talking to myself @mia' });
  await settle();
  assert.equal(mails.length, 0);
});

test('turning email off stops it, for every workspace the person belongs to', async () => {
  const { owner, member, mia, pid } = await team('o1');
  await member.post('/workspaces/new', { name: 'Mia Side' });
  await member.post('/settings/notifications', {}); // checkbox unchecked: no email_notify field
  assert.deepEqual(db.prepare('SELECT email_notify FROM users WHERE email = ?').all(mia.email).map((r) => r.email_notify), [0, 0]);

  await owner.post(`/projects/${pid}/tasks`, { title: 'Quiet', assignee_id: mia.id });
  await settle();
  assert.equal(mails.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND kind = 'assigned'").get(mia.id).n, 1, 'the bell still gets it');

  await member.post('/settings/notifications', { email_notify: 'on' });
  await owner.post(`/projects/${pid}/tasks`, { title: 'Loud again', assignee_id: mia.id });
  await settle();
  assert.equal(mails.length, 1);
});

test('reserved demo addresses are never emailed, and a failing mail provider does not break the app', async () => {
  assert.equal(mailer.deliverable('aina@demo.test'), false);
  assert.equal(mailer.deliverable('x@host.invalid'), false);
  assert.equal(mailer.deliverable('real@gmail.com'), true);

  const { owner, mia, pid } = await team('f1');
  mailer.setTransport(async () => { throw new Error('provider is down'); });
  const logged = [];
  const orig = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    const res = await owner.post(`/projects/${pid}/tasks`, { title: 'Still created', assignee_id: mia.id });
    assert.equal(res.status, 302);
    await settle();
  } finally {
    console.error = orig;
  }
  assert.equal(lastTask(pid).title, 'Still created');
  assert.ok(logged.some((l) => /Could not send email: provider is down/.test(l)));
  assert.ok(!logged.some((l) => l.includes(mia.email)), 'addresses are not written to the log');
});

// ---------------------------------------------------------------- push

const ENDPOINT = (n) => `https://fcm.googleapis.com/fcm/send/test-${n}`;
const KEYS = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

test('subscribe validates the endpoint and only accepts real push services', async () => {
  const c = t.client();
  await c.signup('Pushy', 'pushy@mail.example.org', { workspace: 'Pushy Co' });
  const sub = (endpoint, keys = KEYS) => c.postJson('/push/subscribe', { endpoint, keys });

  assert.equal((await c.get('/push/public-key')).status, 200);
  assert.equal(JSON.parse((await c.get('/push/public-key')).body_).key, 'test-public');

  assert.equal((await sub(ENDPOINT(1))).status, 200);
  assert.equal((await sub('https://updates.push.services.mozilla.com/wpush/v2/abc')).status, 200);
  assert.equal((await sub('https://web.push.apple.com/QXYZ')).status, 200);
  assert.equal((await sub('https://wns2-par02p.notify.windows.com/w/?token=x')).status, 200);

  for (const bad of [
    'http://fcm.googleapis.com/x', // not https
    'https://127.0.0.1/hook', // internal address
    'https://localhost/hook',
    'http://169.254.169.254/latest/meta-data', // cloud metadata
    'https://fcm.googleapis.com.evil.example/x', // look-alike host
    'https://evil.example/fcm.googleapis.com',
    'https://fcm.googleapis.com:8443/x', // custom port
    'https://user:pw@fcm.googleapis.com/x', // credentials in the URL
    'not a url', '', 42, null,
  ]) {
    assert.equal((await sub(bad)).status, 400, `rejects ${bad}`);
  }
  assert.equal((await sub(ENDPOINT(2), { p256dh: '<script>', auth: KEYS.auth })).status, 400);
  assert.equal((await sub(ENDPOINT(2), {})).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = (SELECT id FROM users WHERE email = ?)').get('pushy@mail.example.org').n, 4);
});

test('subscribing needs a login and a CSRF token, and is capped per person', async () => {
  const anon = t.client();
  await anon.refreshToken('/login');
  const res = await anon.postJson('/push/subscribe', { endpoint: ENDPOINT('anon'), keys: KEYS });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/login');

  const c = t.client();
  await c.signup('Capped', 'capped@mail.example.org', { workspace: 'Capped Co' });
  c.token = 'wrong';
  assert.equal((await c.postJson('/push/subscribe', { endpoint: ENDPOINT('csrf'), keys: KEYS })).status, 403);
  await c.refreshToken('/dashboard');
  for (let i = 0; i < 10; i++) assert.equal((await c.postJson('/push/subscribe', { endpoint: ENDPOINT(`cap${i}`), keys: KEYS })).status, 200);
  assert.equal((await c.postJson('/push/subscribe', { endpoint: ENDPOINT('cap-extra'), keys: KEYS })).status, 400);
  // Re-subscribing a known browser still works at the cap.
  assert.equal((await c.postJson('/push/subscribe', { endpoint: ENDPOINT('cap0'), keys: KEYS })).status, 200);
});

test('a notification is pushed to the person\'s browsers, across workspaces', async () => {
  const { owner, member, mia, pid } = await team('p1');
  await member.postJson('/push/subscribe', { endpoint: ENDPOINT('mia-phone'), keys: KEYS });
  await member.post('/workspaces/new', { name: 'Mia Elsewhere' }); // the subscription belongs to the person, not one workspace

  await owner.post(`/projects/${pid}/tasks`, { title: 'Ping', assignee_id: mia.id });
  await settle();
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].endpoint, ENDPOINT('mia-phone'));
  assert.equal(pushes[0].payload.title, 'Team p1', 'the title says which workspace it came from');
  assert.match(pushes[0].payload.body, /assigned you .Ping./);
  assert.match(pushes[0].payload.url, /^\/notifications\/\d+$/);

  // Comments are pushed too (they are not emailed).
  pushes.length = 0;
  await owner.post(`/tasks/${lastTask(pid).id}/comments`, { body: 'Any news?' });
  await settle();
  assert.equal(pushes.length, 1);
});

test('expired subscriptions are removed, and people can unsubscribe their own only', async () => {
  const { owner, member, mia, pid } = await team('e1');
  await member.postJson('/push/subscribe', { endpoint: ENDPOINT('gone'), keys: KEYS });
  push.setSender(async () => { const e = new Error('gone'); e.statusCode = 410; throw e; });
  await owner.post(`/projects/${pid}/tasks`, { title: 'Expire', assignee_id: mia.id });
  await settle();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint = ?').get(ENDPOINT('gone')).n, 0);

  await member.postJson('/push/subscribe', { endpoint: ENDPOINT('keep'), keys: KEYS });
  await owner.postJson('/push/unsubscribe', { endpoint: ENDPOINT('keep') });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint = ?').get(ENDPOINT('keep')).n, 1, 'someone else cannot remove it');
  await member.postJson('/push/unsubscribe', { endpoint: ENDPOINT('keep') });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint = ?').get(ENDPOINT('keep')).n, 0);
});

test('push is off without VAPID keys', async () => {
  const saved = [process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY];
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  try {
    const c = t.client();
    await c.signup('Nokeys', 'nokeys@mail.example.org', { workspace: 'Nokeys Co' });
    assert.equal((await c.get('/push/public-key')).status, 404);
    assert.equal((await c.postJson('/push/subscribe', { endpoint: ENDPOINT('x'), keys: KEYS })).status, 404);
    assert.doesNotMatch((await c.get('/settings')).body_, /data-push/);
  } finally {
    [process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY] = saved;
  }
});

test('settings shows the notification options', async () => {
  const c = t.client();
  await c.signup('Settings Sam', 'sam@mail.example.org', { workspace: 'Sam Co' });
  const page = await c.get('/settings');
  assert.match(page.body_, /Email me when a task is assigned/);
  assert.match(page.body_, /<input type="checkbox" name="email_notify" value="on" checked>/);
  assert.match(page.body_, /data-push/);
});

// ---------------------------------------------------------------- installable app

test('the web app manifest and icons are served and consistent', async () => {
  const c = t.client();
  const res = await c.get('/manifest.webmanifest');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  const m = JSON.parse(res.body_);
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, '/dashboard');
  assert.match(m.theme_color, /^#[0-9a-f]{6}$/i);
  const sizes = m.icons.map((i) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  for (const icon of m.icons) {
    const file = path.join(__dirname, '..', 'public', icon.src);
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG', `${icon.src} is a PNG`);
    const [w, h] = icon.sizes.split('x').map(Number);
    assert.equal(bytes.readUInt32BE(16), w);
    assert.equal(bytes.readUInt32BE(20), h);
    assert.equal((await c.get(icon.src)).status, 200);
  }
});

test('pages link the manifest, and the service worker is served fresh from the root', async () => {
  const c = t.client();
  const home = await c.get('/');
  assert.match(home.body_, /<link rel="manifest" href="\/manifest\.webmanifest">/);
  assert.match(home.body_, /<meta name="theme-color"/);
  assert.match(home.body_, /apple-touch-icon/);
  assert.match(home.body_, /\/js\/pwa\.js/);

  const sw = await c.get('/sw.js');
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get('content-type'), /javascript/);
  assert.equal(sw.headers.get('cache-control'), 'no-cache');
  assert.match(sw.body_, /addEventListener\('push'/);
  assert.match(sw.body_, /addEventListener\('notificationclick'/);
  // It must not cache pages, APIs, uploads or the socket: only static files and the offline page.
  assert.match(sw.body_, /const STATIC_PATH = \/\^\\\/\(css\|js\|icons\)\\\//);
  assert.doesNotMatch(sw.body_, /cache\.put\(req[^)]*\)[^;]*navigate/);

  const offline = await c.get('/offline.html');
  assert.equal(offline.status, 200);
  assert.match(offline.body_, /You are offline/);
});

test('every file the service worker precaches exists', async () => {
  const sw = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  const list = sw.match(/const PRECACHE = \[([^\]]+)\]/)[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1));
  assert.ok(list.length >= 5);
  for (const url of list) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', url)), `${url} exists`);
  }
});
