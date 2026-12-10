import express from 'express';
import multer from 'multer';
import { query } from '../db.js';
import { authenticateAdmin } from '../middleware/auth.js';
import { companyTransaction } from '../erp-access.js';
import { engineeringFileType } from '../storage.js';
import { saveRfqCustomer } from './customers.js';

const router = express.Router();
const uploadDrawing = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: 10 * 1024 * 1024 + 1, fields: 12, fieldSize: 32 * 1024, parts: 14 }
}).single('drawing');

// Public: Submit a Quote Request / RFQ
router.post('/', (req, res, next) => {
  uploadDrawing(req, res, (error) => {
    if (error?.code === 'LIMIT_FILE_SIZE')
      return res.status(413).json({ message: 'The drawing must be 10 MB or smaller.' });
    if (error)
      return res.status(400).json({ message: 'Submit one drawing file with your RFQ.' });
    next();
  });
}, async (req, res) => {
  const {
    customer_name, company_name, email, phone, service_type,
    material_preference, estimated_quantity, target_date, specifications_notes,
    gst_registration = '', gstin, customer_type = null
  } = req.body;

  if ([customer_name, email, phone].some((value) => typeof value !== 'string' || !value.trim())) {
    return res.status(400).json({ success: false, message: 'Name, email, and phone number are required' });
  }
  if (![null, 'business', 'individual'].includes(customer_type)) {
    return res.status(400).json({ success: false, message: 'Choose Business or Individual.' });
  }
  const contact = customer_name.trim();
  const isIndividual = customer_type === 'individual';
  const organization = !isIndividual && typeof company_name === 'string' ? company_name.trim() : '';
  if (organization.length > 150) {
    return res.status(400).json({ success: false, message: 'Enter a company name of up to 150 characters.' });
  }
  if (!isIndividual && !['', 'yes', 'no'].includes(gst_registration)) {
    return res.status(400).json({ success: false, message: 'Choose Yes or No for GST registration.' });
  }
  const gstRegistered = isIndividual || gst_registration === '' ? null : gst_registration === 'yes';
  const gstNumber = gstRegistered && typeof gstin === 'string' ? gstin.trim().toUpperCase() : null;
  if (gstRegistered && !/^[0-9A-Z]{15}$/.test(gstNumber || '')) {
    return res.status(400).json({ success: false, message: 'Enter the organization’s 15-character GSTIN when GST registration is Yes.' });
  }
  const drawing = req.file;
  if (drawing && !engineeringFileType(drawing)) {
    return res.status(400).json({ success: false, message: 'Choose a valid PDF, STEP, STP, DWG, or DXF drawing.' });
  }

  try {
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const rfq_number = `RFQ-${new Date().getFullYear()}-${randomSuffix}`;

    const inquiry = await companyTransaction(req.site, async (client) => {
      const customer = await saveRfqCustomer(req.site.companyId, {
        customer_name: organization || contact,
        company_name: organization,
        customer_type,
        contact_person: contact,
        email,
        phone,
        gstin: gstNumber
      }, client);
      const { rows: [record] } = await client.query(`
      INSERT INTO quote_inquiries (
        rfq_number, customer_name, company_name, email, phone, service_type,
        material_preference, estimated_quantity, target_date, specifications_notes, gst_registered, gstin, customer_id, customer_type, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'New')
      RETURNING id,rfq_number,customer_name,company_name,customer_type,email,phone,service_type,
        material_preference,estimated_quantity,target_date,specifications_notes,status,admin_notes,created_at,updated_at
      `, [
        rfq_number, contact, organization || (customer_type ? null : 'Individual / Not specified'),
        email.trim(), phone.trim(), service_type || 'General Machining',
        material_preference || 'Standard Alloy / Customer Specified',
        estimated_quantity || 'Batch / Production',
        target_date || 'Standard Lead Time',
        specifications_notes || '',
        gstRegistered, gstNumber, customer.id, customer_type
      ]);
      if (drawing) {
        const filename = drawing.originalname.replace(/[\x00-\x1f\x7f/\\]/g, '').trim().slice(0, 255);
        await client.query(
          'INSERT INTO quote_inquiry_drawings (inquiry_id, filename, contents) VALUES ($1, $2, $3)',
          [record.id, filename, drawing.buffer]
        );
      }
      await client.query(
        'INSERT INTO audit_logs (action, entity, details, ip_address) VALUES ($1, $2, $3, $4)',
        ['NEW_INQUIRY', 'quote_inquiries', `New RFQ ${rfq_number} received from ${customer_name} (${email})`, req.ip]
      );
      return record;
    });

    return res.status(201).json({
      success: true,
      message: 'Your quote request has been received! Our engineering team will review your specifications and contact you promptly.',
      rfq_number,
      data: inquiry
    });
  } catch (err) {
    if (err.status === 400) {
      return res.status(400).json({ success: false, message: err.message });
    }
    console.error('Inquiry submission error:', err);
    return res.status(500).json({ success: false, message: 'Failed to submit quote request' });
  }
});

// Admin: Get all inquiries
router.get('/', authenticateAdmin, async (req, res) => {
  const { status, search } = req.query;
  try {
    let sql = `SELECT i.*, d.filename AS drawing_filename
      FROM quote_inquiries i LEFT JOIN quote_inquiry_drawings d ON d.inquiry_id = i.id
      WHERE 1=1`;
    const params = [];

    if (status && status !== 'All') {
      params.push(status);
      sql += ` AND status = $${params.length}`;
    }

    if (search) {
      params.push(`%${search}%`);
      sql += ` AND (customer_name ILIKE $${params.length} OR company_name ILIKE $${params.length} OR rfq_number ILIKE $${params.length} OR email ILIKE $${params.length})`;
    }

    sql += ' ORDER BY created_at DESC';

    const result = await query(sql, params);
    return res.json({ success: true, count: result.rows.length, data: result.rows });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/:id/drawing', authenticateAdmin, async (req, res, next) => {
  const inquiryId = Number(req.params.id);
  if (!Number.isInteger(inquiryId) || inquiryId < 1 || inquiryId > 2147483647)
    return res.sendStatus(404);

  try {
    const { rows: [drawing] } = await query(
      'SELECT filename, contents FROM quote_inquiry_drawings WHERE inquiry_id = $1',
      [inquiryId]
    );
    if (!drawing) return res.sendStatus(404);
    return res.attachment(drawing.filename)
      .type('application/octet-stream')
      .set('X-Content-Type-Options', 'nosniff')
      .send(drawing.contents);
  } catch (error) {
    next(error);
  }
});

// Admin: Update inquiry status and notes
router.patch('/:id/status', authenticateAdmin, async (req, res) => {
  const { id } = req.params;
  const { status, admin_notes } = req.body;

  try {
    const result = await query(`
      UPDATE quote_inquiries SET
        status = COALESCE($1, status),
        admin_notes = COALESCE($2, admin_notes),
        updated_at = NOW()
      WHERE id = $3
      RETURNING *
    `, [status, admin_notes, id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Inquiry not found' });
    }

    return res.json({ success: true, message: 'Inquiry updated', data: result.rows[0] });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin: Delete inquiry
router.delete('/:id', authenticateAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    await query('DELETE FROM quote_inquiries WHERE id = $1', [id]);
    return res.json({ success: true, message: 'Inquiry deleted' });
  } catch (err) {
    if (err.code === '23503') return res.status(409).json({ success: false, message: 'Archive inquiries that have quotation or customer activity history' });
    return res.status(500).json({ success: false, error: err.message });
  }
});

export default router;

