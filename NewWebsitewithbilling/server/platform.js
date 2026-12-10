import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { pool, transaction, siteContext } from './db.js';
import { freezeLegacyInvoiceIssuers } from './company-identity.js';

const schema = (name) =>
  fs.readFileSync(path.join(process.cwd(), 'server', name + '.sql'), 'utf8');
export const environment = () =>
  process.env.APP_ENV || process.env.NODE_ENV || 'development';
export const companySchema = (id) =>
  id === 1 ? 'public' : 'company_' + Number(id);
export const websiteSchema = (id) =>
  id === 1 ? 'public' : 'site_' + Number(id);
export const fail = (status, message) =>
  Object.assign(new Error(message), { status });
export const route = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

export function hostname(value) {
  const domain = String(value || '')
    .toLowerCase()
    .replace(/\.$/, '');
  if (
    domain.length > 253 ||
    !domain
      .split('.')
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    return null;
  return domain;
}

export async function setupCompany(client, id, name, createProfile = true) {
  const ns = companySchema(id);
  await client.query('CREATE SCHEMA IF NOT EXISTS ' + ns);
  await client.query('SET LOCAL search_path TO ' + ns);
  await client.query(schema('company'));
  await client.query(schema('erp-expanded-roles'));
  await client.query(schema('erp-order-details'));
  await client.query(schema('erp-commercial'));
  await client.query(schema('erp-crm'));
  await client.query(schema('erp-samples'));
  await client.query(schema('erp-quotation-details'));
  await client.query(schema('erp-materials'));
  await client.query(schema('erp-material-ownership'));
  await client.query(schema('erp-production'));
  await client.query(schema('erp-process-plans'));
  await client.query(schema('erp-operation-quality'));
  await client.query(schema('erp-operation-entry-details'));
  await client.query(schema('erp-calibration'));
  await client.query(schema('erp-final-inspection-details'));
  await client.query(schema('erp-nonconformance'));
  await client.query(schema('erp-dispatch'));
  await client.query(schema('erp-dispatch-details'));
  await client.query(schema('erp-returns'));
  await client.query(schema('erp-automation'));
  await client.query(schema('compliance-certificates'));
  await client.query(schema('gst-compliance'));
  await client.query(schema('company-legal'));
  if (createProfile)
    await client.query(
      'INSERT INTO company_settings (company_name) SELECT $1 WHERE NOT EXISTS (SELECT 1 FROM company_settings)',
      [name]
    );
  await freezeLegacyInvoiceIssuers(client, id);
}
export async function setupSite(client, id) {
  const ns = websiteSchema(id);
  await client.query('CREATE SCHEMA IF NOT EXISTS ' + ns);
  await client.query('SET LOCAL search_path TO ' + ns);
  await client.query(schema('site'));
}
export async function initializePlatform({ referenceImport = false } = {}) {
  await transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(59210307)');
    await client.query('SET LOCAL search_path TO public');
    const previous = await client.query(
      'SELECT to_regclass($1) IS NULL AS fresh',
      ['public."Website"']
    );
    if (
      referenceImport &&
      (
        await client.query(
          "SELECT to_regclass('public.company_settings') AS existing"
        )
      ).rows[0].existing
    ) {
      throw new Error('Reference import requires a new database');
    }
    await client.query(schema('registry'));
    const name = process.env.DEFAULT_COMPANY_NAME || 'Company';
    await client.query(
      'INSERT INTO "Company" ("tenantId",name) SELECT 1,$1 WHERE NOT EXISTS (SELECT 1 FROM "Company")',
      [name]
    );
    await client.query(
      'INSERT INTO "Website" ("companyId",name) SELECT 1,$1 WHERE NOT EXISTS (SELECT 1 FROM "Website")',
      [name]
    );
    await setupCompany(client, 1, name, !referenceImport);
    await setupSite(client, 1);
    if (referenceImport) await referenceImport(client);
    const legacy = await client.query('SELECT 1 FROM hero_content LIMIT 1');
    if (referenceImport || (previous.rows[0].fresh && legacy.rowCount)) {
      const copy = JSON.parse(
        fs.readFileSync(
          path.join(process.cwd(), 'server/reference-copy.json'),
          'utf8'
        )
      );
      await client.query(
        `INSERT INTO public."WebsiteSettings" ("websiteId", settings) VALUES (1,$1)
        ON CONFLICT ("websiteId") DO UPDATE SET settings=public."WebsiteSettings".settings || excluded.settings
        WHERE NOT public."WebsiteSettings".settings ? 'reference_copy'`,
        [{ reference_copy: copy }]
      );
    }
    if (previous.rows[0].fresh) {
      await client.query(
        'UPDATE public."Company" SET name=(SELECT company_name FROM public.company_settings ORDER BY id LIMIT 1) WHERE id=1'
      );
      await client.query(
        'UPDATE public."Website" SET name=(SELECT name FROM public."Company" WHERE id=1) WHERE id=1'
      );
    }
    const companies = await client.query(
      'SELECT id,name FROM public."Company" WHERE id<>1'
    );
    for (const c of companies.rows) await setupCompany(client, c.id, c.name);
    const sites = await client.query(
      'SELECT id FROM public."Website" WHERE id<>1'
    );
    for (const site of sites.rows) await setupSite(client, site.id);
    await client.query('SET LOCAL search_path TO public');
    if (process.env.ADMIN_PASSWORD && process.env.ADMIN_EMAIL) {
      const { rowCount } = await client.query(
        'SELECT 1 FROM admin_users LIMIT 1'
      );
      if (!rowCount)
        await client.query(
          `INSERT INTO admin_users (username,email,password_hash,role,full_name)
        VALUES ($1,$2,$3,'superadmin','Administrator')`,
          [
            process.env.ADMIN_USERNAME || 'admin',
            process.env.ADMIN_EMAIL,
            await bcrypt.hash(process.env.ADMIN_PASSWORD, 12)
          ]
        );
    }
  });
}

