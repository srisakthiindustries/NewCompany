import express from 'express';
import multer from 'multer';
import { authenticateUser } from '../session.js';
import { companyTransaction, recordErpAudit, requireBranchRole } from '../erp-access.js';
import { date, decimal, id, text } from '../erp-input.js';
import { fail, route } from '../platform.js';
import { gstTreatment, isGstin } from '../../src/services/gst-treatments.js';
import { engineeringFileType } from '../storage.js';
import { invoiceIssuer } from '../company-identity.js';

const router = express.Router();
router.use(authenticateUser);
const upload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: 10 * 1024 * 1024 + 1, fields: 3 } }).single('file');
const targets = {
  customers: { table: 'billing_customers', column: 'customer_id', kinds: ['SEZ approval', 'Authorised operations', 'Customer LUT reference', 'Merchant exporter registration', 'IGST-paid eligibility', 'Supporting document'] },
  vendors: { table: 'billing_vendors', column: 'vendor_id', kinds: ['SEZ approval', 'Authorised operations', 'Vendor LUT reference', 'Merchant exporter registration', 'Purchase tax invoice', 'Supporting document'] },
  invoices: { table: 'billing_invoices', column: 'invoice_id', kinds: ['IEC certificate', 'Commercial invoice', 'Packing list', 'Shipping bill', 'Bill of export', 'Bill of lading / Airway bill', 'Certificate of origin', 'SEZ endorsement', 'Proof of export', 'Foreign payment realisation', 'Merchant exporter evidence', 'Refund claim (RFD-01)', 'Credit note reference', 'Debit note reference'] },
  luts: { table: 'gst_luts', column: 'lut_id', kinds: ['LUT acknowledgement'] }
};
const accounts = ['accounts'];

function requireAdmin(user) {
  if (!['admin', 'superadmin'].includes(user.role)) throw fail(403, 'Administrator access is required.');
}

const luts = `SELECT l.*, b.name AS branch_name,
  l.filed_on::text AS filed_on,l.valid_from::text AS valid_from,l.valid_until::text AS valid_until,
  creator.username AS created_by_name, updater.username AS updated_by_name,
  CASE WHEN l.valid_until < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'Expired'
       WHEN l.approved_at IS NOT NULL AND l.valid_from <= (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'Active'
       ELSE 'Not Filed' END AS status,
  l.valid_until - (now() AT TIME ZONE 'Asia/Kolkata')::date AS days_remaining
  FROM gst_luts l JOIN company_branches b ON b.id=l.branch_id
  LEFT JOIN admin_users creator ON creator.id=l.created_by
  LEFT JOIN admin_users updater ON updater.id=l.updated_by`;

router.get('/outward', route(async (req, res) => {
  requireAdmin(req.user);
  const start = date(req.query.start, 'period start');
  const end = date(req.query.end, 'period end');
  if (end < start) throw fail(400, 'The period end must follow the start date.');
  const { rows } = await companyTransaction(req.site, (client) => client.query(
    `SELECT i.invoice_number,i.invoice_date::text AS invoice_date,i.customer_name,i.customer_gstin,
      i.gst_details->>'supplier_gstin' AS supplier_gstin,i.gst_details->>'gstr1' AS gstr1,
      i.gst_details->>'gstr3b' AS gstr3b,i.gst_details->>'einvoice_supply_type' AS einvoice_type,
      i.gst_details->>'refund_tracking' AS refund_tracking,
      nullif(i.gst_details->>'merchant_export_due_on','') AS merchant_export_due_on,
      EXISTS (SELECT 1 FROM gst_documents f WHERE f.invoice_id=i.id AND f.kind='Proof of export' AND f.status='Verified') AS export_proof_verified,
      i.subtotal,i.total_igst,i.total_cgst,i.total_sgst
    FROM billing_invoices i LEFT JOIN erp_job_work_invoices e ON e.invoice_id=i.id
    WHERE i.invoice_date BETWEEN $1 AND $2 AND e.cancelled_at IS NULL ORDER BY i.invoice_date,i.id`, [start, end]
  ));
  res.json(rows);
}));

