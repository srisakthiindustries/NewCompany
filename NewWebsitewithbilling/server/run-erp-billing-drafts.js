import { pool } from './db.js';
import { initializePlatform } from './platform.js';
import { createScheduledDrafts } from './erp-automation.js';

try {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
  await initializePlatform();
  const companies = (
    await pool.query('SELECT id FROM public."Company" ORDER BY id')
  ).rows;
  let count = 0;
  for (const company of companies)
    count += (await createScheduledDrafts(company.id, today)).length;
  console.log(`Prepared ${count} job work invoice draft(s)`);
} finally {
  await pool.end();
}