export async function resolveRequestSite(headers, pathname, requestUrl) {
  const match = /^([a-z0-9.-]+)(?::\d{1,5})?$/i.exec(headers.host || '');
  const host = hostname(match?.[1]);
  if (!host) throw fail(421, 'Unknown website');
  const { rows } = await pool.query(
    `SELECT d.*, r."approvedAt", p.domain AS canonical
    FROM "WebsiteDomain" d LEFT JOIN "DomainRedirect" r ON r."domainId"=d.id
    LEFT JOIN "WebsiteDomain" p ON p."websiteId"=d."websiteId" AND p.environment=d.environment AND p."isPrimary" AND p.status='active'
    WHERE d.domain=$1`,
    [host]
  );
  let domain = rows[0];
  const bootstrap = hostname(process.env.DEFAULT_DOMAIN);
  if (
    domain?.status === 'pending' &&
    domain.domain === bootstrap &&
    domain.websiteId === 1 &&
    domain.environment === environment()
  )
    domain = null;
  if (
    domain &&
    (domain.environment !== environment() || domain.status !== 'active')
  )
    throw fail(421, 'Inactive website');
  if (!domain) {
    const local =
      process.env.NODE_ENV !== 'production' &&
      ['127.0.0.1', 'localhost'].includes(host);
    if (host !== bootstrap && !local) throw fail(421, 'Unknown website');
    const primary = await pool.query(
      'SELECT domain FROM "WebsiteDomain" WHERE "websiteId"=1 AND environment=$1 AND "isPrimary" AND status=\'active\'',
      [environment()]
    );
    domain = {
      websiteId: 1,
      companyId: 1,
      canonical: primary.rows[0]?.domain || bootstrap
    };
  }
  if (domain.approvedAt && domain.canonical && domain.canonical !== host)
    return { status: 301, destination: 'https://' + domain.canonical + requestUrl };
  if (
    process.env.TRUST_INGRESS === 'true' &&
    headers['x-forwarded-proto'] !== 'https'
  )
    return { status: 308, destination: 'https://' + host + requestUrl };
  if (pathname === '/' && domain.landingPath && domain.landingPath !== '/')
    return { status: 302, destination: domain.landingPath };
  return {
    site: {
      ...domain,
      host,
      searchPath: [
        websiteSchema(domain.websiteId),
        companySchema(domain.companyId)
      ].join(',')
    }
  };
}

export const resolveSite = route(async (req, res, next) => {
  const { site, status, destination } = await resolveRequestSite(
    req.headers, req.path, req.originalUrl
  );
  if (destination) return res.redirect(status, destination);
  req.site = site;
  res.set('Cache-Control', 'no-store');
  siteContext.run(req.site, next);
});
