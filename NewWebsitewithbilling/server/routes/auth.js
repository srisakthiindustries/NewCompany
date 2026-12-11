import express from 'express';
import bcrypt from 'bcryptjs';
import { signUser, authenticateUser, requiresPortalEmail } from '../session.js';
import { query } from '../db.js';
import { companyTransaction } from '../erp-access.js';
import { fail, route } from '../platform.js';
import { sendPortalCode, consumePortalCode } from '../portal-email.js';
import { acceptPortalInvitation } from '../portal-invites.js';

const router = express.Router();

async function completeLogin(client, req, user, emailVerified = false) {
  const token = signUser(user, req.site, emailVerified);
  await client.query('UPDATE admin_users SET last_login=now() WHERE id=$1', [user.id]);
  await client.query(
    'INSERT INTO audit_logs (action,entity,details,ip_address) VALUES ($1,$2,$3,$4)',
    [emailVerified ? 'PORTAL_EMAIL_LOGIN' : 'ADMIN_LOGIN', 'admin_users', `User ${user.username} logged in`, req.ip]
  );
  return { success: true, message: 'Login successful', token, user: {
    id: user.id, username: user.username, email: user.email, role: user.role, fullName: user.full_name
  } };
}

router.post('/login', route(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || !username.trim() || typeof password !== 'string' || !password)
    throw fail(400, 'Username and password are required');
  const { rows: [user] } = await query(
    'SELECT id,username,email,password_hash,role,full_name,portal_password_pending FROM admin_users WHERE username=$1 OR email=$1',
    [username.trim()]
  );
  if (!user || user.portal_password_pending || !await bcrypt.compare(password, user.password_hash))
    throw fail(401, 'Invalid sign-in credentials');
  if (requiresPortalEmail(user.role)) return res.status(202).json(await sendPortalCode(req.site, user));
  return res.json(await companyTransaction(req.site, (client) => completeLogin(client, req, user)));
}));

router.post('/accept-invitation', route(async (req, res) => {
  const { token, password } = req.body ?? {};
  res.json(await acceptPortalInvitation(req.site, token, password));
}));

router.post('/verify-email', route(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { challengeId, code } = req.body ?? {};
  if (typeof challengeId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(challengeId) ||
      typeof code !== 'string' || !/^\d{6}$/.test(code))
    throw fail(400, 'Enter the six-digit email code.');
  const result = await companyTransaction(req.site, async (client) => {
    const user = await consumePortalCode(client, req.site, challengeId, code);
    return user ? completeLogin(client, req, user, true) : null;
  });
  if (!result) throw fail(401, 'The code is incorrect, expired or already used. Request another code if needed.');
  res.json(result);
}));

// Current User Profile
router.get('/me', authenticateUser, async (req, res) => {
  try {
    const userRes = await query(
      'SELECT id, username, email, role, full_name, last_login FROM admin_users WHERE id = $1',
      [req.user.id]
    );

    if (userRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    return res.json({ success: true, user: userRes.rows[0] });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

export default router;

