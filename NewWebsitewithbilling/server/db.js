import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
export const siteContext = new AsyncLocalStorage();
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const { Pool } = pg;

const isRemoteHost = (process.env.PGHOST && !['127.0.0.1', 'localhost'].includes(process.env.PGHOST)) || process.env.DATABASE_URL;
const useSSL = process.env.PGSSL === 'true' || (isRemoteHost && process.env.PGSSL !== 'false');

const pgConfig = process.env.DATABASE_URL
  ? {
      connectionString: process.env.DATABASE_URL,
      ssl: useSSL ? { rejectUnauthorized: true, ca: process.env.PG_CA_PEM?.replace(/\\n/g,'\n') } : false,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    }
  : {
      user: process.env.PGUSER || 'postgres',
      password: process.env.PGPASSWORD,
      host: process.env.PGHOST || '127.0.0.1',
      port: parseInt(process.env.PGPORT || '5433', 10),
      database: process.env.PGDATABASE,
      ssl: useSSL ? { rejectUnauthorized: true, ca: process.env.PG_CA_PEM?.replace(/\\n/g,'\n') } : false,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    };

export const pool = new Pool(pgConfig);

pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL client:', err.message);
});

export async function query(text, params) {
  const start = Date.now();
  try {
    const scope = siteContext.getStore();
    if (scope) {
      return await transaction(async client => {
        await client.query('SELECT set_config(\'search_path\', $1, true)', [scope.searchPath]);
        return client.query(text, params);
      });
    }
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    if (process.env.NODE_ENV === 'development') {
      console.log(`[SQL Executed] ${duration}ms:`, text.replace(/\s+/g, ' ').slice(0, 100));
    }
    return res;
  } catch (err) {
    console.error(`[SQL Error]:`, err.message, 'Query was:', text.slice(0, 150));
    throw err;
  }
}

export async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
