import 'dotenv/config';

// The tunnel maps PostgreSQL to a local port. Use the certificate hostname for TLS verification.
if (!process.env.RDS_HOST && !process.env.RDS_TUNNEL_PORT && !process.env.DATABASE_URL) {
  throw new Error('Configure the RDS target before running the migration');
}
if (!process.env.DATABASE_URL) {
  process.env.PGHOST=process.env.RDS_HOST || '127.0.0.1';
  process.env.PGPORT=process.env.RDS_TUNNEL_PORT || '15432';
  process.env.PGUSER=process.env.RDS_USER || process.env.PGUSER;
  if(process.env.RDS_PASSWORD) process.env.PGPASSWORD=process.env.RDS_PASSWORD;
  if(process.env.RDS_DATABASE) process.env.PGDATABASE=process.env.RDS_DATABASE;
  process.env.PGSSL='true';
}
const {initializePlatform}=await import('./platform.js');
const {pool}=await import('./db.js');
try {await initializePlatform();console.log('Platform schema initialized');}
finally {await pool.end();}
