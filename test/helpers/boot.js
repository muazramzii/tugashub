// Boots the real app against a throwaway database for one test file.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

function boot(extraEnv = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tugashub-test-'));
  process.env.DB_PATH = path.join(tmp, 'test.db');
  process.env.SESSION_SECRET = 'test-secret';
  Object.assign(process.env, extraEnv);

  const app = require('../../src/app');
  const { db } = require('../../src/db');
  const { attachRealtime } = require('../../src/realtime');
  const { Client } = require('./client');

  const ctx = { app, db, tmp, base: '', server: null, io: null };
  ctx.client = () => new Client(() => ctx.base);
  ctx.start = async () => {
    ctx.server = http.createServer(app);
    ctx.io = attachRealtime(ctx.server, app.sessionMiddleware);
    ctx.server.listen(0);
    await new Promise((r) => ctx.server.once('listening', r));
    ctx.base = `http://localhost:${ctx.server.address().port}`;
  };
  ctx.stop = async () => {
    await new Promise((r) => ctx.io.close(r));
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  return ctx;
}

module.exports = { boot };
