// File attachments on tasks. The bytes live on disk (the volume in production);
// the attachments table indexes them. Files are only ever read through an
// authenticated route that checks the task belongs to the caller's workspace.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { db, dbPath } = require('../db');

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR ||
  path.join(dbPath === ':memory:' ? os.tmpdir() : path.dirname(dbPath), 'uploads'));
const MAX_PER_TASK = 10;

// Only these are shown inline in the browser. Everything else is forced to download.
const INLINE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

const q = {
  used: db.prepare(`
    SELECT COALESCE(SUM(a.size), 0) AS bytes FROM attachments a
    JOIN tasks t ON t.id = a.task_id JOIN projects p ON p.id = t.project_id WHERE p.workspace_id = ?`),
  forTask: db.prepare(`
    SELECT a.*, u.name AS user_name FROM attachments a LEFT JOIN users u ON u.id = a.user_id
    WHERE a.task_id = ? ORDER BY a.id`),
  count: db.prepare('SELECT COUNT(*) AS n FROM attachments WHERE task_id = ?'),
  insert: db.prepare('INSERT INTO attachments (task_id, user_id, filename, stored_name, size) VALUES (?, ?, ?, ?, ?)'),
  one: db.prepare(`
    SELECT a.*, t.project_id, t.title AS task_title FROM attachments a
    JOIN tasks t ON t.id = a.task_id JOIN projects p ON p.id = t.project_id
    WHERE a.id = ? AND p.workspace_id = ?`),
  delete: db.prepare('DELETE FROM attachments WHERE id = ?'),
};

/** A safe display name: no path parts, no control or shell-ish characters, at most 120 characters. */
function cleanFilename(name) {
  let base = path.basename(String(name || '').replace(/\\/g, '/'));
  // eslint-disable-next-line no-control-regex
  base = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  if (!base) return 'file';
  if (base.length > 120) {
    const ext = path.extname(base).slice(0, 12);
    base = base.slice(0, 120 - ext.length) + ext;
  }
  return base;
}

function extensionOf(filename) {
  const ext = path.extname(filename).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '';
}

const inlineType = (filename) => INLINE_TYPES[extensionOf(filename)] || null;

function fileFor(storedName) {
  const full = path.join(UPLOAD_DIR, storedName);
  return full.startsWith(UPLOAD_DIR + path.sep) ? full : null;
}

const storageUsed = (workspaceId) => q.used.get(workspaceId).bytes;
const forTask = (taskId) => q.forTask.all(taskId).map((a) => ({ ...a, inline: Boolean(inlineType(a.filename)) }));
const countForTask = (taskId) => q.count.get(taskId).n;
const find = (id, workspaceId) => q.one.get(id, workspaceId);

/** Write the file and record it. Returns the new attachment row id. */
function add({ taskId, userId, file }) {
  const filename = cleanFilename(file.originalname);
  const stored = crypto.randomBytes(16).toString('hex') + extensionOf(filename);
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const full = fileFor(stored);
  fs.writeFileSync(full, file.buffer, { flag: 'wx', mode: 0o600 });
  try {
    return Number(q.insert.run(taskId, userId, filename, stored, file.size).lastInsertRowid);
  } catch (err) {
    fs.rmSync(full, { force: true });
    throw err;
  }
}

function removeFiles(storedNames) {
  for (const name of storedNames) {
    const full = fileFor(name);
    if (full) fs.rmSync(full, { force: true });
  }
}

/** Delete the attachment's row. Call inside a transaction, then removeFiles() once it commits. */
function deleteRow(attachment) {
  q.delete.run(attachment.id);
}

/** Stored names for every attachment on these tasks; collect before deleting the tasks. */
function namesForTasks(taskIds) {
  if (!taskIds.length) return [];
  const marks = taskIds.map(() => '?').join(',');
  return db.prepare(`SELECT stored_name FROM attachments WHERE task_id IN (${marks})`).all(...taskIds).map((r) => r.stored_name);
}

function namesForProject(projectId) {
  return db.prepare(`SELECT a.stored_name FROM attachments a JOIN tasks t ON t.id = a.task_id WHERE t.project_id = ?`)
    .all(projectId).map((r) => r.stored_name);
}

module.exports = {
  UPLOAD_DIR, MAX_PER_TASK, cleanFilename, inlineType, fileFor, storageUsed, forTask, countForTask, find, add, deleteRow,
  removeFiles, namesForTasks, namesForProject,
};
