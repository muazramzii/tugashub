// The private .ics link. Calendar apps fetch it with no login, so the long random
// token in the address is the only key: keep it unguessable and let people replace it.
const express = require('express');
const { db } = require('../db');
const ics = require('../services/ics');

const router = express.Router();

const q = {
  owner: db.prepare(`
    SELECT u.id, w.name AS workspace_name FROM users u
    JOIN workspaces w ON w.id = u.workspace_id WHERE u.calendar_token = ?`),
  tasks: db.prepare(`
    SELECT t.id, t.title, t.description, t.priority, t.due_date, p.name AS project_name
    FROM tasks t JOIN projects p ON p.id = t.project_id
    WHERE t.assignee_id = ? AND t.due_date IS NOT NULL AND t.status != 'done' AND p.archived_at IS NULL
    ORDER BY t.due_date, t.id LIMIT 1000`),
};

const PRIORITY = { low: 'Low', medium: 'Medium', high: 'High' };

router.get('/calendar/feed/:token.ics', (req, res) => {
  const token = String(req.params.token);
  const owner = /^[\w-]{20,64}$/.test(token) ? q.owner.get(token) : null;
  if (!owner) return res.status(404).type('text').send('Not found');

  const base = (process.env.APP_URL || '').replace(/\/+$/, '') || `${req.protocol}://${req.get('host')}`;
  const events = q.tasks.all(owner.id).map((t) => {
    const url = `${base}/tasks/${t.id}`;
    const description = [`Project: ${t.project_name}`, `Priority: ${PRIORITY[t.priority] || t.priority}`];
    if (t.description) description.push('', t.description);
    description.push('', url);
    return { uid: `task-${t.id}@tugashub`, date: t.due_date, summary: t.title, description: description.join('\n'), url };
  });

  res.set({
    'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': 'inline; filename="tugashub.ics"',
    'Cache-Control': 'private, max-age=0, must-revalidate',
    'X-Robots-Tag': 'noindex',
  });
  res.send(ics.calendar({ name: `TugasHub: ${owner.workspace_name}`, events }));
});

module.exports = { router };
