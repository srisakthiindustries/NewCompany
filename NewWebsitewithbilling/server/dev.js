import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import nextEnv from '@next/env';
import pg from 'pg';

const require = createRequire(import.meta.url);
const localHosts = new Set(['127.0.0.1', 'localhost', '::1']);

function findPgCtl(version) {
  const executable = process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl';
  if (process.env.POSTGRES_BIN) return resolve(process.env.POSTGRES_BIN, executable);

  if (process.platform === 'win32' && process.env.ProgramFiles) {
    const installed = join(process.env.ProgramFiles, 'PostgreSQL', version, 'bin', executable);
    if (existsSync(installed)) return installed;
  }
  return executable;
}

async function ensureDatabase(pool) {
  const { host, port } = new pg.Client(pool.options).connectionParameters;
  try {
    await pool.query('SELECT 1');
    return;
  } catch (error) {
    if (error.code !== 'ECONNREFUSED' || !localHosts.has(host)) throw error;
  }

  const dataDir = resolve(process.env.POSTGRES_DATA_DIR || 'db_data');
  const versionFile = join(dataDir, 'PG_VERSION');
  if (!existsSync(versionFile)) {
    throw new Error(`PostgreSQL is down on ${host}:${port}. Start your PostgreSQL service or set POSTGRES_DATA_DIR to an initialized local cluster.`);
  }

  const version = readFileSync(versionFile, 'utf8').trim();
  const logFile = resolve('logs', `dev-postgres-${port}.log`);
  const startupLog = resolve('logs', `dev-pg-ctl-${port}.log`);
  mkdirSync(resolve('logs'), { recursive: true });
  console.log(`Starting PostgreSQL on ${host}:${port}...`);
  const log = openSync(startupLog, 'a');
  try {
    // Use a file for output so the PostgreSQL daemon cannot hold the launcher's pipes open.
    const pgCtl = spawn(findPgCtl(version), [
      'start', '-D', dataDir, '-l', logFile,
      '-o', `-h ${host} -p ${port}`, '-w', '-t', '60',
    ], { stdio: ['ignore', log, log], windowsHide: true });
    const [code, signal] = await once(pgCtl, 'exit');
    if (code !== 0) throw new Error(`pg_ctl exited with ${signal || `code ${code}`}.`);
  } catch (startError) {
    // Another launcher may have brought the same database up in the meantime.
    try {
      await pool.query('SELECT 1');
      return;
    } catch {
      throw new Error(`Could not start PostgreSQL. ${startError.message}\nStartup log: ${startupLog}\nDatabase log: ${logFile}`);
    }
  } finally {
    closeSync(log);
  }

  await pool.query('SELECT 1');
  console.log(`PostgreSQL is ready on ${host}:${port}.`);
}

async function main() {
  nextEnv.loadEnvConfig(process.cwd(), true);
  const { pool } = await import('./db.js');
  try {
    await ensureDatabase(pool);
  } finally {
    await pool.end();
  }

  const next = spawn(process.execPath, [
    require.resolve('next/dist/bin/next'), 'dev', '--webpack', '-p', '3000',
    ...process.argv.slice(2),
  ], { stdio: 'inherit' });
  const [code, signal] = await once(next, 'exit');
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
}

main().catch(error => {
  console.error(`Development startup failed: ${error.message}`);
  process.exitCode = 1;
});
