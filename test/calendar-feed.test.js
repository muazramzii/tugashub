// A private .ics link that puts a person's due dates in their own calendar app.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const t = boot({ DEMO_LOGIN: '1' });
const { db } = t;
before(() => t.start());
after(() => t.stop());
const ics = require('../src/services/ics');
const { seedDemo } = require('../src/seed');

const urlOn = (page) => page.body_.match(/id="calendar-url" readonly value="([^"]+)"/)[1];
const feedPath = (url) => new URL(url).pathname;
const unfold = (text) => text.replace(/\r\n /g, '');
const eventsOf = (text) => unfold(text).split('BEGIN:VEVENT').slice(1);

test('text is escaped, long lines are folded by bytes, dates are all-day', () => {
  assert.equal(ics.escapeText('a, b; c\\d\r\nnext\nline'), 'a\\, b\; c\\\\d\\nnext\\nline');
  assert.equal(ics.escapeText('bell\u0007char'), 'bellchar');
  const folded = ics.fold(`SUMMARY:${'é'.repeat(100)}`);
  for (const line of folded.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, 'no line is longer than 75 bytes');
  assert.equal(folded.replace(/\r\n /g, ''), `SUMMARY:${'é'.repeat(100)}`, 'folding loses nothing and never splits a character');
  assert.equal(ics.dateValue('2026-12-31'), '20261231');
  assert.equal(ics.nextDay('2026-12-31'), '20270101');
  assert.equal(ics.nextDay('2028-02-28'), '20280229');
});

test('a calendar has the required parts and CRLF line ends', () => {
  const text = ics.calendar({
    name: 'Work', now: new Date('2026-12-18T10:20:30Z'),
    events: [{ uid: 'task-1@tugashub', date: '2026-12-20', summary: 'Hello', description: 'Line', url: 'https://x.test/tasks/1' }],
  });
  assert.ok(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(text.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(text), 'every line ends with CRLF');
  assert.match(text, /PRODID:-\/\/TugasHub\/\/Tasks\/\/EN/);
  assert.match(text, /X-WR-CALNAME:Work/);
  assert.match(text, /DTSTAMP:20261218T102030Z/);
  assert.match(text, /DTSTART;VALUE=DATE:20261220\r\nDTEND;VALUE=DATE:20261221/);
  assert.match(text, /UID:task-1@tugashub/);
  assert.match(text, /TRANSP:TRANSPARENT/);
});

test('the feed lists the open tasks assigned to the person, and nothing else', async () => {
  const me = await t.client().signup('Farah', 'farah@mail.example.org', { workspace: 'Farah Co' });
  const mate = await t.client().signup('Farah Mate', 'farah-mate@mail.example.org', { invite: db.prepare("SELECT invite_code FROM workspaces WHERE name = 'Farah Co'").get().invite_code });
  const myId = db.prepare("SELECT id FROM users WHERE email = 'farah@mail.example.org'").get().id;
  const mateId = db.prepare("SELECT id FROM users WHERE email = 'farah-mate@mail.example.org'").get().id;

  const pid = await me.project('Launch');
  const old = await me.project('Archived one');
  const add = (project, fields) => me.post(`/projects/${project}/tasks`, fields);
  await add(pid, { title: 'Write, review; send', assignee_id: myId, due_date: '2026-12-24', priority: 'high', description: 'Check the numbers.\nThen send.' });
  await add(pid, { title: 'No due date', assignee_id: myId });
  await add(pid, { title: 'Done already', assignee_id: myId, due_date: '2026-12-20', status: 'done' });
  await add(pid, { title: 'Theirs', assignee_id: mateId, due_date: '2026-12-21' });
  await add(pid, { title: 'Unassigned', due_date: '2026-12-22' });
  await add(old, { title: 'In an archived project', assignee_id: myId, due_date: '2026-12-23' });
  await me.post(`/projects/${old}/archive`);
  await add(pid, { title: `Ünïcode ${'long '.repeat(30)}`, assignee_id: myId, due_date: '2026-12-31' });

  assert.doesNotMatch((await me.get('/settings')).body_, /id="calendar-url"/, 'no link until one is made');
  await me.post('/settings/calendar');
  const url = urlOn(await me.get('/settings'));
  assert.match(url, /\/calendar\/feed\/[\w-]{20,}\.ics$/);

  // A calendar app has no login: a fresh client with no cookies must get it.
  const res = await t.client().get(feedPath(url));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/calendar; charset=utf-8/);
  const events = eventsOf(res.body_);
  const summaries = events.map((e) => e.match(/SUMMARY:(.*)/)[1]);
  assert.equal(summaries.length, 2);
  assert.ok(summaries.includes('Write\\, review\; send'));
  assert.ok(summaries.some((s) => s.startsWith('Ünïcode long')));
  const first = events.find((e) => e.includes('Write\\, review'));
  assert.match(first, /DTSTART;VALUE=DATE:20261224/);
  assert.match(first, /DTEND;VALUE=DATE:20261225/);
  assert.match(first, /DESCRIPTION:.*Check the numbers\.\\nThen send\./);
  assert.match(first, /Project: Launch/);
  assert.match(first, /Priority: High/);
  assert.match(first, /URL:http:\/\/localhost:\d+\/tasks\/\d+/);
  for (const line of res.body_.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75);
  assert.ok(mate, 'the other member exists');
});

test('a wrong or malformed link is a plain 404', async () => {
  assert.equal((await t.client().get('/calendar/feed/not-a-real-token-at-all-0000.ics')).status, 404);
  assert.equal((await t.client().get('/calendar/feed/x.ics')).status, 404);
  assert.equal((await t.client().get('/calendar/feed/..%2F..%2Fetc.ics')).status, 404);
});

test('making a new link kills the old one; turning it off kills the feed', async () => {
  const c = await t.client().signup('Gani', 'gani@mail.example.org', { workspace: 'Gani Co' });
  await c.post('/settings/calendar');
  const first = feedPath(urlOn(await c.get('/settings')));
  assert.equal((await t.client().get(first)).status, 200);

  await c.post('/settings/calendar');
  const second = feedPath(urlOn(await c.get('/settings')));
  assert.notEqual(first, second);
  assert.equal((await t.client().get(first)).status, 404);
  assert.equal((await t.client().get(second)).status, 200);

  await c.post('/settings/calendar/delete');
  assert.equal((await t.client().get(second)).status, 404);
  assert.doesNotMatch((await c.get('/settings')).body_, /id="calendar-url"/);
});

test('the link stops working when the person leaves the account', async () => {
  const c = await t.client().signup('Hasan', 'hasan@mail.example.org', { workspace: 'Hasan Co' });
  await c.post('/settings/calendar');
  const path = feedPath(urlOn(await c.get('/settings')));
  assert.equal((await t.client().get(path)).status, 200);
  await c.post('/settings/account/delete', { password: 'testpass123' });
  assert.equal((await t.client().get(path)).status, 404);
});

test('the shared demo account cannot make a link', async () => {
  seedDemo();
  const visitor = t.client();
  await visitor.refreshToken('/');
  await visitor.post('/demo');
  await visitor.refreshToken('/dashboard');
  await visitor.post('/settings/calendar');
  assert.equal(db.prepare("SELECT calendar_token FROM users WHERE email = 'aina@demo.test'").get().calendar_token, null);
});