router.get('/purchase-reviews', route(async (req, res) => {
  const branch = id(req.query.branch);
  res.json(await companyTransaction(req.site, async (client) => {
    await requireBranchRole(client, req.user, branch, accounts);
    const { rows: receipts } = await client.query(`
      SELECT i.id,i.inward_number,v.vendor_name,v.gstin FROM erp_material_inwards i
      JOIN billing_vendors v ON v.id=i.vendor_id AND i.ownership='company'
      WHERE i.branch_id=$1 AND i.confirmed_at IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM gst_purchase_reviews r WHERE r.inward_id=i.id)
      ORDER BY i.id DESC`, [branch]);
    const { rows: reviews } = await client.query(`
      SELECT r.*, r.invoice_date::text AS invoice_date,v.vendor_name,i.inward_number,u.username AS reviewer
      FROM gst_purchase_reviews r JOIN billing_vendors v ON v.id=r.vendor_id
      JOIN erp_material_inwards i ON i.id=r.inward_id JOIN admin_users u ON u.id=r.reviewed_by
      WHERE r.branch_id=$1 ORDER BY r.invoice_date DESC,r.id DESC`, [branch]);
    return { receipts, reviews };
  }));
}));

const savePurchaseReview = route(async (req, res) => {
  const reviewId = req.params.id ? id(req.params.id) : null;
  const body = req.body;
  const inward = id(body.inward_id);
  const invoice = text(body.invoice_reference, 'supplier invoice reference', true, 100);
  const issued = date(body.invoice_date, 'supplier invoice date');
  const year = Number(issued.slice(0, 4)) - (Number(issued.slice(5, 7)) < 4 ? 1 : 0);
  const invoiceGst = decimal(body.invoice_gst, 'supplier invoice GST', 12, 2);
  const credit = decimal(body.eligible_itc || '0', 'eligible input tax credit', 12, 2);
  const reference = text(body.gstr2b_reference, 'GSTR-2B document reference', false, 150);
  const notes = text(body.notes, 'eligibility review notes', false, 4000);
  if (!['Pending', 'Eligible', 'Ineligible'].includes(body.status)) throw fail(400, 'Select an ITC review status.');
  if (Number(credit) > Number(invoiceGst) || (body.status !== 'Eligible' && Number(credit) !== 0))
    throw fail(400, 'Eligible ITC must be within the invoice GST and requires an eligible review.');
  try {
    const result = await companyTransaction(req.site, async (client) => {
      const { rows: [receipt] } = await client.query(`
        SELECT i.vendor_id,i.branch_id,v.gstin,v.gst_treatment FROM erp_material_inwards i
        JOIN billing_vendors v ON v.id=i.vendor_id WHERE i.id=$1 AND i.ownership='company' AND i.confirmed_at IS NOT NULL FOR SHARE OF i,v`, [inward]);
      if (!receipt) throw fail(400, 'Choose a confirmed company material receipt linked to a vendor.');
      await requireBranchRole(client, req.user, receipt.branch_id, accounts);
      if (body.status === 'Eligible') {
        const treatment = gstTreatment(receipt.gst_treatment);
        if (!isGstin(receipt.gstin) || !treatment || ['composition', 'unregistered', 'consumer', 'overseas'].includes(treatment))
          throw fail(400, 'Only a GST-registered vendor eligible to charge GST can be reviewed through this tax invoice register.');
        const evidence = await client.query(
          "SELECT 1 FROM gst_documents WHERE vendor_id=$1 AND kind='Purchase tax invoice' AND reference=$2 AND status='Verified' AND contents IS NOT NULL",
          [receipt.vendor_id, invoice]
        );
        if (!evidence.rowCount || !reference || !notes || Number(credit) <= 0)
          throw fail(409, 'Verify the supplier invoice PDF, record the GSTR-2B match and document the eligibility checks.');
      }
      const params = [inward, receipt.vendor_id, receipt.branch_id, invoice, issued, year, invoiceGst, credit, reference, body.status, notes, req.user.id, receipt.gstin];
      const { rows: [record] } = reviewId
        ? await client.query(`UPDATE gst_purchase_reviews SET
            invoice_reference=$4,invoice_date=$5,financial_year=$6,invoice_gst=$7,eligible_itc=$8,
            gstr2b_reference=$9,status=$10,notes=$11,reviewed_by=$12,vendor_gstin=$13,reviewed_at=now()
          WHERE inward_id=$1 AND vendor_id=$2 AND branch_id=$3 AND id=$14 RETURNING *`, [...params, reviewId])
        : await client.query(`INSERT INTO gst_purchase_reviews(inward_id,vendor_id,branch_id,invoice_reference,invoice_date,financial_year,invoice_gst,
            eligible_itc,gstr2b_reference,status,notes,reviewed_by,vendor_gstin)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`, params);
      if (!record) throw fail(404, 'Purchase GST review not found.');
      await recordErpAudit(client, { actorId: req.user.id, branchId: receipt.branch_id, action: reviewId ? 'update' : 'create', entity: 'gst_purchase_review',
        reference: record.id, updatedValues: { invoice_reference: invoice, invoice_gst: invoiceGst, eligible_itc: credit, status: record.status },
        reason: notes || 'Record supplier GST invoice review' });
      return record;
    });
    res.status(reviewId ? 200 : 201).json(result);
  } catch (error) {
    if (error.code === '23505') throw fail(409, 'This receipt or supplier invoice already has a GST review.');
    throw error;
  }
});
router.post('/purchase-reviews', savePurchaseReview);
router.patch('/purchase-reviews/:id', savePurchaseReview);

