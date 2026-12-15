// Export a project to JSON and import it back (or into another workspace).
// The format covers tasks, subtasks, checklists, labels and recurrence. It
// leaves out comments, history and attachments.
const { db, tx } = require('../db');
const { STATUSES, PRIORITIES, DATE_RE, RECURRENCES, MAX_SUBTASK_DEPTH, MAX_SUBTASKS_PER_TASK } = require('./tasks');

const FORMAT = 'tugashub.project';
const VERSION = 1;
const MAX_TASKS = 2000;
const MAX_CHECKLIST = 100;
const MAX_LABELS = 50;
const TS_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class ImportError extends Error {}

// ---- Export ----

function exportProject(project) {
  const tasks = db.prepare(`
    SELECT t.*, u.email AS assignee_email, u.name AS assignee_name
    FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
    WHERE t.project_id = ? ORDER BY t.position, t.id`).all(project.id);
  const labelsByTask = new Map();
  for (const r of db.prepare(`
    SELECT tl.task_id, l.name, l.color FROM task_labels tl JOIN labels l ON l.id = tl.label_id
    JOIN tasks t ON t.id = tl.task_id WHERE t.project_id = ? ORDER BY l.name COLLATE NOCASE`).all(project.id)) {
    if (!labelsByTask.has(r.task_id)) labelsByTask.set(r.task_id, []);
    labelsByTask.get(r.task_id).push({ name: r.name, color: r.color });
  }
  const checklistByTask = new Map();
  for (const r of db.prepare(`
    SELECT c.task_id, c.text, c.done FROM checklist_items c JOIN tasks t ON t.id = c.task_id
    WHERE t.project_id = ? ORDER BY c.position, c.id`).all(project.id)) {
    if (!checklistByTask.has(r.task_id)) checklistByTask.set(r.task_id, []);
    checklistByTask.get(r.task_id).push({ text: r.text, done: Boolean(r.done) });
  }

  const labelSet = new Map();
  const nodes = new Map();
  for (const t of tasks) {
    const labels = labelsByTask.get(t.id) || [];
    for (const l of labels) labelSet.set(l.name.toLowerCase(), l);
    nodes.set(t.id, {
      title: t.title,
      description: t.description,
      status: t.status,
      priority: t.priority,
      due_date: t.due_date,
      recurrence: t.recurrence,
      assignee_email: t.assignee_email,
      assignee_name: t.assignee_name,
      labels: labels.map((l) => l.name),
      checklist: checklistByTask.get(t.id) || [],
      created_at: t.created_at,
      completed_at: t.completed_at,
      subtasks: [],
    });
  }
  const roots = [];
  for (const t of tasks) {
    const parent = t.parent_id && nodes.get(t.parent_id);
    (parent ? parent.subtasks : roots).push(nodes.get(t.id));
  }

  return {
    format: FORMAT,
    version: VERSION,
    exported_at: new Date().toISOString(),
    project: { name: project.name, description: project.description, color: project.color },
    labels: [...labelSet.values()],
    tasks: roots,
  };
}

