import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { companyTransaction, recordErpAudit } from './erp-access.js';
import { text } from './erp-input.js';
import { fail } from './platform.js';
import { portalMailer } from './portal-email.js';
import { requiresPortalEmail } from './session.js';

const tokenHash = (token) => createHash('sha256').update(token).digest();

export const portalAccountList = `
  SELECT u.id,u.username,u.email,u.role,u.portal_password_pending,
    CASE WHEN NOT u.portal_password_pending THEN 'Active'
      WHEN i.expires_at<=now() THEN 'Expired'
      WHEN i.sent_at IS NULL THEN 'Pending email'
      ELSE 'Invited' END AS invitation_status
  FROM admin_users u LEFT JOIN portal_account_invitations i ON i.user_id=u.id
  WHERE u.role=ANY($1) ORDER BY u.username`;

function invitationLink(req, token) {
  const { canonical, host, domain, status } = req.site;
  const local = process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(host);
  const hostname = canonical || (status === 'active' ? domain : null);
  if (!local && !hostname) throw fail(409, 'Configure the website’s public domain before sending portal invitations.');
  const origin = local ? 'http://' + req.headers.host : 'https://' + hostname;
  const link = new URL('/portal-invitation', origin);
  link.hash = token;
  return link.href;
}

export async function invitePortalAccount(req, role) {
  if (!requiresPortalEmail(role)) throw fail(400, 'Choose a portal role.');
  const email = text(req.body?.email, 'email address', true, 100).toLowerCase();
  if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)) throw fail(400, 'Enter a valid email address.');
  const token = randomBytes(32).toString('base64url');
  const link = invitationLink(req, token);
  const mail = portalMailer();
  const hash = tokenHash(token);

  const account = await companyTransaction(req.site, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(59210331,hashtext($1))', [email]);
    const { rows: [existing] } = await client.query(
      'SELECT id,role,portal_password_pending FROM admin_users WHERE lower(email)=$1 OR lower(username)=$1 FOR UPDATE',
      [email]
    );
    if (existing && (!existing.portal_password_pending || existing.role !== role))
      throw fail(409, 'An account already exists with this email address.');
    const userId = existing?.id ?? (await client.query(
      "INSERT INTO admin_users(username,email,password_hash,role,full_name,portal_password_pending) VALUES($1,$1,'!',$2,$1,true) RETURNING id",
      [email,role]
    )).rows[0].id;
    const { rowCount } = await client.query(`
      INSERT INTO portal_account_invitations AS i(user_id,token_hash,recipient_email,role,expires_at)
        VALUES($1,$2,$3,$4,now()+interval '48 hours')
      ON CONFLICT (user_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at,
        requested_at=excluded.requested_at,sent_at=NULL,recipient_email=excluded.recipient_email,role=excluded.role
      WHERE i.requested_at<=now()-interval '1 minute'
    `, [userId,hash,email,role]);
    if (!rowCount) throw fail(429, 'Wait one minute before resending an invitation.');
    await recordErpAudit(client, { actorId: req.user.id, action: existing ? 'resend' : 'invite',
      entity: 'portal_account', reference: userId, updatedValues: { role }, reason: 'Request portal invitation email' });
    return { id: userId, username: email, role, portal_password_pending: true };
  }).catch((error) => {
    if (error.code === '23505') throw fail(409, 'An account already exists with this email address.');
    throw error;
  });

  try {
    await mail({
      recipient: email, subject: 'You are invited to the ERP portal', idempotencyKey: 'portal-invite/' + randomUUID(),
      text: `You have been invited to the ERP portal as a ${role}. Set your password using this one-time link:\n\n${link}\n\nThe link expires in 48 hours. If you were not expecting this invitation, ignore this email.`
    });
  } catch {
    return { ...account, invitation_status: 'Delivery failed' };
  }
  await companyTransaction(req.site, (client) => client.query(
    'UPDATE portal_account_invitations SET sent_at=now() WHERE user_id=$1 AND token_hash=$2', [account.id,hash]
  ));
  return { ...account, invitation_status: 'Invited' };
}

export async function acceptPortalInvitation(site, token, password) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token))
    throw fail(400, 'Open the invitation link from your email.');
  if (typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password) > 72)
    throw fail(400, 'Use a password with at least 12 characters and no more than 72 bytes.');
  const hash = tokenHash(token);
  return companyTransaction(site, async (client) => {
    // Lock the account first so accepting and resending use the same lock order.
    const { rows: [account] } = await client.query(`
      SELECT u.id,u.role,u.email FROM admin_users u JOIN portal_account_invitations i ON i.user_id=u.id
      WHERE i.token_hash=$1 AND i.expires_at>now() AND u.portal_password_pending
        AND u.email=i.recipient_email AND u.role=i.role
      FOR UPDATE OF u
    `, [hash]);
    if (!account || !requiresPortalEmail(account.role)) throw fail(410, 'This invitation expired or was already used. Ask your administrator for a new one.');
    const removed = await client.query(
      'DELETE FROM portal_account_invitations WHERE user_id=$1 AND token_hash=$2 AND expires_at>now()', [account.id,hash]
    );
    if (!removed.rowCount) throw fail(410, 'This invitation expired or was replaced. Open the latest invitation email.');
    await client.query('UPDATE admin_users SET password_hash=$2,portal_password_pending=false WHERE id=$1',
      [account.id,await bcrypt.hash(password,12)]);
    await recordErpAudit(client, { actorId: account.id, action: 'activate', entity: 'portal_account',
      reference: account.id, reason: 'Accept invitation and set password' });
    return { role: account.role, email: account.email };
  });
}
