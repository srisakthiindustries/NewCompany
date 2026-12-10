import { pool } from './db.js';
import { environment, hostname } from './platform.js';

// Run using the infrastructure operator's database access after approving the ALB/ACM change set.
try {
  const domain = hostname(process.argv[2]),
    ticket = process.argv[3];
  if (!domain || !ticket)
    throw new Error(
      'Usage: node server/approve-domain.js HOST CHANGE_REFERENCE'
    );
  const r = await pool.query(
    `INSERT INTO "DomainVerification" ("domainId",action,actor)
    SELECT id,'infrastructure-approved',current_user || ' / ' || $3 FROM "WebsiteDomain"
    WHERE domain=$1 AND environment=$2 AND "verificationStatus"='verified' RETURNING id`,
    [domain, environment(), ticket]
  );
  if (!r.rowCount)
    throw new Error('Verify the domain in the target environment first');
  console.log('Infrastructure approval recorded');
} finally {
  await pool.end();
}
