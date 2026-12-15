// Light / dark / system colour theme: the toggle is on every page and the script and palette ship with it.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot } = require('./helpers/boot');

const t = boot({ DEMO_LOGIN: '1' });
before(() => t.start());
after(() => t.stop());
require('../src/seed').seedDemo();

const pub = (...p) => fs.readFileSync(path.join(__dirname, '..', 'public', ...p), 'utf8');

test('the theme toggle is on the landing page, the login page and the signed-in app', async () => {
  const visitor = t.client();
  for (const page of ['/', '/login']) {
    const res = await visitor.get(page);
    assert.match(res.body_, /<script src="\/js\/theme\.js"><\/script>/, `${page} loads theme.js`);
  }
  assert.match((await visitor.get('/')).body_, /data-theme-toggle/, 'landing page has the toggle');

  await visitor.refreshToken('/');
  await visitor.post('/demo');
  const dash = await visitor.get('/dashboard');
  assert.match(dash.body_, /data-theme-toggle/, 'app top bar has the toggle');
  // The script comes before the stylesheet, so the right theme is set before first paint.
  assert.ok(dash.body_.indexOf('/js/theme.js') < dash.body_.indexOf('/css/style.css'));
});

test('theme.js is served and the dark palette follows data-theme', async () => {
  const res = await t.client().get('/js/theme.js');
  assert.equal(res.status, 200);
  const js = pub('js', 'theme.js');
  for (const mode of ['system', 'light', 'dark']) assert.ok(js.includes(`'${mode}'`), `handles ${mode}`);
  const css = pub('css', 'style.css');
  assert.match(css, /:root\[data-theme="dark"\]\s*\{/, 'dark palette is keyed on data-theme');
  assert.ok(!/@media \(prefers-color-scheme: dark\)/.test(css), 'no second, OS-only dark palette that would ignore the choice');
});

test('the service worker caches theme.js under a new version so old visitors get the new CSS', () => {
  const sw = pub('sw.js');
  assert.ok(sw.includes('/js/theme.js'));
  assert.ok(!sw.includes("VERSION = 'v1'"));
});
