// The service worker's caching rules, run against a fake cache and network.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ORIGIN = 'https://app.example.test';
const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');

// Every file starts out cached as "old". `network` is what the server has now.
async function load(pathname, network) {
  const handlers = {};
  const stored = new Map([[ORIGIN + pathname, { ok: true, body: 'old', clone() { return this; } }]]);
  const cache = {
    match: async (req) => stored.get(req.url),
    put: async (req, res) => { stored.set(req.url, res); },
  };
  vm.runInNewContext(source, {
    URL,
    self: { location: { origin: ORIGIN }, addEventListener: (name, fn) => { handlers[name] = fn; } },
    caches: { open: async () => cache },
    fetch: async () => {
      if (network === null) throw new TypeError('offline');
      return { ok: true, body: network, clone() { return this; } };
    },
  });
  let answer;
  handlers.fetch({
    request: { method: 'GET', mode: 'no-cors', url: ORIGIN + pathname },
    respondWith: (p) => { answer = p; },
  });
  return (await answer).body;
}

test('CSS and JS come from the network, so they match the page after a deploy', async () => {
  assert.equal(await load('/css/style.css', 'new'), 'new');
  assert.equal(await load('/js/tour.js', 'new'), 'new');
});

test('CSS and JS fall back to the cached copy when offline', async () => {
  assert.equal(await load('/css/style.css', null), 'old');
  assert.equal(await load('/js/app.js', null), 'old');
});

test('icons are served from the cache at once', async () => {
  assert.equal(await load('/icons/icon-192.png', 'new'), 'old');
  assert.equal(await load('/favicon.svg', 'new'), 'old');
});
