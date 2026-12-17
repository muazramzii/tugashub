// The guided tour is offered every time someone uses the demo button, and after signing up.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const t = boot({ DEMO_LOGIN: '1' });
before(() => t.start());
after(() => t.stop());
const { seedDemo } = require('../src/seed');

const OFFER = /<body[^>]*data-tour="offer"/;

test('the demo button offers the tour on the first dashboard load only', async () => {
  seedDemo();
  const visitor = t.client();
  await visitor.refreshToken('/');
  await visitor.post('/demo');
  const first = await visitor.get('/dashboard');
  assert.match(first.body_, OFFER);
  assert.match(first.body_, /<script src="\/js\/tour\.js" defer>/);
  assert.match(first.body_, /data-tour-start/, 'it can be replayed from the menu');
  assert.doesNotMatch((await visitor.get('/dashboard')).body_, OFFER);
});

test('a new account is offered the tour, a password login is not', async () => {
  const rita = t.client();
  await rita.refreshToken('/signup');
  await rita.post('/signup', { name: 'Tour Rita', email: 'tour@mail.example.org', password: 'testpass123', workspace: 'Tour Co' });
  assert.match((await rita.get('/dashboard')).body_, OFFER);

  const again = t.client();
  await again.refreshToken('/login');
  await again.post('/login', { email: 'tour@mail.example.org', password: 'testpass123' });
  assert.doesNotMatch((await again.get('/dashboard')).body_, OFFER);
});

test('signed-out pages do not load the tour', async () => {
  const stranger = t.client();
  assert.doesNotMatch((await stranger.get('/login')).body_, /tour\.js/);
  assert.equal((await stranger.get('/js/tour.js')).status, 200);
});
