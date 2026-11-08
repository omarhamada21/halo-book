import { db } from '../../db/client.js';

function usernameBase(source) {
  const base = String(source || '')
    .toLowerCase()
    .split('@')[0]
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return base || 'user';
}

async function uniqueUsername(source) {
  const base = usernameBase(source);
  const taken = await db.execute({
    sql: "SELECT username FROM users WHERE username = ? OR username LIKE ? || '-%'",
    args: [base, base]
  });
  const names = new Set(taken.rows.map((r) => String(r.username).toLowerCase()));
  if (!names.has(base)) return base;
  let n = 2;
  while (names.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

// Creates a teacher-type account together with its private_teacher org and admin membership, atomically.
async function createTeacherAccount({ fullName, email, passwordHash = null, googleId = null, role, status }) {
  const username = await uniqueUsername(email);
  const results = await db.batch([
    {
      sql: `INSERT INTO users (username, email, password_hash, google_id, full_name, role, status)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [username, email, passwordHash, googleId, fullName, role, status]
    },
    {
      sql: "INSERT INTO orgs (name, type) VALUES (?, 'private_teacher')",
      args: [`${fullName}'s Workspace`]
    },
    {
      sql: `INSERT INTO org_members (org_id, user_id, role, status)
            VALUES (last_insert_rowid(), (SELECT id FROM users WHERE username = ?), 'admin', 'active')`,
      args: [username]
    }
  ], 'write');
  return {
    id: Number(results[0].lastInsertRowid),
    orgId: Number(results[1].lastInsertRowid),
    username
  };
}

async function listUserOrgs(userId) {
  const res = await db.execute({
    sql: `SELECT o.id, o.name, o.type, m.role
          FROM org_members m JOIN orgs o ON o.id = m.org_id
          WHERE m.user_id = ? AND m.status = 'active' AND o.deleted_at IS NULL
          ORDER BY o.id`,
    args: [userId]
  });
  return res.rows.map((r) => ({ id: Number(r.id), name: r.name, type: r.type, role: r.role }));
}

export { uniqueUsername, createTeacherAccount, listUserOrgs };
