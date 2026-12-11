import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { query } from './db.js';
import { fail } from './platform.js';
import { portalCodeHash, requiresPortalEmail } from './session.js';

export function portalMailer() {
  const key = process.env.PORTAL_EMAIL_RESEND_API_KEY?.trim();
  const from = process.env.PORTAL_EMAIL_FROM?.trim();
  if (!key || !from) throw fail(503, 'Portal email delivery is unavailable. Contact your administrator.');
  return async ({ recipient, subject, text, idempotencyKey }) => {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ from, to: [recipient], subject, text })
      });
      if (response.ok) return;
    } catch {
      // The caller can clean up or present a retry action.
    }
    throw fail(503, 'The portal email could not be sent. Try again or contact your administrator.');
  };
}

export async function sendPortalCode(site, user) {
  const mail = portalMailer();
  if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(user.email))
    throw fail(409, 'This account needs a valid email address. Contact your administrator.');

  const id = randomUUID();
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  const { rowCount } = await query(`
    INSERT INTO portal_email_challenges AS c (user_id,id,code_hash,expires_at)
    VALUES ($1,$2,$3,now()+interval '10 minutes')
    ON CONFLICT (user_id) DO UPDATE SET id=excluded.id,code_hash=excluded.code_hash,
      sent_at=excluded.sent_at,expires_at=excluded.expires_at,attempts=0,used_at=NULL
    WHERE c.sent_at <= now()-interval '1 minute'
  `, [user.id, id, portalCodeHash(site, user, id, code)]);
  if (!rowCount) throw fail(429, 'A code was requested recently. Wait one minute before requesting another.');

  try {
    await mail({
      recipient: user.email, subject: 'Your ERP portal sign-in code', idempotencyKey: 'portal-login/' + id,
      text: `Your ERP sign-in code is ${code}. It expires in 10 minutes and can be used once. If you did not request this code, you can ignore this email.`
    });
  } catch (error) {
    await query('DELETE FROM portal_email_challenges WHERE id=$1 AND used_at IS NULL', [id]);
    throw error;
  }
  return { requiresEmailVerification: true, challengeId: id, maskedEmail: user.email.replace(/^(.).*(@)/, '$1•••$2') };
}

export async function consumePortalCode(client, site, id, code) {
  const { rows: [challenge] } = await client.query(`
    SELECT u.*, c.code_hash FROM portal_email_challenges c JOIN admin_users u ON u.id=c.user_id
    WHERE c.id=$1 AND c.expires_at>now() AND c.attempts<5 AND c.used_at IS NULL
    FOR UPDATE OF c FOR SHARE OF u
  `, [id]);
  if (!challenge || !requiresPortalEmail(challenge.role)) return null;
  const valid = timingSafeEqual(challenge.code_hash, portalCodeHash(site, challenge, id, code));
  await client.query(`
    UPDATE portal_email_challenges SET attempts=attempts+1,used_at=CASE WHEN $2 THEN now() ELSE NULL END
    WHERE id=$1
  `, [id, valid]);
  return valid ? challenge : null;
}
