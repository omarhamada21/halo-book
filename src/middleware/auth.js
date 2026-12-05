import jwt from 'jsonwebtoken';
import { JWT_SECRET, isRootUser, isAdminEmail } from '../config/env.js';
import { db } from '../db/client.js';

function isApiRequest(req) {
  return (req.originalUrl && req.originalUrl.startsWith('/api/')) || req.path.startsWith('/api/');
}

function readToken(req) {
  return req.cookies.halo_token || (req.headers['authorization'] && req.headers['authorization'].split(' ')[1]);
}

// Loads fresh DB state for the token's user and applies ROOT_EMAIL / ADMIN_EMAIL auto-promotion.
const TOKEN_CLOCK_SLACK_MS = 5 * 60 * 1000;

async function loadUserFromToken(token) {
  const decoded = jwt.verify(token, JWT_SECRET);
  const result = await db.execute({
    sql: 'SELECT id, full_name, username, email, status, role, created_at FROM users WHERE id = ? AND deleted_at IS NULL',
    args: [Number(decoded.id)]
  });
  const dbUser = result.rows[0];
  if (!dbUser) return null;

  // A token signed before this account existed was issued for someone else who had the same id
  // (e.g. a cookie from before a database reset). Slack covers clock skew between app and DB.
  const createdMs = Date.parse(`${String(dbUser.created_at).replace(' ', 'T')}Z`);
  if (decoded.iat && Number.isFinite(createdMs) && decoded.iat * 1000 < createdMs - TOKEN_CLOCK_SLACK_MS) return null;

  const user = {
    id: Number(dbUser.id),
    name: dbUser.full_name,
    username: dbUser.username,
    email: dbUser.email,
    status: dbUser.status,
    role: dbUser.role
  };

  if (isRootUser(user.email) && user.role !== 'root') {
    await db.execute({ sql: "UPDATE users SET role = 'root', status = 'approved' WHERE id = ?", args: [user.id] });
    user.role = 'root';
    user.status = 'approved';
  } else if (isAdminEmail(user.email) && user.role === 'teacher') {
    await db.execute({ sql: "UPDATE users SET role = 'admin', status = 'approved' WHERE id = ?", args: [user.id] });
    user.role = 'admin';
    user.status = 'approved';
  }
  return user;
}

async function authenticateToken(req, res, next) {
  const token = readToken(req);
  const isApi = isApiRequest(req);

  if (!token) {
    if (isApi) return res.status(401).json({ success: false, error: 'Authentication required. Please log in.' });
    return res.redirect('/login.html');
  }

  try {
    const user = await loadUserFromToken(token);
    if (!user) {
      res.clearCookie('halo_token');
      if (isApi) return res.status(401).json({ success: false, error: 'Authentication required. Please log in.' });
      return res.redirect('/login.html');
    }
    req.user = user;
    next();
  } catch (err) {
    // Only a bad/expired token means the session is over. Anything else (e.g. the database
    // being briefly unreachable) must not log the user out.
    if (isTokenError(err)) {
      res.clearCookie('halo_token');
      if (isApi) return res.status(401).json({ success: false, error: 'Session expired. Please log in again.' });
      return res.redirect('/login.html');
    }
    console.error('Auth check failed (not a token problem):', err.message, err.cause ? `(${err.cause.code || err.cause.message})` : '');
    if (isApi) return res.status(503).json({ success: false, error: 'Server temporarily unavailable. Please try again.' });
    return res.status(503).send('The server could not reach the database. Please refresh the page in a moment.');
  }
}

function isTokenError(err) {
  return err && ['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(err.name);
}

// For public routes: identifies a logged-in user when there is one, never rejects.
async function resolveOptionalUser(req) {
  const token = readToken(req);
  if (!token) return null;
  try {
    return await loadUserFromToken(token);
  } catch (_) {
    return null;
  }
}

function requireApprovedUser(req, res, next) {
  if (['root', 'admin'].includes(req.user?.role) || req.user?.status === 'approved') return next();
  if (isApiRequest(req)) {
    return res.status(403).json({ success: false, error: 'Your account is pending approval.' });
  }
  return res.status(403).json({ error: 'Access Denied: Your account is pending authorization by an administrator.' });
}

function requireAdmin(req, res, next) {
  if (!req.user || !['root', 'admin'].includes(req.user.role)) {
    if (isApiRequest(req)) {
      return res.status(403).json({ success: false, error: 'Administrator authorization required.' });
    }
    return res.status(403).json({ error: 'Administrator authorization required.' });
  }
  next();
}

export { authenticateToken, resolveOptionalUser, requireApprovedUser, requireAdmin };
