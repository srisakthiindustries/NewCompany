import jwt from 'jsonwebtoken';
import { createHmac, randomBytes } from 'node:crypto';
import { query } from './db.js';

const developmentSecret = process.env.NODE_ENV === 'production' ? null : randomBytes(32);

function sessionSecret() {
  const secret = process.env.AUTH_SECRET || process.env.JWT_SECRET || developmentSecret;
  if (!secret) throw new Error('Configure AUTH_SECRET for production');
  return secret;
}
export const requiresPortalEmail = (role) => ['auditor', 'employee', 'customer', 'vendor'].includes(role);

export function portalCodeHash(site, user, challengeId, code) {
  return createHmac('sha256', sessionSecret())
    .update(JSON.stringify(['portal-email', site.companyId, user.id, user.email, user.role, user.password_hash, challengeId, code]))
    .digest();
}

export function signUser(user, site, emailVerified = false) {
  return jwt.sign(
    {
      id: user.id,
      companyId: site.companyId,
      username: user.username,
      role: user.role,
      ...(emailVerified && { verifiedEmail: user.email })
    },
    sessionSecret(),
    { algorithm: 'HS256', expiresIn: '8h' }
  );
}
export async function authenticateUser(req, res, next) {
  try {
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    const claims = jwt.verify(token, sessionSecret(), { algorithms: ['HS256'] });
    if (claims.companyId !== req.site.companyId) return res.sendStatus(403);
    const { rows } = await query(
      'SELECT id,username,email,role,full_name FROM admin_users WHERE id=$1',
      [claims.id]
    );
    if (!rows[0]) return res.sendStatus(401);
    req.user = rows[0];
    if (requiresPortalEmail(req.user.role) && (claims.role !== req.user.role || claims.verifiedEmail !== req.user.email))
      return res.status(401).json({ message: 'Sign in again to verify your email.' });
    if (req.user.role === 'auditor' &&
        !/^\/api\/(?:v1\/)?(?:company\/legal(?:\/|$)|auth\/me\/?$)/.test(req.originalUrl.split('?')[0]))
      return res.sendStatus(403);
  } catch {
    return res.status(401).json({ message: 'Sign in again' });
  }
  next();
}
