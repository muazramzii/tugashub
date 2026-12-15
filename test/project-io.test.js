// Project export and import (JSON).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const t = boot();
const { db } = t;
before(() => t.start());
after(() => t.stop());

const lastTask = (projectId) => db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(projectId);
const file = (obj, name = 'export.json') => ({ name, type: 'application/json', data: typeof obj === 'string' ? obj : JSON.stringify(obj) });

async function seedProject(c, name = 'Source') {
  const bug = db.prepare("SELECT id FROM labels WHERE name = 'Bug' AND workspace_id = (SELECT workspace_id FROM users WHERE email = ?)").get(c.email).id;
  const pid = await c.project(name);
  await c.post(`/projects/${pid}/edit`, { name, description: 'Round trip', color: '#2457a6' });
  await c.post(`/projects/${pid}/tasks`, { title: 'Parent task', description: 'Has parts', priority: 'high', due_date: '2099-03-01', labels: bug, recurrence: 'weekly', status: 'doing' });
  const parent = lastTask(pid);
  db.prepare("INSERT INTO checklist_items (task_id, text, done, position) VALUES (?, 'Step one', 1, 0), (?, 'Step two', 0, 1)").run(parent.id, parent.id);
  await c.post(`/tasks/${parent.id}/subtasks`, { title: 'Child' });
  const child = lastTask(pid);
  await c.post(`/tasks/${child.id}/subtasks`, { title: 'Grandchild' });
  await c.post(`/projects/${pid}/tasks`, { title: 'Finished', status: 'done' });
  return { pid, parent, child };
}

test('exporting gives a downloadable JSON file with tasks, subtasks, checklists and labels', async () => {
  const c = t.client();
  await c.signup('Eve Export', 'eve@test.test', { workspace: 'Eve Co' });
  c.email = 'eve@test.test';
  const { pid } = await seedProject(c);

  const res = await c.get(`/projects/${pid}/export.json`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /attachment; filename="tugashub-source\.json"/);
  const data = JSON.parse(res.body_);
  assert.equal(data.format, 'tugashub.project');
  assert.equal(data.version, 1);
  assert.deepEqual(data.project, { name: 'Source', description: 'Round trip', color: '#2457a6' });
  assert.equal(data.tasks.length, 2);
  const parent = data.tasks.find((x) => x.title === 'Parent task');
  assert.deepEqual(
    { status: parent.status, priority: parent.priority, due: parent.due_date, rec: parent.recurrence, labels: parent.labels, assignee: parent.assignee_email },
    { status: 'doing', priority: 'high', due: '2099-03-01', rec: 'weekly', labels: ['Bug'], assignee: null });
  assert.deepEqual(parent.checklist, [{ text: 'Step one', done: true }, { text: 'Step two', done: false }]);
  assert.equal(parent.subtasks[0].title, 'Child');
  assert.equal(parent.subtasks[0].subtasks[0].title, 'Grandchild');
  assert.deepEqual(data.labels, [{ name: 'Bug', color: '#e34948' }]);
  assert.doesNotMatch(res.body_, /password|invite_code/i);
});

test('exports are scoped to your workspace', async () => {
  const a = t.client();
  await a.signup('Ann Own', 'ann2@test.test', { workspace: 'Ann Two' });
  const pid = await a.project('Secret');
  const b = t.client();
  await b.signup('Bob Snoop', 'bob2@test.test', { workspace: 'Bob Two' });
  assert.equal((await b.get(`/projects/${pid}/export.json`)).status, 404);
});

