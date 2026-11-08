import { db } from '../db/client.js';
import { scopedDb } from '../db/scoped.js';

// Must run after authenticateToken + requireApprovedUser (depends on req.user).
async function tenant(req, res, next) {
  const orgId = Number(req.header('X-Org-Id'));
  if (!Number.isInteger(orgId) || orgId <= 0) {
    return res.status(400).json({ success: false, error: 'X-Org-Id header is required.' });
  }

  try {
    const result = await db.execute({
      sql: `SELECT m.role FROM org_members m
            JOIN orgs o ON o.id = m.org_id
            WHERE m.org_id = ? AND m.user_id = ? AND m.status = 'active' AND o.deleted_at IS NULL`,
      args: [orgId, req.user.id]
    });
    if (!result.rows.length) {
      return res.status(403).json({ success: false, error: 'You do not have access to this organization.' });
    }

    req.ctx = { userId: req.user.id, orgId, role: result.rows[0].role };
    req.db = scopedDb(db, orgId);
    next();
  } catch (err) {
    console.error('Tenant resolution error:', err.message);
    res.status(500).json({ success: false, error: 'Failed to resolve organization context.' });
  }
}

function requireOrgRole(...roles) {
  return (req, res, next) => {
    if (!req.ctx || !roles.includes(req.ctx.role)) {
      return res.status(403).json({ success: false, error: 'Your role in this organization does not allow this action.' });
    }
    next();
  };
}

// Org admins see every row in the org; teachers only the rows they own.
function ownerScope(req, column) {
  if (req.ctx.role === 'admin') return { sql: '', args: [] };
  return { sql: ` AND ${column} = ?`, args: [req.ctx.userId] };
}

function canManage(req, ownerId) {
  return req.ctx.role === 'admin' || Number(ownerId) === Number(req.ctx.userId);
}

const staffOnly = [tenant, requireOrgRole('admin', 'teacher')];

export { tenant, requireOrgRole, ownerScope, canManage, staffOnly };
