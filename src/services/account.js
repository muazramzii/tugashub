// Things a person does to their own account: signing out other devices, leaving a
// workspace, deleting the account. Rows that share an email are the same person.
const { db, tx } = require('../db');
const attachments = require('./attachments');
const { logActivity } = require('./activity');
const { kickUser } = require('../realtime');

// The public demo accounts are shared by every visitor, so what one visitor does to them
// must never reach the others.
const isDemo = (email) => /@demo\.test$/i.test(String(email));

const q = {
  version: db.prepare('SELECT COALESCE(MAX(session_version), 0) AS v FROM users WHERE email = ?'),
  bump: db.prepare('UPDATE users SET session_version = session_version + 1 WHERE email = ?'),
  ids: db.prepare('SELECT id FROM users WHERE email = ?'),
  memberships: db.prepare(`
    SELECT u.id, u.workspace_id, u.role, u.name, w.name AS workspace_name,
           (SELECT COUNT(*) FROM users m WHERE m.workspace_id = u.workspace_id) AS members
    FROM users u JOIN workspaces w ON w.id = u.workspace_id
    WHERE u.email = ? ORDER BY w.name COLLATE NOCASE`),
  deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
  deleteWorkspace: db.prepare('DELETE FROM workspaces WHERE id = ?'),
  workspaceMemberIds: db.prepare('SELECT id FROM users WHERE workspace_id = ?'),
  workspaceFiles: db.prepare(`
    SELECT a.stored_name FROM attachments a
    JOIN tasks t ON t.id = a.task_id JOIN projects p ON p.id = t.project_id WHERE p.workspace_id = ?`),
  clearResets: db.prepare('DELETE FROM password_resets WHERE email = ?'),
};

/** Sessions carry the version they were opened at; a newer version means "log in again". */
const sessionVersion = (email) => q.version.get(email).v;

/** Log the person out of every device, and cut their open sockets. Returns the new version. */
function bumpSessions(email) {
  if (isDemo(email)) return sessionVersion(email);
  const ids = q.ids.all(email).map((r) => r.id);
  q.bump.run(email);
  for (const id of ids) kickUser(id);
  return sessionVersion(email);
}

const memberships = (email) => q.memberships.all(email);

/** Leave one workspace. The caller has checked that it is allowed. */
function leaveWorkspace(user) {
  tx(() => {
    logActivity({ workspaceId: user.workspace_id, action: 'member.left', summary: `${user.name} left the workspace` });
    q.deleteUser.run(user.id);
  });
  kickUser(user.id);
}

/** Delete a workspace and everything in it, files included. Call inside tx(); returns the files to remove afterwards. */
function dropWorkspace(workspaceId) {
  const files = q.workspaceFiles.all(workspaceId).map((r) => r.stored_name);
  const ids = q.workspaceMemberIds.all(workspaceId).map((r) => r.id);
  q.deleteWorkspace.run(workspaceId);
  return { files, ids };
}

/** The owner deletes a workspace they are the only member of. */
function deleteWorkspace(workspaceId) {
  const gone = tx(() => dropWorkspace(workspaceId));
  attachments.removeFiles(gone.files);
  gone.ids.forEach(kickUser);
}

/**
 * Delete the person. A workspace they own with other people in it blocks this: the
 * result names them. Workspaces where they are the only member go with them.
 */
function deleteAccount(email) {
  const mine = memberships(email);
  const blocked = mine.filter((m) => m.role === 'owner' && m.members > 1).map((m) => m.workspace_name);
  if (blocked.length) return { deleted: false, blocked };

  const gone = tx(() => {
    const files = [];
    const ids = [];
    for (const m of mine) {
      if (m.members === 1) {
        const dropped = dropWorkspace(m.workspace_id);
        files.push(...dropped.files);
        ids.push(...dropped.ids);
      } else {
        logActivity({ workspaceId: m.workspace_id, action: 'member.left', summary: `${m.name} left the workspace` });
        q.deleteUser.run(m.id);
        ids.push(m.id);
      }
    }
    q.clearResets.run(email);
    return { files, ids };
  });
  attachments.removeFiles(gone.files);
  gone.ids.forEach(kickUser);
  return { deleted: true, blocked: [] };
}

module.exports = { isDemo, sessionVersion, bumpSessions, memberships, leaveWorkspace, deleteWorkspace, deleteAccount };
