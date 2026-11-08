import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { isProduction, JWT_SECRET, GOOGLE_CLIENT_ID, isRootUser, isAdminEmail, isStrongPassword } from '../../config/env.js';
import { db } from '../../db/client.js';
import { googleOAuthClient } from '../../integrations/googleOAuth.js';
import { authenticateToken } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { createTeacherAccount, listUserOrgs } from './accounts.js';

function issueSession(res, user) {
  const token = jwt.sign(
    { id: Number(user.id), name: user.name, email: user.email, status: user.status, role: user.role },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
  res.cookie('halo_token', token, { httpOnly: true, secure: isProduction, sameSite: 'lax', path: '/', maxAge: 7 * 24 * 60 * 60 * 1000 });
}

function publicUser(user) {
  return { name: user.name, email: user.email, username: user.username, status: user.status, role: user.role };
}

function initialRoleFor(email) {
  const role = isRootUser(email) ? 'root' : isAdminEmail(email) ? 'admin' : 'teacher';
  return { role, status: ['root', 'admin'].includes(role) ? 'approved' : 'pending' };
}

export function registerAuthRoutes(app) {

// ----------------- AUTH ROUTES -----------------
app.get('/api/auth/config', (req, res) => res.json({ googleClientId: GOOGLE_CLIENT_ID }));

app.post('/api/auth/register', rateLimit({ windowMs: 15 * 60 * 1000, max: 10 }), async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) return res.status(400).json({ error: 'Please provide all required fields.' });

    const cleanEmail = email.toLowerCase().trim();
    if (!isStrongPassword(password)) {
      return res.status(400).json({ error: 'Password must be at least 8 characters and include uppercase, lowercase, a number, and a special character.' });
    }

    const checkUser = await db.execute({ sql: 'SELECT id FROM users WHERE email = ?', args: [cleanEmail] });
    if (checkUser.rows.length > 0) return res.status(400).json({ error: 'An account with this email already exists.' });

    const { role, status } = initialRoleFor(cleanEmail);
    const created = await createTeacherAccount({
      fullName: name.trim(),
      email: cleanEmail,
      passwordHash: await bcrypt.hash(password, 10),
      role,
      status
    });

    const user = { id: created.id, name: name.trim(), email: cleanEmail, username: created.username, status, role };
    issueSession(res, user);
    return res.json({ success: true, user: publicUser(user) });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Server error during registration.' });
  }
});

// Accepts an email (teachers) or a username (students, who may have no email)
app.post('/api/auth/login', rateLimit({ windowMs: 15 * 60 * 1000, max: 15 }), async (req, res) => {
  try {
    const identifier = String(req.body.email || req.body.username || '').toLowerCase().trim();
    const { password } = req.body;
    if (!identifier || !password) return res.status(400).json({ error: 'Please provide your email or username and password.' });

    const result = await db.execute({
      sql: 'SELECT * FROM users WHERE (email = ? OR username = ?) AND deleted_at IS NULL LIMIT 1',
      args: [identifier, identifier]
    });
    const row = result.rows[0];

    if (!row || !row.password_hash) return res.status(400).json({ error: 'Invalid credentials.' });
    const validPassword = await bcrypt.compare(password, String(row.password_hash));
    if (!validPassword) return res.status(400).json({ error: 'Invalid credentials.' });

    const user = {
      id: Number(row.id), name: row.full_name, email: row.email, username: row.username, status: row.status, role: row.role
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

    issueSession(res, user);
    return res.json({ success: true, user: publicUser(user) });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Server error during login.' });
  }
});

// Secure Google OAuth Verification
app.post('/api/auth/google', rateLimit({ windowMs: 15 * 60 * 1000, max: 20 }), async (req, res) => {
  try {
    const { credential } = req.body;
    if (!credential) return res.status(400).json({ error: 'Missing credential token.' });

    const ticket = await googleOAuthClient.verifyIdToken({
      idToken: credential,
      audience: GOOGLE_CLIENT_ID
    });

    const payload = ticket.getPayload();
    if (!payload || !payload.email || !payload.sub) {
      return res.status(401).json({ error: 'Invalid Google credential.' });
    }

    const email = payload.email.toLowerCase().trim();
    const name = payload.name || email.split('@')[0];

    // Match the stable Google account id first; fall back to email for accounts created before google_id was stored
    const existing = await db.execute({
      sql: `SELECT * FROM users WHERE deleted_at IS NULL AND (google_id = ? OR email = ?)
            ORDER BY (google_id = ?) DESC LIMIT 1`,
      args: [payload.sub, email, payload.sub]
    });
    let user;
    const row = existing.rows[0];

    if (row) {
      if (row.google_id && row.google_id !== payload.sub) {
        return res.status(401).json({ error: 'This email is linked to a different Google account.' });
      }
      if (!row.google_id) {
        await db.execute({ sql: 'UPDATE users SET google_id = ? WHERE id = ?', args: [payload.sub, row.id] });
      }
      user = { id: Number(row.id), name: row.full_name, email: row.email, username: row.username, status: row.status, role: row.role };
    } else {
      const { role, status } = initialRoleFor(email);
      const created = await createTeacherAccount({ fullName: name, email, googleId: payload.sub, role, status });
      user = { id: created.id, name, email, username: created.username, status, role };
    }

    issueSession(res, user);
    return res.json({ success: true, user: publicUser(user) });
  } catch (error) {
    console.error('Google Verification Error:', error.message);
    return res.status(401).json({ error: 'Google authentication signature verification failed.' });
  }
});
}

export function registerAuthSessionRoutes(app) {

app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const orgs = await listUserOrgs(req.user.id);
    res.json({ success: true, user: req.user, orgs });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to load session.' });
  }
});
app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('halo_token');
  res.json({ success: true });
});
}
