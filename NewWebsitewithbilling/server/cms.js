import express from 'express';
import { query, pool, transaction } from './db.js';
import { authenticateAdmin } from './middleware/auth.js';
import { companySchema, fail, route } from './platform.js';

export const cms = express.Router();
const slugPattern = /^(?:\/|\/[a-z0-9]+(?:[-/][a-z0-9]+)*)$/;
const blocked =
  /^\/(?:api|admin|login|employee|customer|vendor|auditor|portal-invitation|assets|uploads)(?:\/|$)/;
export async function published(site) {
  return (
    await pool.query(
      `SELECT DISTINCT ON(slug) slug,title,blocks FROM "PageRevision" WHERE "websiteId"=$1 AND "publishAt"<=now()
    ORDER BY slug,"publishAt" DESC,id DESC`,
      [site]
    )
  ).rows;
}
export async function configuration(site) {
  const r = await pool.query(
    `SELECT w."companyId" AS company_id,b.settings AS branding,s.settings,t.settings AS theme,e.settings AS email,m."publicOrigin" FROM "Website" w
    LEFT JOIN "EmailDomainSettings" e ON e."companyId"=w."companyId" LEFT JOIN "CompanyBranding" b ON b."companyId"=w."companyId" LEFT JOIN "WebsiteSettings" s ON s."websiteId"=w.id
    LEFT JOIN "WebsiteTheme" t ON t."websiteId"=w.id LEFT JOIN "MediaDomainSettings" m ON m."websiteId"=w.id WHERE w.id=$1`,
    [site]
  );
  if (!r.rows[0]) return {};
  const { company_id: companyId, ...configuration } = r.rows[0];
  const namespace = companySchema(companyId);
  const { rows: [profile] } = await pool.query(`
    SELECT r.legal_name,r.profile->>'brand_name' AS display_name
    FROM ${namespace}.company_legal_revisions r JOIN ${namespace}.company_legal_entities e ON e.id=r.entity_id
    WHERE e.kind='operating' AND r.approved_at IS NOT NULL AND r.effective_on<=(now() AT TIME ZONE 'Asia/Kolkata')::date
    ORDER BY r.effective_on DESC,r.id DESC LIMIT 1`);
  if (profile) configuration.branding = { ...configuration.branding, ...profile };
  return configuration;
}
cms.post(
  '/submit',
  route(async (req, res) => {
    const { slug, index, answers } = req.body;
    const page = (await published(req.site.websiteId)).find(
      (p) => p.slug === slug
    );
    const block = page?.blocks[index];
    if (
      block?.type !== 'form' ||
      !answers ||
      Array.isArray(answers) ||
      typeof answers !== 'object'
    )
      throw fail(400, 'Form unavailable');
    const fields = block.value
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const values = {};
    for (const name of fields) {
      if (
        typeof answers[name] !== 'string' ||
        !answers[name].trim() ||
        answers[name].length > 4000
      )
        throw fail(400, 'Complete all fields');
      values[name] = answers[name];
    }
    await query(
      'INSERT INTO form_submissions(slug,form_name,answers) VALUES($1,$2,$3)',
      [slug, page.title, values]
    );
    res.sendStatus(201);
  })
);
cms.use(authenticateAdmin);
cms.get(
  '/submissions',
  route(async (req, res) =>
    res.json(
      (await query('SELECT * FROM form_submissions ORDER BY id DESC')).rows
    )
  )
);
cms.get(
  '/history',
  route(async (req, res) =>
    res.json(
      (
        await pool.query(
          'SELECT * FROM "PageRevision" WHERE "websiteId"=$1 ORDER BY id DESC',
          [req.site.websiteId]
        )
      ).rows
    )
  )
);
cms.post(
  '/pages',
  route(async (req, res) => {
    const { slug, title, blocks, publishAt } = req.body;
    if (
      !slugPattern.test(slug) ||
      blocked.test(slug) ||
      typeof title !== 'string' ||
      !title.trim() ||
      !Array.isArray(blocks) ||
      blocks.length > 100 ||
      blocks.some(
        (b) =>
          !b ||
          ![
            'heading',
            'text',
            'image',
            'catalogue',
            'machinery',
            'inquiry',
            'form'
          ].includes(b.type) ||
          typeof b.value !== 'string' ||
          (b.type === 'image' && !safeUrl(b.value)) ||
          (b.type === 'form' && !b.value.trim())
      )
    )
      throw fail(400, 'Invalid page or blocks');
    if (publishAt && !Number.isFinite(Date.parse(publishAt)))
      throw fail(400, 'Invalid publication time');
    await pool.query(
      'INSERT INTO "PageRevision"("websiteId",slug,title,blocks,"publishAt") VALUES($1,$2,$3,$4,$5)',
      [
        req.site.websiteId,
        slug,
        title,
        JSON.stringify(blocks),
        publishAt || null
      ]
    );
    res.sendStatus(201);
  })
);
const keys = {
  branding: [
    'invoice_terms',
    'jurisdiction',
    'legal_name',
    'display_name',
    'dark_logo',
    'login_logo',
    'registration_number',
    'factory_address',
    'whatsapp',
    'facebook',
    'linkedin',
    'instagram',
    'primary_color',
    'secondary_color',
    'accent_color',
    'typography',
    'admin_theme',
    'login_title'
  ],
  settings: [
    'seo_title',
    'description',
    'search_console',
    'navigation',
    'footer',
    'contact_label'
  ],
  email: ['from_name', 'reply_to', 'signature'],
  theme: ['website_theme']
};
function safeUrl(v) {
  return (
    typeof v === 'string' &&
    ((/^\/(?!\/)/.test(v) && !v.includes('\\')) || /^https:\/\//i.test(v))
  );
}
cms.put(
  '/configuration',
  route(async (req, res) => {
    const groups = {};
    for (const [group, fields] of Object.entries(keys)) {
      groups[group] = {};
      for (const k of fields) {
        const v = req.body[group]?.[k];
        if (v === undefined) continue;
        if (
          typeof v !== 'string' ||
          v.length > 4000 ||
          (k.endsWith('_color') && v && !/^#[0-9a-f]{6}$/i.test(v)) ||
          ([
            'dark_logo',
            'login_logo',
            'facebook',
            'instagram',
            'linkedin'
          ].includes(k) &&
            v &&
            !safeUrl(v))
        )
          throw fail(400, 'Invalid setting: ' + k);
        groups[group][k] = v;
      }
    }
    if (req.body.settings?.reference_copy) {
      const current = (await configuration(req.site.websiteId)).settings
        ?.reference_copy;
      if (current) {
        const copy = {};
        for (const [section, fields] of Object.entries(current)) {
          copy[section] = {};
          for (const k of Object.keys(fields)) {
            const value = req.body.settings.reference_copy[section]?.[k];
            if (typeof value !== 'string' || value.length > 4000)
              throw fail(400, 'Invalid website copy');
            copy[section][k] = value;
          }
        }
        groups.settings.reference_copy = copy;
      }
    }
    const origin = req.body.publicOrigin || null;
    if (origin && !/^https:\/\/[a-z0-9.-]+$/i.test(origin))
      throw fail(400, 'Use an HTTPS media hostname');
    await transaction(async (c) => {
      for (const [table, key, id, value] of [
        ['CompanyBranding', 'companyId', req.site.companyId, groups.branding],
        ['EmailDomainSettings', 'companyId', req.site.companyId, groups.email],
        ['WebsiteSettings', 'websiteId', req.site.websiteId, groups.settings],
        ['WebsiteTheme', 'websiteId', req.site.websiteId, groups.theme]
      ]) {
        await c.query(
          `INSERT INTO "${table}" ("${key}",settings) VALUES($1,$2) ON CONFLICT ("${key}") DO UPDATE SET settings="${table}".settings || excluded.settings`,
          [id, value]
        );
      }
      await c.query(
        'INSERT INTO "MediaDomainSettings" ("websiteId","publicOrigin") VALUES($1,$2) ON CONFLICT ("websiteId") DO UPDATE SET "publicOrigin"=excluded."publicOrigin"',
        [req.site.websiteId, origin]
      );
    });
    res.sendStatus(200);
  })
);