router.get('/luts', route(async (req, res) => {
  const admin = ['admin', 'superadmin'].includes(req.user.role);
  if (!admin && req.user.role !== 'employee') throw fail(403, 'Finance access is required.');
  res.json(await companyTransaction(req.site, async (client) => {
    const scoped = admin ? '' : " WHERE EXISTS (SELECT 1 FROM erp_branch_roles r WHERE r.branch_id=b.id AND r.user_id=$1 AND r.role='accounts')";
    const params = admin ? [] : [req.user.id];
    const { rows: branches } = await client.query('SELECT b.id,b.name,b.gstin FROM company_branches b' + scoped + ' ORDER BY b.name', params);
    if (!admin && !branches.length) throw fail(403, 'Finance access is required.');
    const { rows: records } = await client.query(luts + scoped + ' ORDER BY l.financial_year DESC,l.id DESC', params);
    return { branches, records };
  }));
}));

router.patch('/branches/:id', route(async (req, res) => {
  requireAdmin(req.user);
  const branch = id(req.params.id);
  const gstin = text(req.body?.gstin, 'branch GSTIN', true, 15).toUpperCase();
  if (!isGstin(gstin)) throw fail(400, 'Enter a valid branch GSTIN.');
  const result = await companyTransaction(req.site, async (client) => {
    const { rows: [updated] } = await client.query('UPDATE company_branches SET gstin=$2 WHERE id=$1 RETURNING id,name,gstin', [branch, gstin]);
    if (!updated) throw fail(404, 'Branch not found.');
    await recordErpAudit(client, { actorId: req.user.id, branchId: branch, action: 'register', entity: 'branch_gst', reference: branch, updatedValues: { gstin }, reason: 'Configured branch GST registration' });
    return updated;
  });
  res.json(result);
}));