test('an export imports into another workspace as a new project', async () => {
  const src = t.client();
  await src.signup('Sid Source', 'sid@test.test', { workspace: 'Sid Co' });
  src.email = 'sid@test.test';
  const { pid } = await seedProject(src, 'Roadmap');
  const exported = (await src.get(`/projects/${pid}/export.json`)).body_;

  const dst = t.client();
  await dst.signup('Dana Dest', 'dana@test.test', { workspace: 'Dana Co' });
  const res = await dst.upload('/projects/import', { file: file(exported) });
  assert.equal(res.status, 302);
  const newId = Number(res.headers.get('location').split('/').pop());
  const wsId = db.prepare('SELECT workspace_id FROM users WHERE email = ?').get('dana@test.test').workspace_id;
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(newId);
  assert.equal(project.workspace_id, wsId);
  assert.deepEqual({ name: project.name, color: project.color }, { name: 'Roadmap', color: '#2457a6' });

  const tasks = db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY id').all(newId);
  assert.deepEqual(tasks.map((x) => x.title), ['Parent task', 'Child', 'Grandchild', 'Finished']);
  const [parent, child, grandchild, finished] = tasks;
  assert.equal(child.parent_id, parent.id);
  assert.equal(grandchild.parent_id, child.id);
  assert.deepEqual({ status: parent.status, priority: parent.priority, due: parent.due_date, rec: parent.recurrence }, { status: 'doing', priority: 'high', due: '2099-03-01', rec: 'weekly' });
  assert.equal(child.recurrence, null, 'subtasks never repeat');
  assert.equal(finished.status, 'done');
  assert.ok(finished.completed_at, 'done tasks keep a completion time');
  assert.equal(parent.created_by, db.prepare('SELECT id FROM users WHERE email = ?').get('dana@test.test').id);

  assert.deepEqual(db.prepare('SELECT text, done FROM checklist_items WHERE task_id = ? ORDER BY position').all(parent.id).map((r) => ({ ...r })),
    [{ text: 'Step one', done: 1 }, { text: 'Step two', done: 0 }]);
  const label = db.prepare('SELECT l.name FROM task_labels tl JOIN labels l ON l.id = tl.label_id WHERE tl.task_id = ?').get(parent.id);
  assert.equal(label.name, 'Bug');
  // The workspace already had a "Bug" label, so it was reused, not duplicated.
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM labels WHERE workspace_id = ? AND name = 'Bug'").get(wsId).n, 1);
  assert.match(db.prepare("SELECT summary FROM activity WHERE action = 'project.imported'").get().summary, /imported project .Roadmap. with 4 tasks/);

  // The imported board renders, with only top-level tasks as cards.
  const board = await dst.get(`/projects/${newId}`);
  assert.match(board.body_, /Parent task/);
  assert.doesNotMatch(board.body_, /Grandchild/);
});

test('assignees are matched by email and new labels are created', async () => {
  const c = t.client();
  await c.signup('Ava Admin', 'ava@test.test', { workspace: 'Ava Co' });
  const data = {
    format: 'tugashub.project', version: 1, project: { name: 'Match' }, labels: [{ name: 'Fresh', color: '#008300' }],
    tasks: [
      { title: 'Mine', assignee_email: 'AVA@test.test', labels: ['Fresh', 'fresh', 'Other'] },
      { title: 'Stranger', assignee_email: 'nobody@test.test' },
    ],
  };
  const res = await c.upload('/projects/import', { file: file(data) });
  const pid = Number(res.headers.get('location').split('/').pop());
  const me = db.prepare('SELECT id FROM users WHERE email = ?').get('ava@test.test').id;
  const rows = db.prepare('SELECT title, assignee_id FROM tasks WHERE project_id = ? ORDER BY id').all(pid);
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ title: 'Mine', assignee_id: me }, { title: 'Stranger', assignee_id: null }]);
  const ws = db.prepare('SELECT workspace_id FROM users WHERE email = ?').get('ava@test.test').workspace_id;
  const labels = db.prepare('SELECT name, color FROM labels WHERE workspace_id = ? AND name IN (?, ?)').all(ws, 'Fresh', 'Other').map((r) => ({ ...r }));
  assert.deepEqual(labels.sort((a, b) => a.name.localeCompare(b.name)), [{ name: 'Fresh', color: '#008300' }, { name: 'Other', color: '#2a78d6' }]);
  const first = db.prepare('SELECT COUNT(*) AS n FROM task_labels WHERE task_id = (SELECT id FROM tasks WHERE project_id = ? AND title = ?)').get(pid, 'Mine').n;
  assert.equal(first, 2, 'duplicate label names in one task collapse');
});

