import express from 'express';
import { randomBytes } from 'node:crypto';
import dns from 'node:dns/promises';
import https from 'node:https';
import bcrypt from 'bcryptjs';
import { pool, transaction } from '../db.js';
import { authenticateAdmin } from '../middleware/auth.js';
import {
  environment,
  hostname,
  fail,
  route,
  setupCompany,
  setupSite
} from '../platform.js';

export const domains = express.Router();
domains.use(authenticateAdmin, (req, res, next) =>
  req.user.role === 'superadmin' ? next() : res.sendStatus(403)
);
const central = (req) =>
  req.site.companyId === 1 && process.env.MULTI_COMPANY === 'true';
async function allowedSites(req) {
  return (
    await pool.query(
      'SELECT * FROM "Website" WHERE $1 OR "companyId"=$2 ORDER BY id',
      [central(req), req.site.companyId]
    )
  ).rows;
}
domains.get(
  '/',
  route(async (req, res) => {
    const sites = await allowedSites(req);
    const ids = sites.map((s) => s.id);
    const records = await pool.query(
      'SELECT * FROM "WebsiteDomain" WHERE "websiteId"=ANY($1) AND environment=$2 ORDER BY id',
      [ids, environment()]
    );
    const events = await pool.query(
      `SELECT v.*,d.domain FROM "DomainVerification" v JOIN "WebsiteDomain" d ON d.id=v."domainId"
    WHERE d."websiteId"=ANY($1) AND d.environment=$2 ORDER BY v.id DESC LIMIT 100`,
      [ids, environment()]
    );
    res.json({
      sites,
      domains: records.rows,
      events: events.rows,
      ingress: process.env.DOMAIN_INGRESS || '',
      multiCompany: central(req),
      multiSite: process.env.MULTI_WEBSITE === 'true'
    });
  })
);
domains.post(
  '/sites',
  route(async (req, res) => {
    const { name, newCompany, email, password } = req.body;
    if (!String(name || '').trim()) throw fail(400, 'Enter a website name');
    if (newCompany ? !central(req) : process.env.MULTI_WEBSITE !== 'true')
      throw fail(403, 'Feature disabled');
    if (
      newCompany &&
      (!email || typeof password !== 'string' || password.length < 12)
    )
      throw fail(
        400,
        'Provide an administrator email and a password of at least 12 characters'
      );
    await transaction(async (c) => {
      let company = req.site.companyId;
      if (newCompany) {
        const r = await c.query(
          `WITH n AS (SELECT nextval(pg_get_serial_sequence('public."Company"','id')) AS id)
        INSERT INTO public."Company"(id,name,"tenantId") SELECT id,$1,id FROM n RETURNING id`,
          [name]
        );
        company = r.rows[0].id;
        await setupCompany(c, company, name);
        await c.query(
          "INSERT INTO admin_users(username,email,password_hash,role,full_name) VALUES($1,$1,$2,'superadmin','Administrator')",
          [email, await bcrypt.hash(password, 12)]
        );
      }
      const site = await c.query(
        'INSERT INTO public."Website"(name,"companyId") VALUES($1,$2) RETURNING id',
        [name, company]
      );
      await setupSite(c, site.rows[0].id);
    });
    res.sendStatus(201);
  })
);
domains.post(
  '/',
  route(async (req, res) => {
    const site = (await allowedSites(req)).find(
      (s) => s.id === Number(req.body.websiteId)
    );
    const domain = hostname(req.body.domain);
    if (!site) throw fail(403, 'Website unavailable');
    if (
      !domain ||
      !domain.includes('.') ||
      /^\d+[.\d]+$/.test(domain) ||
      (domain === hostname(process.env.DEFAULT_DOMAIN) && site.id !== 1)
    )
      throw fail(400, 'Enter a custom DNS hostname');
    const landing = req.body.landingPath || '/';
    if (
      !['/', '/admin', '/login', '/employee', '/customer', '/vendor'].includes(
        landing
      )
    )
      throw fail(400, 'Invalid landing route');
    const type = req.body.domainType;
    if (!['custom', 'subdomain', 'alias', 'www', 'apex'].includes(type))
      throw fail(400, 'Invalid domain type');
    await transaction(async (c) => {
      const result = await c.query(
        `INSERT INTO "WebsiteDomain" ("companyId","tenantId","websiteId",domain,"domainType",environment,"verificationToken","verificationStatus","dnsStatus","sslStatus",status,"landingPath")
      VALUES($1,$1,$2,$3,$4,$5,$6,'pending','pending','pending','pending',$7) ON CONFLICT(domain) DO NOTHING RETURNING id`,
        [
          site.companyId,
          site.id,
          domain,
          type,
          environment(),
          randomBytes(32).toString('hex'),
          landing
        ]
      );
      if (!result.rowCount) throw fail(409, 'Domain already assigned');
      await audit(c, result.rows[0].id, 'requested', req);
    });
    res.sendStatus(201);
  })
);
const audit = (c, id, action, req) =>
  c.query(
    'INSERT INTO "DomainVerification" ("domainId",action,actor) VALUES($1,$2,$3)',
    [id, action, req.user.username]
  );