// ---- Import ----

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Check the shape of an export and return a clean copy. Throws ImportError with a readable message. */
function parseExport(text, { colors, labelColors }) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ImportError('That file is not valid JSON.');
  }
  if (!data || typeof data !== 'object' || data.format !== FORMAT) {
    throw new ImportError('This does not look like a TugasHub project export.');
  }
  if (data.version !== VERSION) throw new ImportError(`Unsupported export version: ${data.version}.`);
  const name = str(data.project && data.project.name, 80);
  if (!name) throw new ImportError('The export has no project name.');
  if (!Array.isArray(data.tasks)) throw new ImportError('The export has no task list.');

  let count = 0;
  const labelNames = new Map(); // lower-case name -> { name, color }
  for (const l of Array.isArray(data.labels) ? data.labels : []) {
    const n = str(l && l.name, 30);
    if (n && labelNames.size < MAX_LABELS) {
      labelNames.set(n.toLowerCase(), { name: n, color: labelColors.includes(l.color) ? l.color : labelColors[0] });
    }
  }

  const readTask = (raw, depth) => {
    if (!raw || typeof raw !== 'object') throw new ImportError('A task in the file is malformed.');
    if (++count > MAX_TASKS) throw new ImportError(`The file has more than ${MAX_TASKS} tasks.`);
    const title = str(raw.title, 200);
    if (!title) throw new ImportError('A task in the file has no title.');
    const labels = [];
    for (const n of Array.isArray(raw.labels) ? raw.labels : []) {
      const name = str(n, 30);
      if (!name) continue;
      if (!labelNames.has(name.toLowerCase())) {
        if (labelNames.size >= MAX_LABELS) continue;
        labelNames.set(name.toLowerCase(), { name, color: labelColors[0] });
      }
      labels.push(name.toLowerCase());
    }
    const subRaw = Array.isArray(raw.subtasks) ? raw.subtasks : [];
    if (subRaw.length && depth >= MAX_SUBTASK_DEPTH) throw new ImportError(`Subtasks can go ${MAX_SUBTASK_DEPTH - 1} levels deep.`);
    if (subRaw.length > MAX_SUBTASKS_PER_TASK) throw new ImportError(`A task can have up to ${MAX_SUBTASKS_PER_TASK} subtasks.`);
    return {
      title,
      description: str(raw.description, 4000),
      status: STATUSES.includes(raw.status) ? raw.status : 'todo',
      priority: PRIORITIES.includes(raw.priority) ? raw.priority : 'medium',
      due_date: typeof raw.due_date === 'string' && DATE_RE.test(raw.due_date) ? raw.due_date : null,
      recurrence: depth === 1 && RECURRENCES.includes(raw.recurrence) ? raw.recurrence : null,
      assignee_email: typeof raw.assignee_email === 'string' && EMAIL_RE.test(raw.assignee_email) ? raw.assignee_email.toLowerCase() : null,
      labels: [...new Set(labels)],
      checklist: (Array.isArray(raw.checklist) ? raw.checklist : []).slice(0, MAX_CHECKLIST)
        .map((c) => ({ text: str(c && c.text, 200), done: Boolean(c && c.done) })).filter((c) => c.text),
      created_at: typeof raw.created_at === 'string' && TS_RE.test(raw.created_at) ? raw.created_at : null,
      completed_at: typeof raw.completed_at === 'string' && TS_RE.test(raw.completed_at) ? raw.completed_at : null,
      subtasks: subRaw.map((s) => readTask(s, depth + 1)),
    };
  };

  const tasks = data.tasks.map((t) => readTask(t, 1));
  return {
    project: {
      name,
      description: str(data.project.description, 500),
      color: colors.includes(data.project.color) ? data.project.color : colors[0],
    },
    labels: labelNames,
    tasks,
    count,
  };
}

/** Create the project from a parsed export inside one transaction. Returns { projectId, count }. */
function importProject(parsed, { workspaceId, userId }) {
  const members = new Map(db.prepare('SELECT id, email FROM users WHERE workspace_id = ?').all(workspaceId)
    .map((m) => [m.email.toLowerCase(), m.id]));

  return tx(() => {
    const projectId = Number(db.prepare('INSERT INTO projects (workspace_id, name, description, color) VALUES (?, ?, ?, ?)')
      .run(workspaceId, parsed.project.name, parsed.project.description, parsed.project.color).lastInsertRowid);

    // Reuse the workspace's labels by name; create the ones it does not have yet.
    const labelIds = new Map();
    for (const [key, l] of parsed.labels) {
      const existing = db.prepare('SELECT id FROM labels WHERE workspace_id = ? AND name = ? COLLATE NOCASE').get(workspaceId, l.name);
      labelIds.set(key, existing
        ? existing.id
        : Number(db.prepare('INSERT INTO labels (workspace_id, name, color) VALUES (?, ?, ?)').run(workspaceId, l.name, l.color).lastInsertRowid));
    }

    const insertTask = db.prepare(`
      INSERT INTO tasks (project_id, parent_id, title, description, status, priority, assignee_id, created_by, due_date,
                         position, created_at, completed_at, recurrence)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')),
              CASE WHEN ? = 'done' THEN COALESCE(?, datetime('now')) END, ?)`);
    const addLabel = db.prepare('INSERT OR IGNORE INTO task_labels (task_id, label_id) VALUES (?, ?)');
    const addStep = db.prepare('INSERT INTO checklist_items (task_id, text, done, position) VALUES (?, ?, ?, ?)');

    const insert = (nodes, parentId) => {
      const nextPos = { todo: 0, doing: 0, done: 0 };
      for (const n of nodes) {
        const id = Number(insertTask.run(projectId, parentId, n.title, n.description, n.status, n.priority,
          n.assignee_email ? members.get(n.assignee_email) ?? null : null, userId, n.due_date,
          nextPos[n.status]++, n.created_at, n.status, n.completed_at, n.recurrence).lastInsertRowid);
        for (const key of n.labels) addLabel.run(id, labelIds.get(key));
        n.checklist.forEach((c, i) => addStep.run(id, c.text, c.done ? 1 : 0, i));
        insert(n.subtasks, id);
      }
    };
    insert(parsed.tasks, null);
    return { projectId, count: parsed.count };
  });
}

module.exports = { exportProject, parseExport, importProject, ImportError, FORMAT, VERSION, MAX_TASKS };