test('bad files are rejected with a message and nothing is created', async () => {
  const c = t.client();
  await c.signup('Bea Bad', 'bea@test.test', { workspace: 'Bea Co' });
  const projects = () => db.prepare('SELECT COUNT(*) AS n FROM projects').get().n;
  const before = projects();
  const flash = async () => (await c.get('/dashboard')).body_.match(/flash-error[^>]*><div class="flash-inner">([^<]*)</)?.[1];

  const cases = [
    [file('not json at all'), /not valid JSON/],
    [file({ hello: 'world' }), /does not look like a TugasHub project export/],
    [file({ format: 'tugashub.project', version: 99, project: { name: 'x' }, tasks: [] }), /Unsupported export version/],
    [file({ format: 'tugashub.project', version: 1, project: { name: '' }, tasks: [] }), /no project name/],
    [file({ format: 'tugashub.project', version: 1, project: { name: 'x' }, tasks: [{ title: '' }] }), /no title/],
    [file({ format: 'tugashub.project', version: 1, project: { name: 'x' }, tasks: [{ title: 'a', subtasks: [{ title: 'b', subtasks: [{ title: 'c', subtasks: [{ title: 'd' }] }] }] }] }), /levels deep/],
  ];
  for (const [f, message] of cases) {
    const res = await c.upload('/projects/import', { file: f });
    assert.equal(res.status, 302);
    assert.match(res.headers.get('location'), /\/dashboard/);
    assert.match(await flash(), message);
  }
  const many = { format: 'tugashub.project', version: 1, project: { name: 'big' }, tasks: Array.from({ length: 2001 }, (_, i) => ({ title: `t${i}` })) };
  await c.upload('/projects/import', { file: file(many) });
  assert.match(await flash(), /more than 2000 tasks/);

  await c.upload('/projects/import', { fields: {} });
  assert.match(await flash(), /Choose a TugasHub export file/);
  assert.equal(projects(), before, 'failed imports leave nothing behind');
});

test('hostile values are cleaned up, not trusted', async () => {
  const c = t.client();
  await c.signup('Hal Hostile', 'hal@test.test', { workspace: 'Hal Co' });
  const data = {
    format: 'tugashub.project', version: 1,
    project: { name: '<script>alert(1)</script>'.padEnd(200, 'x'), color: 'url(javascript:alert(1))', description: 5 },
    tasks: [{ title: 'ok', status: 'archived', priority: 'urgent', due_date: '2099-13-45; DROP TABLE tasks', recurrence: 'hourly',
      created_at: 'yesterday', labels: [{ evil: true }, 42, null], checklist: [{ text: 5 }, null, { text: 'real', done: 'yes' }] }],
    __proto__: { polluted: true },
  };
  const res = await c.upload('/projects/import', { file: file(JSON.stringify(data)) });
  const pid = Number(res.headers.get('location').split('/').pop());
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(pid);
  assert.equal(project.name.length, 80);
  assert.equal(project.color, '#1f6f50');
  assert.equal(project.description, '');
  const task = lastTask(pid);
  assert.deepEqual({ status: task.status, priority: task.priority, rec: task.recurrence }, { status: 'todo', priority: 'medium', rec: null });
  assert.equal(task.due_date === null || /^\d{4}-\d{2}-\d{2}$/.test(task.due_date), true);
  assert.match(task.created_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.deepEqual(db.prepare('SELECT text, done FROM checklist_items WHERE task_id = ?').all(task.id).map((r) => ({ ...r })), [{ text: 'real', done: 1 }]);
  assert.equal(({}).polluted, undefined);
  // The board still renders and the name is escaped.
  const board = await c.get(`/projects/${pid}`);
  assert.equal(board.status, 200);
  assert.doesNotMatch(board.body_, /<script>alert\(1\)<\/script>/);
});

test('the Free plan project limit applies to imports', async () => {
  const c = t.client();
  await c.signup('Fay Free', 'fay@test.test', { workspace: 'Fay Co' });
  for (const n of ['a', 'b', 'c']) await c.project(`P ${n}`);
  const res = await c.upload('/projects/import', { file: file({ format: 'tugashub.project', version: 1, project: { name: 'Fourth' }, tasks: [] }) });
  assert.equal(res.headers.get('location'), '/billing');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects WHERE name = 'Fourth'").get().n, 0);
});

test('uploads need a login and a valid CSRF token', async () => {
  const anon = t.client();
  await anon.refreshToken('/login');
  let res = await anon.upload('/projects/import', { file: file({}) });
  assert.equal(res.status, 403, 'anonymous multipart bodies are not even parsed');

  const c = t.client();
  await c.signup('Cal Csrf', 'cal@test.test', { workspace: 'Cal Co' });
  c.token = 'wrong';
  res = await c.upload('/projects/import', { file: file({ format: 'tugashub.project', version: 1, project: { name: 'Sneaky' }, tasks: [] }) });
  assert.equal(res.status, 403);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects WHERE name = 'Sneaky'").get().n, 0);
});

test('files over 1 MB are refused', async () => {
  const c = t.client();
  await c.signup('Lars Large', 'lars@test.test', { workspace: 'Lars Co' });
  const huge = JSON.stringify({ format: 'tugashub.project', version: 1, project: { name: 'Huge' }, tasks: [], pad: 'x'.repeat(1.2 * 1024 * 1024) });
  const res = await c.upload('/projects/import', { file: file(huge) });
  assert.equal(res.status, 302);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects WHERE name = 'Huge'").get().n, 0);
});
