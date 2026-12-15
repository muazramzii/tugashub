// File attachments on tasks.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { boot } = require('./helpers/boot');

const t = boot();
const { db } = t;
before(() => t.start());
after(() => t.stop());
const attachments = require('../src/services/attachments');

// A 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function setup(name, email) {
  const c = t.client();
  await c.signup(name, email, { workspace: `${name} Co` });
  const pid = await c.project('Files');
  await c.post(`/projects/${pid}/tasks`, { title: 'Has files' });
  const task = db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(pid);
  return { c, pid, task };
}
const rows = (taskId) => db.prepare('SELECT * FROM attachments WHERE task_id = ? ORDER BY id').all(taskId);
const onDisk = (a) => fs.existsSync(path.join(attachments.UPLOAD_DIR, a.stored_name));

test('uploading attaches a file, shows it on the task and counts on the card', async () => {
  const { c, pid, task } = await setup('Ula Upload', 'ula@test.test');
  const res = await c.upload(`/tasks/${task.id}/attachments`, { file: { name: 'notes.txt', type: 'text/plain', data: 'hello world' } });
  assert.equal(res.status, 302);
  const [a] = rows(task.id);
  assert.equal(a.filename, 'notes.txt');
  assert.equal(a.size, 11);
  assert.ok(onDisk(a));
  assert.match(a.stored_name, /^[0-9a-f]{32}\.txt$/, 'stored under a random name, not the user\'s');

  const page = await c.get(`/tasks/${task.id}`);
  assert.match(page.body_, /notes\.txt/);
  assert.match(page.body_, /Attachments <span class="muted">\(1\)/);
  assert.match((await c.get(`/projects/${pid}`)).body_, /title="Attachments"[^>]*>.*?1</s);
  assert.match(db.prepare("SELECT summary FROM activity WHERE action = 'attachment.added'").get().summary, /attached .notes\.txt. to/);
});

test('downloads are forced to attach, never sniffed, and sandboxed', async () => {
  const { c, task } = await setup('Dan Download', 'dan@test.test');
  await c.upload(`/tasks/${task.id}/attachments`, { file: { name: 'evil.html', type: 'text/html', data: '<script>alert(1)</script>' } });
  const [a] = rows(task.id);
  const res = await c.get(`/attachments/${a.id}`);
  assert.equal(res.status, 200);
  assert.equal(res.body_, '<script>alert(1)</script>');
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="evil\.html"/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
});

