import express from 'express';
import { query, pool } from '../db.js';
import { authenticateAdmin } from '../middleware/auth.js';
import { configuration } from '../cms.js';
import { fail, route } from '../platform.js';

const router = express.Router();
router.use(authenticateAdmin);
const kinds = [
  'Quotation',
  'Purchase order',
  'Delivery challan',
  'Payslip',
  'Report',
  'Email'
];
const escape = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]
  );
router.get(
  '/branches',
  route(async (req, res) =>
    res.json((await query('SELECT * FROM company_branches ORDER BY name')).rows)
  )
);
router.post(
  '/branches',
  route(async (req, res) => {
    if (!req.body.name?.trim() || !req.body.address?.trim())
      throw fail(400, 'Enter the branch name and address');
    await query('INSERT INTO company_branches(name,address) VALUES($1,$2)', [
      req.body.name,
      req.body.address
    ]);
    res.sendStatus(201);
  })
);
router.get(
  '/',
  route(async (req, res) =>
    res.json(
      (
        await query(
          'SELECT id,kind,title,recipient,created_at FROM business_documents ORDER BY id DESC'
        )
      ).rows
    )
  )
);
router.post(
  '/',
  route(async (req, res) => {
    const { kind, title, recipient, body } = req.body;
    if (
      !kinds.includes(kind) ||
      ![title, recipient, body].every((s) => typeof s === 'string' && s.trim())
    )
      throw fail(400, 'Complete the document fields');
    const { rows } = await query(
      'INSERT INTO business_documents(kind,title,recipient,body,branch_id) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [kind, title, recipient, body, req.body.branch_id || null]
    );
    res.status(201).json(rows[0]);
  })
);
router.get(
  '/:id',
  route(async (req, res) => res.json({ html: await renderBusinessDocument(req.site, req.params.id) }))
);

export async function renderBusinessDocument(site, id) {
    const d = (
      await query(
        `SELECT d.*,b.address AS branch_address,(c.status='Cancelled' OR e.cancelled_at IS NOT NULL) AS cancelled,r.reversed_at,i.issuer_snapshot
        FROM business_documents d LEFT JOIN company_branches b ON b.id=d.branch_id
        LEFT JOIN erp_dispatch_challans c ON c.business_document_id=d.id
        LEFT JOIN erp_job_work_invoices e ON e.annexure_id=d.id LEFT JOIN billing_invoices i ON i.id=e.invoice_id
        LEFT JOIN erp_payment_receipts r ON r.receipt_document_id=d.id WHERE d.id=$1`,
        [id]
      )
    ).rows[0];
    if (!d) throw fail(404, 'Document unavailable');
    const company = d.issuer_snapshot || (
      await query('SELECT * FROM company_settings ORDER BY id LIMIT 1')
    ).rows[0];
    const { branding, email } = await configuration(site.websiteId);
    const name =
      company.legal_name ||
      (d.kind === 'Email' && email?.from_name) ||
      branding?.legal_name ||
      company.company_name;
    const origin = site.canonical ? 'https://' + site.canonical : '';
    const src = company.logo_url?.startsWith('/')
      ? origin + company.logo_url
      : company.logo_url;
    const html =
      '<!doctype html><html><head><meta charset="utf-8"><title>' +
      escape(d.title) +
      '</title><style>body{margin:3rem auto;padding:1rem;max-width:46rem;font:16px/1.55 system-ui;color:#172033}header{border-bottom:3px solid ' +
      (/^#[0-9a-f]{6}$/i.test(branding?.primary_color)
        ? branding.primary_color
        : '#334155') +
      '}img{max-height:70px;max-width:220px}article{white-space:pre-wrap}footer{margin-top:3rem;border-top:1px solid #ccc}</style></head><body><header>' +
      (src ? '<img alt="" src="' + escape(src) + '">' : '') +
      '<h2>' +
      escape(name) +
      '</h2><p>' +
      escape(
        [
          company.supplier_address || d.branch_address || company.address_line1,
          company.city,
          (d.kind === 'Email' && email?.reply_to) || company.email_primary
        ]
          .filter(Boolean)
          .join(' · ')
      ) +
      '</p></header><main><p>' +
      escape(d.kind) +
      ' · ' +
      escape(d.created_at.toISOString().slice(0, 10)) +
      '</p><h1>' +
      escape(d.title) +
      '</h1><p>' +
      escape(d.recipient) +
      '</p>' + (d.cancelled ? '<p><strong>Cancelled</strong></p>' : d.reversed_at ? '<p><strong>Reversed</strong></p>' : '') + '<article>' +
      escape(d.body) +
      '</article></main><footer>' +
      escape(
        (d.kind === 'Email' && email?.signature) || company.footer_text || name
      ) +
      '</footer></body></html>';
    return html;
}
export default router;
