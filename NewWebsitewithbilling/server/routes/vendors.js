import express from 'express';
import { authenticateAdmin } from '../middleware/auth.js';
import { companyTransaction } from '../erp-access.js';
import { id } from '../erp-input.js';
import { fail, route } from '../platform.js';
import { validateGstParty } from '../gst-profile.js';
import { parseCustomer } from './customers.js';

const router = express.Router();
router.use(authenticateAdmin);

router.get('/', route(async (req, res) => {
  const { rows } = await companyTransaction(req.site, (client) =>
    client.query('SELECT * FROM billing_vendors ORDER BY vendor_name,id')
  );
  res.json({ success: true, data: rows });
}));

const save = route(async (req, res) => {
  const vendorId = req.params.id ? id(req.params.id) : null;
  const { customer_name, customer_code, customer_type, portal_user_id, erp_portal_visibility, billing_frequency, ...fields } =
    parseCustomer({ ...req.body, customer_name: req.body?.vendor_name, customer_code: req.body?.vendor_code });
  if (!customer_name) throw fail(400, 'Vendor name is required.');
  fields.vendor_name = customer_name;
  try {
    const vendor = await companyTransaction(req.site, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(59210327,$1)', [req.site.companyId]);
      const existing = vendorId && (await client.query('SELECT * FROM billing_vendors WHERE id=$1 FOR UPDATE', [vendorId])).rows[0];
      if (vendorId && !existing) throw fail(404, 'Vendor not found.');
      validateGstParty(fields, existing);
      if (customer_code) fields.vendor_code = customer_code;
      if (!vendorId && !fields.vendor_code) {
        while (!fields.vendor_code) {
          const { rows: [{ number }] } = await client.query("SELECT nextval('billing_vendor_code_seq')::text AS number");
          const candidate = 'VEN-' + number.padStart(4, '0');
          const occupied = await client.query('SELECT 1 FROM billing_vendors WHERE upper(vendor_code)=$1', [candidate]);
          if (!occupied.rowCount) fields.vendor_code = candidate;
        }
      }
      const keys = Object.keys(fields);
      const values = keys.map((key) => key === 'shipping_addresses' ? JSON.stringify(fields[key]) : fields[key]);
      const sql = vendorId
        ? `UPDATE billing_vendors SET ${keys.map((key, index) => `${key}=$${index + 1}`).join(',')} WHERE id=$${keys.length + 1}`
        : `INSERT INTO billing_vendors (${keys.join(',')}) VALUES (${keys.map((_, index) => '$' + (index + 1)).join(',')})`;
      const result = await client.query(sql + ' RETURNING *', vendorId ? [...values, vendorId] : values);
      return result.rows[0];
    });
    res.status(vendorId ? 200 : 201).json({ success: true, data: vendor, message: vendorId ? 'Vendor updated' : 'Vendor added' });
  } catch (error) {
    if (error.constraint === 'billing_vendors_code_idx') throw fail(409, 'Vendor code is already in use.');
    if (error.constraint === 'billing_vendors_gstin_idx') throw fail(409, 'A vendor with this GSTIN already exists.');
    throw error;
  }
});

router.post('/', save);
router.patch('/:id', save);
export default router;