test('images show inline, SVG does not', async () => {
  const { c, task } = await setup('Ivo Image', 'ivo@test.test');
  await c.upload(`/tasks/${task.id}/attachments`, { file: { name: 'pixel.png', type: 'image/png', data: PNG } });
  await c.upload(`/tasks/${task.id}/attachments`, { file: { name: 'logo.svg', type: 'image/svg+xml', data: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' } });
  const [png, svg] = rows(task.id);

  let res = await c.get(`/attachments/${png.id}`);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('content-disposition'), 'inline');
  assert.deepEqual(res.buffer_, PNG);
  res = await c.get(`/attachments/${png.id}?download=1`);
  assert.match(res.headers.get('content-disposition'), /^attachment/);

  res = await c.get(`/attachments/${svg.id}`);
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.match(res.headers.get('content-disposition'), /^attachment/);
  const page = await c.get(`/tasks/${task.id}`);
  assert.match(page.body_, new RegExp(`<img src="/attachments/${png.id}"`));
  assert.doesNotMatch(page.body_, new RegExp(`<img src="/attachments/${svg.id}"`));
});

test('file names are cleaned and cannot escape the upload folder', async () => {
  assert.equal(attachments.cleanFilename('../../etc/passwd'), 'passwd');
  assert.equal(attachments.cleanFilename('..\\..\\windows\\system32\\evil.exe'), 'evil.exe');
  assert.equal(attachments.cleanFilename('  report <final>?.pdf '), 'report final.pdf');
  assert.equal(attachments.cleanFilename('.hidden'), 'hidden');
  assert.equal(attachments.cleanFilename(''), 'file');
  assert.ok(attachments.cleanFilename('a'.repeat(300) + '.pdf').length <= 120);
  assert.equal(attachments.fileFor('../x'), null);
  assert.equal(attachments.fileFor('..'), null);

  const { c, task } = await setup('Pat Path', 'pat@test.test');
  await c.upload(`/tasks/${task.id}/attachments`, { file: { name: '../../../../tmp/pwned.txt', data: 'x' } });
  const [a] = rows(task.id);
  assert.equal(a.filename, 'pwned.txt');
  assert.ok(onDisk(a));
  assert.equal(fs.existsSync('/tmp/pwned.txt'), false);
});

test('other workspaces cannot read, add to or delete attachments', async () => {
  const { c, task } = await setup('Owen Owner', 'owen@test.test');
  await c.upload(`/tasks/${task.id}/attachments`, { file: { name: 'private.txt', data: 'secret' } });
  const [a] = rows(task.id);

  const other = t.client();
  await other.signup('Eve Evil', 'eve@test.test', { workspace: 'Eve Co' });
  assert.equal((await other.get(`/attachments/${a.id}`)).status, 404);
  assert.equal((await other.post(`/attachments/${a.id}/delete`)).status, 404);
  assert.equal((await other.upload(`/tasks/${task.id}/attachments`, { file: { name: 'x.txt', data: 'x' } })).status, 404);
  assert.equal(rows(task.id).length, 1);

  const anon = t.client();
  assert.equal((await anon.get(`/attachments/${a.id}`)).headers.get('location'), '/login');
});

test('limits: 5 MB per file, 10 files per task, no empty files, and a workspace quota', async () => {
  const { c, task } = await setup('Lia Limits', 'lia@test.test');
  const flash = async () => (await c.get(`/tasks/${task.id}`)).body_.match(/flash-error[^>]*><div class="flash-inner">([^<]*)</)?.[1];

  await c.upload(`/tasks/${task.id}/attachments`, { file: { name: 'big.bin', data: Buffer.alloc(5 * 1024 * 1024 + 1) } });
  assert.match(await flash(), /too large/);
  await c.upload(`/tasks/${task.id}/attachments`, { file: { name: 'empty.txt', data: '' } });
  assert.match(await flash(), /empty/);
  await c.upload(`/tasks/${task.id}/attachments`, { fields: {} });
  assert.match(await flash(), /Choose a file/);
  assert.equal(rows(task.id).length, 0);

  for (let i = 0; i < 10; i++) await c.upload(`/tasks/${task.id}/attachments`, { file: { name: `f${i}.txt`, data: 'x' } });
  assert.equal(rows(task.id).length, 10);
  await c.upload(`/tasks/${task.id}/attachments`, { file: { name: 'eleventh.txt', data: 'x' } });
  assert.match(await flash(), /up to 10 attachments/);
  assert.equal(rows(task.id).length, 10);

  // Fill the 50 MB Free quota with rows, then try one more real upload.
  const second = db.prepare("INSERT INTO tasks (project_id, title) VALUES (?, 'Other')").run(task.project_id).lastInsertRowid;
  db.prepare("INSERT INTO attachments (task_id, filename, stored_name, size) VALUES (?, 'ballast.bin', 'ballast', ?)").run(second, 50 * 1024 * 1024);
  await c.upload(`/tasks/${task.id}/attachments`, { file: { name: 'over.txt', data: 'x' } });
  db.prepare('DELETE FROM attachments WHERE task_id = ? AND filename = ?').run(task.id, 'f9.txt'); // make room under the count limit
  await c.upload(`/tasks/${task.id}/attachments`, { file: { name: 'over.txt', data: 'x' } });
  assert.match(await flash(), /out of attachment storage \(50 MB on the Free plan\)/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM attachments WHERE filename = 'over.txt'").get().n, 0);
});

test('only the uploader or an admin can remove a file', async () => {
  const owner = t.client();
  await owner.signup('Rosa Root', 'rosa@test.test', { workspace: 'Rosa Co' });
  const invite = db.prepare("SELECT invite_code FROM workspaces WHERE name = 'Rosa Co'").get().invite_code;
  const pid = await owner.project('Shared');
  await owner.post(`/projects/${pid}/tasks`, { title: 'Team task' });
  const task = db.prepare('SELECT * FROM tasks WHERE project_id = ?').get(pid);

  const m1 = t.client();
  await m1.signup('Mo One', 'mo1@test.test', { invite });
  const m2 = t.client();
  await m2.signup('Mo Two', 'mo2@test.test', { invite });

  await m1.upload(`/tasks/${task.id}/attachments`, { file: { name: 'one.txt', data: '1' } });
  const [a] = rows(task.id);
  await m2.post(`/attachments/${a.id}/delete`);
  assert.equal(rows(task.id).length, 1, 'another member cannot delete it');
  assert.ok(onDisk(a));

  await m1.post(`/attachments/${a.id}/delete`);
  assert.equal(rows(task.id).length, 0, 'the uploader can');
  assert.equal(onDisk(a), false, 'and the file is gone from disk');

  await m2.upload(`/tasks/${task.id}/attachments`, { file: { name: 'two.txt', data: '2' } });
  const [b] = rows(task.id);
  await owner.post(`/attachments/${b.id}/delete`);
  assert.equal(rows(task.id).length, 0, 'the owner can remove anyone\'s');
});

test('deleting a task or project removes its files from disk', async () => {
  const { c, pid, task } = await setup('Dora Delete', 'dora@test.test');
  await c.post(`/tasks/${task.id}/subtasks`, { title: 'Sub' });
  const sub = db.prepare('SELECT * FROM tasks WHERE parent_id = ?').get(task.id);
  await c.upload(`/tasks/${task.id}/attachments`, { file: { name: 'parent.txt', data: 'p' } });
  await c.upload(`/tasks/${sub.id}/attachments`, { file: { name: 'child.txt', data: 'c' } });
  const files = [...rows(task.id), ...rows(sub.id)];
  assert.equal(files.length, 2);
  assert.ok(files.every(onDisk));

  await c.post(`/tasks/${task.id}/delete`);
  assert.ok(files.every((f) => !onDisk(f)), 'task and subtask files are deleted');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM attachments WHERE id IN (?, ?)').get(files[0].id, files[1].id).n, 0);

  await c.post(`/projects/${pid}/tasks`, { title: 'Another' });
  const other = db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY id DESC').get(pid);
  await c.upload(`/tasks/${other.id}/attachments`, { file: { name: 'proj.txt', data: 'x' } });
  const [pf] = rows(other.id);
  await c.post(`/projects/${pid}/delete`);
  assert.equal(onDisk(pf), false, 'project deletion cleans up too');
});

test('uploads are blocked without a login or CSRF token', async () => {
  const { c, task } = await setup('Cory Csrf', 'cory@test.test');
  c.token = 'wrong';
  const res = await c.upload(`/tasks/${task.id}/attachments`, { file: { name: 'x.txt', data: 'x' } });
  assert.equal(res.status, 403);
  assert.equal(rows(task.id).length, 0);
});
