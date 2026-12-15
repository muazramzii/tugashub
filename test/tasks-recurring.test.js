// Recurring tasks and subtasks.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');
const t = boot();
const { db } = t;
// Load app code only after boot() has pointed the database at a throwaway file.
const { addPeriod, nextDueDate } = require('../src/services/tasks');
before(() => t.start());
after(() => t.stop());

const taskRow = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
const lastTask = (projectId) => db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(projectId);

test('addPeriod moves dates forward and clamps short months', () => {
  assert.equal(addPeriod('2026-12-15', 'daily'), '2026-12-16');
  assert.equal(addPeriod('2026-12-31', 'daily'), '2027-01-01');
  assert.equal(addPeriod('2026-12-25', 'weekly'), '2027-01-01');
  assert.equal(addPeriod('2026-01-31', 'monthly'), '2026-02-28');
  assert.equal(addPeriod('2028-01-31', 'monthly'), '2028-02-29'); // leap year
  assert.equal(addPeriod('2026-12-15', 'monthly'), '2027-01-15');
});

test('nextDueDate never schedules the next occurrence in the past', () => {
  assert.equal(nextDueDate('2026-12-01', 'weekly', '2026-12-15'), '2026-12-15');
  assert.equal(nextDueDate('2026-12-10', 'daily', '2026-12-15'), '2026-12-15');
  assert.equal(nextDueDate(null, 'daily', '2026-12-15'), '2026-12-16');
  assert.equal(nextDueDate('2026-12-20', 'weekly', '2026-12-15'), '2026-12-27');
});