const saveLut = route(async (req, res) => {
  const existingId = req.params.id ? id(req.params.id) : null;
  const branch = id(req.body?.branch_id);
  const year = Number(req.body.financial_year);
  if (!Number.isInteger(year) || year < 2017 || year > 2200)
    throw fail(400, 'Enter the start year of the financial year.');
  const arn = text(req.body.arn, 'LUT ARN', false, 100).toUpperCase() || null;
  const filed = req.body.filed_on ? date(req.body.filed_on, 'filing date') : null;
  const starts = req.body.valid_from ? date(req.body.valid_from, 'valid from') : filed;
  const ends = `${year + 1}-03-31`;
  if (starts && (starts < `${year}-04-01` || starts > ends || (filed && starts < filed)))
    throw fail(400, 'LUT validity must start in the selected financial year on or after filing.');
  if (filed && filed > ends) throw fail(400, 'The filing date falls after the financial year.');
  const remarks = text(req.body.remarks, 'remarks', false, 4000);
  try {
    const record = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branch, accounts);
      const { rows: [registration] } = await client.query(
        'SELECT gstin FROM company_branches WHERE id=$1 FOR SHARE', [branch]
      );
      if (!isGstin(registration?.gstin)) throw fail(400, 'Configure the branch GSTIN before recording an LUT.');
      const issuer = await invoiceIssuer(client, req.site.companyId, filed || starts || `${year}-04-01`, branch);
      if (issuer.source === 'approved_profile' && registration.gstin.slice(2, 12) !== issuer.pan)
        throw fail(409, 'The branch GSTIN belongs to a different legal entity.');
      if (existingId) {
        const { rows: [existing] } = await client.query('SELECT * FROM gst_luts WHERE id=$1 FOR UPDATE', [existingId]);
        if (!existing) throw fail(404, 'LUT not found.');
        if (existing.branch_id !== branch || existing.gstin !== registration.gstin || existing.financial_year !== year)
          throw fail(409, 'The branch, GSTIN and financial year identify this LUT.');
        if (existing.approved_at) throw fail(409, 'Approved LUT records cannot be edited.');
        await client.query('UPDATE gst_luts SET arn=$2,filed_on=$3,valid_from=$4,remarks=$5,updated_by=$6,updated_at=now() WHERE id=$1',
          [existingId, arn, filed, starts, remarks, req.user.id]);
      }
      const lutId = existingId || (await client.query(
        'INSERT INTO gst_luts(branch_id,company_name,gstin,financial_year,arn,filed_on,valid_from,valid_until,remarks,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING id',
        [branch, issuer.legal_name, registration.gstin, year, arn, filed, starts, ends, remarks, req.user.id]
      )).rows[0]?.id;
      await recordErpAudit(client, { actorId: req.user.id, branchId: branch, action: existingId ? 'update' : 'create', entity: 'gst_lut', reference: lutId, updatedValues: { arn, filed_on: filed, valid_from: starts, valid_until: ends }, reason: 'Record GST LUT filing details' });
      return (await client.query(luts + ' WHERE l.id=$1', [lutId])).rows[0];
    });
    res.status(existingId ? 200 : 201).json(record);
  } catch (error) {
    if (error.code === '23505') throw fail(409, 'An LUT already exists for this GSTIN and financial year.');
    throw error;
  }
});

router.post('/luts', saveLut);
router.patch('/luts/:id', saveLut);

router.post('/luts/:id/approve', route(async (req, res) => {
  const lutId = id(req.params.id);
  const record = await companyTransaction(req.site, async (client) => {
    const { rows: [lut] } = await client.query('SELECT * FROM gst_luts WHERE id=$1 FOR UPDATE', [lutId]);
    if (!lut) throw fail(404, 'LUT not found.');
    await requireBranchRole(client, req.user, lut.branch_id, accounts);
    if (!lut.approved_at) {
      const { rows: [branch] } = await client.query('SELECT gstin FROM company_branches WHERE id=$1', [lut.branch_id]);
      if (branch?.gstin !== lut.gstin) throw fail(409, 'The branch GST registration no longer matches this LUT.');
      if (!lut.arn || !lut.filed_on || !lut.valid_from || !(await client.query(
        "SELECT 1 FROM gst_documents WHERE lut_id=$1 AND kind='LUT acknowledgement' AND status='Verified' AND reference=$2 AND contents IS NOT NULL", [lutId, lut.arn]
      )).rowCount) throw fail(409, 'Record the ARN and filing date and verify the acknowledgement PDF before approval.');
      await client.query('UPDATE gst_luts SET approved_at=now(),approved_by=$2,updated_by=$2,updated_at=now() WHERE id=$1', [lutId, req.user.id]);
      await recordErpAudit(client, { actorId: req.user.id, branchId: lut.branch_id, action: 'approve', entity: 'gst_lut', reference: lutId, updatedValues: { arn: lut.arn }, reason: 'Approved recorded LUT and acknowledgement' });
    }
    return (await client.query(luts + ' WHERE l.id=$1', [lutId])).rows[0];
  });
  res.json(record);
}));

