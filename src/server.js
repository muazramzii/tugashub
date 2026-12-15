const http = require('http');
const { db } = require('./db');

// On a fresh deploy, SEED_DEMO=1 fills the empty database with the demo team
// so the live site has something to show. It never touches other data.
// DEMO_RESET_HOURS=24 also rebuilds the demo workspace at start-up and then every
// 24 hours, since anyone can edit the public demo. Real workspaces are left alone.
if (process.env.SEED_DEMO === '1' && !db.prepare('SELECT 1 FROM workspaces LIMIT 1').get()) {
  require('./seed').seedDemo();
}
const resetHours = Number(process.env.DEMO_RESET_HOURS);
if (process.env.SEED_DEMO === '1' && resetHours > 0) {
  const { resetDemo } = require('./seed');
  resetDemo();
  setInterval(() => {
    try { resetDemo(); console.log('Demo workspace reset.'); } catch (err) { console.error('Demo reset failed:', err.message); }
  }, resetHours * 3600 * 1000).unref();
}

const app = require('./app');
const { attachRealtime } = require('./realtime');

const PORT = Number(process.env.PORT) || 3000;

const server = http.createServer(app);
attachRealtime(server, app.sessionMiddleware);

server.listen(PORT, () => {
  console.log(`TugasHub running at http://localhost:${PORT}`);
});

// Hosts stop the app with SIGTERM on every redeploy. Close the database cleanly
// so the WAL file is checkpointed into app.db on the volume.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    server.close();
    db.close();
    process.exit(0);
  });
}
