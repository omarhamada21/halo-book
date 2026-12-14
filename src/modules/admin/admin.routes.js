import bcrypt from 'bcryptjs';
import { isStrongPassword } from '../../config/env.js';
import { db } from '../../db/client.js';
import { authenticateToken, requireAdmin } from '../../middleware/auth.js';

const ASSIGNABLE_ROLES = ['teacher', 'admin', 'student'];
const STATUSES = ['pending', 'approved', 'rejected'];

async function loadTarget(id) {
  const res = await db.execute({ sql: 'SELECT id, role FROM users WHERE id = ? AND deleted_at IS NULL', args: [id] });
  return res.rows[0] || null;
}

export function registerAdminRoutes(app) {

// Admin User Management Routes (platform-level, across all orgs)
app.get('/api/admin/users', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await db.execute(
      'SELECT id, full_name AS name, username, email, status, role, created_at FROM users WHERE deleted_at IS NULL ORDER BY id DESC'
    );
    res.json({ success: true, users: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch users.' });
  }
});

app.post('/api/admin/users/:id/status', authenticateToken, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const { status } = req.body;
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status.' });

  const target = await loadTarget(id);
  if (!target || target.role === 'root') return res.status(403).json({ error: 'Cannot modify Root user.' });

  await db.execute({ sql: 'UPDATE users SET status = ? WHERE id = ?', args: [status, id] });
  res.json({ success: true, message: `Account updated to ${status}.` });
});

app.post('/api/admin/users/:id/role', authenticateToken, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const { role } = req.body;
  if (!ASSIGNABLE_ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role.' });

  const target = await loadTarget(id);
  if (!target || target.role === 'root') return res.status(403).json({ error: 'Cannot modify Root user.' });

  await db.execute({ sql: "UPDATE users SET role = ?, status = 'approved' WHERE id = ?", args: [role, id] });
  res.json({ success: true, message: `Role updated to ${role}.` });
});

// Admin Password Reset with Server-Side Validation
app.post('/api/admin/users/:id/reset-password', authenticateToken, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const { newPassword } = req.body;

  if (!newPassword || typeof newPassword !== 'string' || !newPassword.trim()) {
    return res.status(400).json({ error: 'Please provide a valid new password.' });
  }

  const target = await loadTarget(id);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (target.role === 'root') return res.status(403).json({ error: 'Cannot modify Root user.' });
  // Only root may reset another admin's password; otherwise any admin could take over a peer.
  if (target.role === 'admin' && req.user.role !== 'root' && Number(target.id) !== Number(req.user.id)) {
    return res.status(403).json({ error: 'Only the root user can reset another admin\'s password.' });
  }

  const cleanPassword = newPassword.trim();
  if (!isStrongPassword(cleanPassword)) {
    return res.status(400).json({
      error: 'Password must be at least 8 characters and include uppercase, lowercase, a number, and a special character.'
    });
  }

  const hashedPassword = await bcrypt.hash(cleanPassword, 10);
  await db.execute({
    sql: 'UPDATE users SET password_hash = ? WHERE id = ? AND deleted_at IS NULL',
    args: [hashedPassword, id]
  });

  res.json({ success: true });
});

// Soft delete: graded work, mark schemes and audit rows still reference this user.
// Email/username/google_id are released so the person can register again.
app.delete('/api/admin/users/:id', authenticateToken, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const target = await loadTarget(id);
  if (!target || target.role === 'root' || req.user.id === id) return res.status(403).json({ error: 'Action not allowed.' });

  await db.batch([
    {
      sql: `UPDATE users SET deleted_at = datetime('now'), status = 'rejected', email = NULL, google_id = NULL,
            password_hash = NULL, username = username || '#deleted-' || id WHERE id = ?`,
      args: [id]
    },
    { sql: "UPDATE org_members SET status = 'removed' WHERE user_id = ?", args: [id] }
  ], 'write');
  res.json({ success: true });
});
}