async function documentTarget(client, user, kind, recordId, write = false) {
  const target = Object.hasOwn(targets, kind) && targets[kind];
  if (!target) throw fail(404, 'GST document register not found.');
  if (kind === 'customers' || kind === 'vendors') requireAdmin(user);
  const { rows: [record] } = await client.query(
    `SELECT id${kind === 'luts' ? ',branch_id,approved_at' : ''} FROM ${target.table} WHERE id=$1${write ? ' FOR UPDATE' : ''}`,
    [recordId]
  );
  if (!record) throw fail(404, 'Document record not found.');
  if (kind === 'luts') {
    await requireBranchRole(client, user, record.branch_id, accounts);
    if (write && record.approved_at) throw fail(409, 'The approved LUT acknowledgement is retained.');
  }
  if (kind === 'invoices' && !['admin', 'superadmin'].includes(user.role)) {
    const { rows: [invoice] } = await client.query(
      "SELECT coalesce(e.branch_id,(i.gst_details->>'branch_id')::int) AS branch_id FROM billing_invoices i LEFT JOIN erp_job_work_invoices e ON e.invoice_id=i.id WHERE i.id=$1",
      [recordId]
    );
    if (!invoice?.branch_id) throw fail(403, 'Finance access is required.');
    await requireBranchRole(client, user, invoice.branch_id, accounts);
  }
  return target;
}

router.get('/documents/:kind/:id', route(async (req, res) => {
  const recordId = id(req.params.id);
  res.json(await companyTransaction(req.site, async (client) => {
    const target = await documentTarget(client, req.user, req.params.kind, recordId);
    const { rows } = await client.query(
      `SELECT id,kind,status,reference,filename,updated_at FROM gst_documents WHERE ${target.column}=$1 ORDER BY id`, [recordId]
    );
    return { kinds: target.kinds, rows };
  }));
}));

router.get('/documents/:kind/:id/:documentId/download', route(async (req, res) => {
  const recordId = id(req.params.id);
  const file = await companyTransaction(req.site, async (client) => {
    const target = await documentTarget(client, req.user, req.params.kind, recordId);
    return (await client.query(
      `SELECT filename,contents FROM gst_documents WHERE ${target.column}=$1 AND id=$2 AND contents IS NOT NULL`,
      [recordId, id(req.params.documentId)]
    )).rows[0];
  });
  if (!file) throw fail(404, 'GST document file not found.');
  res.attachment(file.filename).type('application/octet-stream').set('X-Content-Type-Options', 'nosniff').send(file.contents);
}));

const saveDocument = route(async (req, res) => {
  const recordId = id(req.params.id);
  const documentId = req.params.documentId ? id(req.params.documentId) : null;
  const { kind, status } = req.body;
  const reference = text(req.body.reference, 'document reference', false, 500);
  if (!['Pending', 'Submitted', 'Verified', 'Not Applicable'].includes(status))
    throw fail(400, 'Select a document status.');
  const file = req.file;
  if (file && engineeringFileType(file, false) !== 'application/pdf')
    throw fail(400, 'Upload a valid PDF.');
  const filename = file?.originalname.replace(/[\x00-\x1f\x7f/\\]/g, '').slice(0, 255);
  const record = await companyTransaction(req.site, async (client) => {
    const target = await documentTarget(client, req.user, req.params.kind, recordId, true);
    if (!target.kinds.includes(kind)) throw fail(400, 'Select a GST document category.');
    const params = [recordId, kind, status, reference, filename || null, file?.buffer ?? null, req.user.id];
    const returning = ' RETURNING id,kind,status,reference,filename,updated_at';
    const result = documentId
      ? await client.query(
        `UPDATE gst_documents SET kind=$2,status=$3,reference=$4,filename=coalesce($5,filename),contents=coalesce($6,contents),updated_by=$7,updated_at=now()
        WHERE ${target.column}=$1 AND id=$8` + returning, [...params, documentId]
      )
      : await client.query(
        `INSERT INTO gst_documents(${target.column},kind,status,reference,filename,contents,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$7)` + returning, params
      );
    if (!result.rows[0]) throw fail(404, 'GST document not found.');
    return result.rows[0];
  });
  res.status(documentId ? 200 : 201).json(record);
});

router.post('/documents/:kind/:id', upload, saveDocument);
router.patch('/documents/:kind/:id/:documentId', upload, saveDocument);
router.use((error, req, res, next) => next(error instanceof multer.MulterError ? fail(400, 'Upload one PDF up to 10 MB.') : error));
export default router;
