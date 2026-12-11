import express from 'express';
import path from 'node:path';
import { pool } from './db.js';
import { resolveSite, route } from './platform.js';
import { domains, routingProbe } from './routes/domains.js';
import { cms, published } from './cms.js';
import documents from './routes/documents.js';
import complianceCertificates from './routes/compliance-certificates.js';
import auth from './routes/auth.js';
import content from './routes/content.js';
import inquiries from './routes/inquiries.js';
import billing from './routes/billing.js';
import gstCompliance from './routes/gst-compliance.js';
import companyLegal from './routes/company-legal.js';
import upload from './routes/upload.js';
import erpAccess from './routes/erp-access.js';
import erpOrders from './routes/erp-orders.js';
import erpAgreements from './routes/erp-agreements.js';
import erpCommercialFiles from './routes/erp-commercial-files.js';
import erpCrm from './routes/erp-crm.js';
import erpSamples from './routes/erp-samples.js';
import erpProcessPlans from './routes/erp-process-plans.js';
import erpInstruments from './routes/erp-instruments.js';
import erpNonconformance from './routes/erp-nonconformance.js';
import erpTraceability from './routes/erp-traceability.js';
import erpDrawingFiles from './routes/erp-drawing-files.js';
import erpMaterials from './routes/erp-materials.js';
import erpProduction from './routes/erp-production.js';
import erpDispatch from './routes/erp-dispatch.js';
import erpBilling from './routes/erp-billing.js';
import erpPayments from './routes/erp-payments.js';
import erpReconciliation from './routes/erp-reconciliation.js';
import erpPortal from './routes/erp-portal.js';
import erpDashboard from './routes/erp-dashboard.js';
import erpSearch from './routes/erp-search.js';
import erpAutomation from './routes/erp-automation.js';
import erpReports from './routes/erp-reports.js';

const root = process.cwd();
const app = express();
app.disable('x-powered-by');
app.get(
  ['/api/health', '/api/v1/health'],
  route(async (req, res) => {
    await pool.query('SELECT 1');
    res.json({
      status: 'UP',
      system: process.env.APP_NAME || 'Enterprise ERP',
      uptimeSeconds: Math.floor(process.uptime())
    });
  })
);
app.get('/.well-known/website-routing', routingProbe);
app.use(resolveSite, express.json({ limit: '2mb' }));
const api = express.Router();
for (const [name, router] of Object.entries({
  auth,
  content,
  inquiries,
  billing,
  gst: gstCompliance,
  'company/legal': companyLegal,
  upload,
  domains,
  cms,
  documents,
  'compliance/certificates': complianceCertificates,
  'erp/access': erpAccess,
  'erp/customer-agreements': erpAgreements,
  'erp/commercial-files': erpCommercialFiles,
  'erp/crm': erpCrm,
  'erp/samples': erpSamples,
  'erp/process-plans': erpProcessPlans,
  'erp/instruments': erpInstruments,
  'erp/nonconformances': erpNonconformance,
  'erp/traceability': erpTraceability,
  'erp/drawing-files': erpDrawingFiles,
  'erp/materials': erpMaterials,
  'erp/production': erpProduction,
  'erp/dispatch': erpDispatch,
  'erp/billing': erpBilling,
  'erp/payments': erpPayments,
  'erp/reconciliation': erpReconciliation,
  'erp/portal': erpPortal,
  'erp/dashboard': erpDashboard,
  'erp/search': erpSearch,
  'erp/automation': erpAutomation,
  'erp/reports': erpReports,
  erp: erpOrders
}))
  api.use('/' + name, router);
app.use(['/api/v1', '/api'], api);
app.use('/api', (req, res) => res.sendStatus(404));
app.use(
  '/assets',
  express.static(path.join(root, 'public/assets'))
);
app.use(
  '/uploads',
  (req, res, next) => (req.site.websiteId === 1 ? next() : res.sendStatus(404)),
  express.static(path.join(root, 'public/uploads'), { fallthrough: false })
);
const escape = (value) =>
  String(value || '').replace(
    /[&<>"']/g,
    (ch) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        ch
      ]
  );
app.get('/robots.txt', (req, res) =>
  res
    .type('text')
    .send(
      'User-agent: *\nAllow: /\n' +
        ['admin', 'api', 'login', 'employee', 'customer', 'vendor', 'auditor', 'portal-invitation']
          .map((x) => 'Disallow: /' + x)
          .join('\n') +
        (req.site.canonical
          ? '\nSitemap: https://' + req.site.canonical + '/sitemap.xml'
          : '')
    )
);
app.get(
  '/sitemap.xml',
  route(async (req, res) => {
    const pages = await published(req.site.websiteId);
    const paths = new Set(['/', ...pages.map((p) => p.slug)]);
    const origin = req.site.canonical ? 'https://' + req.site.canonical : '';
    res
      .type('xml')
      .send(
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          (origin
            ? [...paths]
                .map((p) => '<url><loc>' + escape(origin + p) + '</loc></url>')
                .join('')
            : '') +
          '</urlset>'
      );
  })
);
app.use((err, req, res, next) => {
  console.error(err.message);
  res
    .status(err.status || 500)
    .json({
      message:
        err.status && err.status < 500 ? err.message : 'Service unavailable'
    });
});
export default app;