test('completing a recurring task creates the next one, once', async () => {
  const c = t.client();
  await c.signup('Rhea Repeat', 'rhea@test.test', { workspace: 'Rhea Co' });
  const labelId = db.prepare("SELECT id FROM labels WHERE name = 'Bug'").get().id;
  const pid = await c.project('Chores');
  await c.post(`/projects/${pid}/tasks`, {
    title: 'Weekly report', description: 'Send it', priority: 'high', due_date: '2099-01-05', recurrence: 'weekly', labels: labelId,
  });
  const first = lastTask(pid);
  assert.equal(first.recurrence, 'weekly');
  db.prepare("INSERT INTO checklist_items (task_id, text, done) VALUES (?, 'Collect numbers', 1)").run(first.id);

  // Drag to Done.
  let res = await c.postJson(`/tasks/${first.id}/move`, { status: 'done', index: 0 });
  assert.equal(res.status, 200);
  const next = lastTask(pid);
  assert.notEqual(next.id, first.id);
  assert.deepEqual(
    { title: next.title, status: next.status, priority: next.priority, due: next.due_date, recurrence: next.recurrence, description: next.description },
    { title: 'Weekly report', status: 'todo', priority: 'high', due: '2099-01-12', recurrence: 'weekly', description: 'Send it' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM task_labels WHERE task_id = ?').get(next.id).n, 1, 'labels are copied');
  const step = db.prepare('SELECT text, done FROM checklist_items WHERE task_id = ?').get(next.id);
  assert.deepEqual({ ...step }, { text: 'Collect numbers', done: 0 }, 'checklist is copied and reset');
  assert.equal(taskRow(first.id).recurred, 1);

  // Re-opening and completing again does not create a third copy.
  await c.postJson(`/tasks/${first.id}/move`, { status: 'doing', index: 0 });
  await c.postJson(`/tasks/${first.id}/move`, { status: 'done', index: 0 });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE title = 'Weekly report'").get().n, 2);

  // The history records it.
  const log = db.prepare("SELECT summary FROM activity WHERE action = 'task.recurred'").get();
  assert.match(log.summary, /scheduled the next .*Weekly report.* for 2099-01-12/);
});

test('recurrence also triggers from the status field on the task page', async () => {
  const c = t.client();
  await c.signup('Sam Status', 'sam@test.test', { workspace: 'Sam Co' });
  const pid = await c.project('Daily');
  await c.post(`/projects/${pid}/tasks`, { title: 'Stand-up notes', recurrence: 'daily' });
  const task = lastTask(pid);
  const res = await c.post(`/tasks/${task.id}`, { title: 'Stand-up notes', status: 'done', priority: 'medium', recurrence: 'daily' });
  assert.equal(res.status, 302);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE project_id = ?').get(pid).n, 2);
  const next = lastTask(pid);
  assert.equal(next.status, 'todo');
  assert.ok(next.due_date > new Date().toISOString().slice(0, 10), 'tomorrow or later when there was no due date');
});

test('tasks that do not repeat are untouched, and recurrence can be turned off', async () => {
  const c = t.client();
  await c.signup('Nora Normal', 'nora@test.test', { workspace: 'Nora Co' });
  const pid = await c.project('Plain');
  await c.post(`/projects/${pid}/tasks`, { title: 'One-off' });
  const one = lastTask(pid);
  await c.postJson(`/tasks/${one.id}/move`, { status: 'done', index: 0 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE project_id = ?').get(pid).n, 1);

  await c.post(`/projects/${pid}/tasks`, { title: 'Was weekly', recurrence: 'weekly' });
  const was = lastTask(pid);
  await c.post(`/tasks/${was.id}`, { title: 'Was weekly', status: 'todo', priority: 'medium', recurrence: '' });
  assert.equal(taskRow(was.id).recurrence, null);
  await c.postJson(`/tasks/${was.id}/move`, { status: 'done', index: 0 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE project_id = ?').get(pid).n, 2);
});

test('subtasks hang off their parent, stay off the board and count on the card', async () => {
  const c = t.client();
  await c.signup('Sue Sub', 'sue@test.test', { workspace: 'Sue Co' });
  const pid = await c.project('Launch');
  await c.post(`/projects/${pid}/tasks`, { title: 'Ship v1' });
  const parent = lastTask(pid);

  await c.post(`/tasks/${parent.id}/subtasks`, { title: 'Write docs' });
  await c.post(`/tasks/${parent.id}/subtasks`, { title: 'Run tests' });
  const subs = db.prepare('SELECT * FROM tasks WHERE parent_id = ? ORDER BY id').all(parent.id);
  assert.deepEqual(subs.map((s) => s.title), ['Write docs', 'Run tests']);
  assert.equal(subs[0].project_id, pid);

  let board = await c.get(`/projects/${pid}`);
  assert.match(board.body_, /Ship v1/);
  assert.doesNotMatch(board.body_, /Write docs/, 'subtasks are not cards on the board');
  assert.match(board.body_, /title="Subtasks"[^>]*>.*?0\/2/s);

  await c.post(`/tasks/${subs[0].id}/toggle`);
  assert.equal(taskRow(subs[0].id).status, 'done');
  assert.ok(taskRow(subs[0].id).completed_at);
  board = await c.get(`/projects/${pid}`);
  assert.match(board.body_, /title="Subtasks"[^>]*>.*?1\/2/s);

  const page = await c.get(`/tasks/${parent.id}`);
  assert.match(page.body_, /1 of 2 done/);
  assert.match(page.body_, /Write docs/);

  // Toggling back reopens it.
  await c.post(`/tasks/${subs[0].id}/toggle`);
  assert.equal(taskRow(subs[0].id).status, 'todo');
  assert.equal(taskRow(subs[0].id).completed_at, null);
});

test('subtasks nest up to three levels and deleting a task removes its subtasks', async () => {
  const c = t.client();
  await c.signup('Dee Deep', 'dee@test.test', { workspace: 'Dee Co' });
  const pid = await c.project('Deep');
  await c.post(`/projects/${pid}/tasks`, { title: 'Level 1' });
  const l1 = lastTask(pid);
  await c.post(`/tasks/${l1.id}/subtasks`, { title: 'Level 2' });
  const l2 = lastTask(pid);
  await c.post(`/tasks/${l2.id}/subtasks`, { title: 'Level 3' });
  const l3 = lastTask(pid);
  assert.equal(l3.parent_id, l2.id);

  // A fourth level is refused.
  await c.post(`/tasks/${l3.id}/subtasks`, { title: 'Level 4' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE project_id = ?').get(pid).n, 3);
  const page = await c.get(`/tasks/${l3.id}`);
  assert.doesNotMatch(page.body_, /placeholder="Add a subtask"/);
  assert.match(page.body_, /href="\/tasks\/\d+">Level 1/, 'breadcrumb links to ancestors');

  const res = await c.post(`/tasks/${l1.id}/delete`);
  assert.equal(res.status, 302);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE project_id = ?').get(pid).n, 0);
});

test('subtasks cannot be added to another workspace\'s tasks', async () => {
  const a = t.client();
  await a.signup('Ann A', 'ann@test.test', { workspace: 'Ann Co' });
  const pid = await a.project('Private');
  await a.post(`/projects/${pid}/tasks`, { title: 'Mine' });
  const task = lastTask(pid);

  const b = t.client();
  await b.signup('Ben B', 'ben@test.test', { workspace: 'Ben Co' });
  const res = await b.post(`/tasks/${task.id}/subtasks`, { title: 'Intruder' });
  assert.equal(res.status, 404);
  assert.equal((await b.post(`/tasks/${task.id}/toggle`)).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE parent_id = ?').get(task.id).n, 0);
});

test('subtasks do not inflate project progress but do show in search', async () => {
  const c = t.client();
  await c.signup('Pia Progress', 'pia@test.test', { workspace: 'Pia Co' });
  const pid = await c.project('Counted');
  await c.post(`/projects/${pid}/tasks`, { title: 'Top task' });
  const top = lastTask(pid);
  await c.post(`/tasks/${top.id}/subtasks`, { title: 'Findable step' });
  const dash = await c.get('/dashboard');
  assert.match(dash.body_, /Counted/);
  const row = db.prepare(`SELECT COUNT(t.id) AS total FROM projects p LEFT JOIN tasks t ON t.project_id = p.id AND t.parent_id IS NULL WHERE p.id = ?`).get(pid);
  assert.equal(row.total, 1);
  const search = await c.get('/tasks?q=Findable');
  assert.match(search.body_, /Findable step/);
});