async function ownership(d) {
  const records = await dns
    .resolveTxt('_website-verification.' + d.domain)
    .catch(() => []);
  if (!records.some((record) => record.join('') === d.verificationToken))
    throw fail(409, 'DNS TXT ownership record is missing');
}
async function readiness(d) {
  const ingress = hostname(process.env.DOMAIN_INGRESS);
  if (!ingress) throw fail(409, 'Configure the approved ingress hostname');
  const aliases = await dns.resolveCname(d.domain).catch(() => []);
  if (!aliases.some((alias) => hostname(alias) === ingress)) {
    const addresses = async (host) =>
      (
        await Promise.all([
          dns.resolve4(host).catch(() => []),
          dns.resolve6(host).catch(() => [])
        ])
      ).flat();
    const [actual, expected] = await Promise.all([
      addresses(d.domain),
      addresses(ingress)
    ]);
    if (!actual.length || actual.some((ip) => !expected.includes(ip)))
      throw fail(409, 'DNS must point to the configured ingress');
  }
  await new Promise((resolve, reject) => {
    const request = https.get(
      {
        hostname: ingress,
        servername: d.domain,
        headers: { Host: d.domain },
        path: '/.well-known/website-routing',
        timeout: 5000
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (part) => {
          if (body.length < 256) body += part;
        });
        response.on('error', reject);
        response.on('end', () =>
          response.statusCode === 200 && body === d.verificationToken
            ? resolve()
            : reject(fail(409, 'HTTPS routing check failed'))
        );
      }
    );
    request.on('error', () =>
      reject(fail(409, 'Certificate or ingress check failed'))
    );
    request.on('timeout', () => request.destroy());
  });
}
export const routingProbe = route(async (req, res) => {
  const host = hostname(req.headers.host);
  const r = await pool.query(
    'SELECT "verificationToken" FROM "WebsiteDomain" WHERE domain=$1 AND environment=$2 AND "verificationStatus"=\'verified\'',
    [host, environment()]
  );
  if (!r.rowCount) return res.sendStatus(404);
  res.type('text').send(r.rows[0].verificationToken);
});
domains.post(
  '/:id/:action',
  route(async (req, res) => {
    const { id, action } = req.params;
    const sites = await allowedSites(req);
    const r = await pool.query(
      'SELECT * FROM "WebsiteDomain" WHERE id=$1 AND "websiteId"=ANY($2) AND environment=$3',
      [id, sites.map((s) => s.id), environment()]
    );
    const d = r.rows[0];
    if (!d) throw fail(404, 'Domain unavailable');
    if (action === 'activate' && d.verificationStatus !== 'verified')
      throw fail(409, 'Verify ownership before activation');
    if (['verify', 'activate', 'primary'].includes(action)) await ownership(d);
    if (['activate', 'primary'].includes(action)) {
      const approved = await pool.query(
        'SELECT 1 FROM "DomainVerification" WHERE "domainId"=$1 AND action=$2',
        [id, 'infrastructure-approved']
      );
      if (!approved.rowCount)
        throw fail(409, 'Infrastructure operator approval is required');
      await readiness(d);
    }
    await transaction(async (c) => {
      await c.query('SELECT id FROM "Website" WHERE id=$1 FOR UPDATE', [
        d.websiteId
      ]);
      const current = (
        await c.query('SELECT * FROM "WebsiteDomain" WHERE id=$1 FOR UPDATE', [
          id
        ])
      ).rows[0];
      const primary = (
        await c.query(
          'SELECT id FROM "WebsiteDomain" WHERE "websiteId"=$1 AND environment=$2 AND "isPrimary"',
          [d.websiteId, environment()]
        )
      ).rows[0];
      switch (action) {
        case 'verify':
          await c.query(
            'UPDATE "WebsiteDomain" SET "verificationStatus"=\'verified\',"verifiedAt"=now() WHERE id=$1',
            [id]
          );
          break;
        case 'activate':
          await c.query(
            'UPDATE "WebsiteDomain" SET status=\'active\',"sslStatus"=\'ready\',"dnsStatus"=\'ready\',"activatedAt"=now(),"isPrimary"=$2 WHERE id=$1',
            [id, !primary || current.isPrimary]
          );
          break;
        case 'primary':
          if (current.status !== 'active')
            throw fail(409, 'Activate the domain first');
          await c.query(
            'UPDATE "WebsiteDomain" SET "isPrimary"=false WHERE id=$1',
            [primary?.id]
          );
          await c.query('DELETE FROM "DomainRedirect" WHERE "domainId"=$1', [
            id
          ]);
          await c.query(
            'UPDATE "WebsiteDomain" SET "isPrimary"=true WHERE id=$1',
            [id]
          );
          break;
        case 'redirect':
        case 'deactivate':
          if (!primary || current.isPrimary || current.status !== 'active')
            throw fail(409, 'A verified alternate primary is required');
          if (action === 'redirect')
            await c.query(
              'INSERT INTO "DomainRedirect" VALUES($1,now()) ON CONFLICT DO NOTHING',
              [id]
            );
          else {
            await c.query('DELETE FROM "DomainRedirect" WHERE "domainId"=$1', [
              id
            ]);
            await c.query(
              'UPDATE "WebsiteDomain" SET status=\'inactive\' WHERE id=$1',
              [id]
            );
          }
          break;
        case 'stop-redirect':
          await c.query('DELETE FROM "DomainRedirect" WHERE "domainId"=$1', [
            id
          ]);
          break;
        default:
          throw fail(400, 'Unknown domain action');
      }
      await c.query(
        'UPDATE "WebsiteDomain" SET "updatedAt"=now() WHERE id=$1',
        [id]
      );
      await audit(c, id, action, req);
    });
    res.sendStatus(200);
  })
);
