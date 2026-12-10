import express from 'express';
import { query, transaction } from '../db.js';
import { authenticateAdmin } from '../middleware/auth.js';
import { companySchema, fail, route } from '../platform.js';
import { lookupGstCustomer } from '../gst-lookup.js';
import { readGstProfile, validateGstParty } from '../gst-profile.js';

const router = express.Router();
router.use(authenticateAdmin);

const textLengths = {
  customer_name: 200,
  company_name: 200,
  customer_code: 50,
  gstin: 50,
  pan: 50,
  contact_person: 150,
  email: 150,
  phone: 50,
  state: 100,
  state_code: 10,
  gst_treatment: 150,
  billing_frequency: 50,
  billing_address: 4000,
  shipping_address: 4000,
  payment_terms: 4000
};
const frequencies = [
  'first_half',
  'second_half',
  'fortnightly',
  'monthly',
  'custom_range',
  'individual_challan'
];
const identityFields = [
  'customer_name',
  'customer_type',
  'company_name',
  'gstin',
  'email',
  'phone'
];
const portalFields = [
  'quotations',
  'work_orders',
  'materials',
  'production',
  'dispatch',
  'invoices',
  'payments'
];

function positiveId(value) {
  return (
    /^\d+$/.test(String(value)) &&
    Number(value) > 0 &&
    Number(value) <= 2147483647
  );
}

export function parseCustomer(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw fail(400, 'Enter customer details');
  const fields = {};
  if (Object.hasOwn(body, 'customer_type')) {
    if (![null, '', 'business', 'individual'].includes(body.customer_type))
      throw fail(400, 'Choose Business or Individual.');
    fields.customer_type = body.customer_type || null;
  }
  if (Object.hasOwn(body, 'gst_profile')) fields.gst_profile = readGstProfile(body.gst_profile);
  for (const [key, length] of Object.entries(textLengths)) {
    if (!Object.hasOwn(body, key)) continue;
    const value = body[key] ?? '';
    if (typeof value !== 'string' || value.trim().length > length) {
      throw fail(400, 'Invalid ' + key.replaceAll('_', ' '));
    }
    fields[key] = value.trim();
  }
  if (Object.hasOwn(fields, 'customer_code'))
    fields.customer_code = fields.customer_code.toUpperCase() || null;
  if (Object.hasOwn(fields, 'billing_frequency')) {
    if (
      fields.billing_frequency &&
      !frequencies.includes(fields.billing_frequency)
    )
      throw fail(400, 'Invalid billing frequency');
    fields.billing_frequency ||= null;
  }
  for (const key of ['credit_period_days', 'portal_user_id']) {
    if (!Object.hasOwn(body, key)) continue;
    const value = body[key];
    if (value === null || value === '') fields[key] = null;
    else if (
      positiveId(value) ||
      (key === 'credit_period_days' && [0, '0'].includes(value))
    )
      fields[key] = Number(value);
    else throw fail(400, 'Invalid ' + key.replaceAll('_', ' '));
  }
  if (Object.hasOwn(body, 'opening_outstanding')) {
    const value = String(body.opening_outstanding ?? '');
    if (value && !/^-?\d{1,12}(?:\.\d{1,2})?$/.test(value))
      throw fail(400, 'Enter an opening balance with up to two decimal places');
    fields.opening_outstanding = value || '0';
  }
  if (Object.hasOwn(body, 'active')) {
    if (typeof body.active !== 'boolean')
      throw fail(400, 'Invalid active status');
    fields.active = body.active;
  }
  if (Object.hasOwn(body, 'erp_portal_visibility')) {
    const visibility = body.erp_portal_visibility;
    if (
      !visibility ||
      typeof visibility !== 'object' ||
      Array.isArray(visibility) ||
      Object.entries(visibility).some(
        ([field, shown]) =>
          !portalFields.includes(field) || typeof shown !== 'boolean'
      )
    )
      throw fail(400, 'Invalid customer portal visibility');
    fields.erp_portal_visibility = visibility;
  }
  if (Object.hasOwn(body, 'shipping_addresses')) {
    const addresses = body.shipping_addresses;
    if (
      !Array.isArray(addresses) ||
      addresses.length > 50 ||
      addresses.some(
        (address) => typeof address !== 'string' || address.trim().length > 4000
      )
    ) {
      throw fail(400, 'Invalid shipping addresses');
    }
    fields.shipping_addresses = addresses
      .map((address) => address.trim())
      .filter(Boolean);
    fields.shipping_address = fields.shipping_addresses[0] || '';
  } else if (Object.hasOwn(fields, 'shipping_address')) {
    fields.shipping_addresses = fields.shipping_address
      ? [fields.shipping_address]
      : [];
  }
  return fields;
}

router.get(
  '/',
  route(async (req, res) => {
    const { rows } = await query(
      `SELECT c.*, coalesce((
        SELECT jsonb_agg(jsonb_build_object('kind',d.kind,'reference',d.reference) ORDER BY d.id)
        FROM gst_documents d WHERE d.customer_id=c.id AND d.status='Verified' AND d.contents IS NOT NULL
      ),'[]'::jsonb) AS gst_verified_documents
      FROM billing_customers c ORDER BY c.customer_name,c.id`
    );
    res.json({ success: true, data: rows });
  })
);

router.post('/gst-lookup', route(async (req, res) => {
  try {
    res.json(await lookupGstCustomer(req.body?.gstin));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message });
  }
}));

export function saveRfqCustomer(companyId, fields, client) {
  return saveCustomer(companyId, parseCustomer(fields), null, client, { reuseExisting: true });
}

export async function saveCustomer(companyId, fields, id, scopedClient, { reuseExisting = false } = {}) {
  const save = async (client) => {
    // Serialize identity checks with other customer-master writes in this company.
    await client.query('SELECT pg_advisory_xact_lock(59210308, $1)', [
      companyId
    ]);
    const existing =
      id &&
      (
        await client.query(
          'SELECT * FROM billing_customers WHERE id=$1 FOR UPDATE',
          [id]
        )
      ).rows[0];
    if (id && !existing) throw fail(404, 'Customer not found');
    validateGstParty(fields, existing);
    const customer = { ...existing, ...fields };
    if (!customer.customer_name) throw fail(400, 'Customer name is required');
    if (
      fields.portal_user_id &&
      !(
        await client.query(
          "SELECT 1 FROM admin_users WHERE id=$1 AND role='customer'",
          [fields.portal_user_id]
        )
      ).rowCount
    )
      throw fail(400, 'Choose an existing customer portal account');

    if (
      !existing ||
      identityFields.some(
        (key) => Object.hasOwn(fields, key) && fields[key] !== existing[key]
      )
    ) {
      // When an RFQ supplies a GSTIN, match that registration before reusing a master record.
      const duplicate = await client.query(
        `SELECT id FROM billing_customers
        WHERE ($1::integer IS NULL OR id <> $1) AND (
          ($2 <> '' AND upper(trim(gstin)) = upper($2)) OR (
            ($2 = '' OR (NOT $6::boolean AND NULLIF(trim(gstin), '') IS NULL))
            AND ($7 = '' OR customer_type IS NULL OR customer_type = $7)
            AND ($7 <> 'individual' OR NULLIF(trim(gstin), '') IS NULL)
            AND lower(trim(coalesce(nullif(trim(company_name), ''), customer_name))) = lower($3)
            AND (($4 <> '' AND lower(trim(email)) = lower($4)) OR ($5 <> '' AND trim(phone) = $5))
          )
        )
        ORDER BY (coalesce(upper(trim(gstin)) = nullif(upper($2), ''), false)) DESC,
          (coalesce(lower(trim(email)) = nullif(lower($4), ''), false)
            AND coalesce(trim(phone) = nullif($5, ''), false)) DESC,
          id
        LIMIT 1`,
        [
          id,
          customer.gstin || '',
          customer.company_name || customer.customer_name,
          customer.email || '',
          customer.phone || '',
          reuseExisting,
          customer.customer_type || ''
        ]
      );
      if (duplicate.rowCount) {
        if (reuseExisting) return duplicate.rows[0];
        throw fail(
          409,
          'A customer with these details already exists. Use the existing customer record.'
        );
      }
    }

    if (!existing) {
      while (!fields.customer_code) {
        const { rows: [{ number }] } = await client.query(
          "SELECT nextval('billing_customer_code_seq')::text AS number"
        );
        const code = 'CUS-' + number.padStart(4, '0');
        const occupied = await client.query(
          'SELECT 1 FROM billing_customers WHERE customer_code IS NOT NULL AND upper(customer_code) = $1',
          [code]
        );
        if (!occupied.rowCount) fields.customer_code = code;
      }
      fields.company_name ||= fields.customer_type === 'individual' ? '' : fields.customer_name;
      fields.gstin ||= '';
      fields.email ||= '';
      fields.phone ||= '';
      fields.billing_address ||= '';
      fields.state ||= null;
      fields.state_code ||= null;
      fields.shipping_address ??= fields.billing_address || '';
      fields.shipping_addresses ??= fields.shipping_address
        ? [fields.shipping_address]
        : [];
    }
    const columns = Object.keys(fields);
    if (!columns.length) return existing;
    const values = columns.map((key) =>
      key === 'shipping_addresses' ? JSON.stringify(fields[key]) : fields[key]
    );
    const parameters = columns.map((_, index) => '$' + (index + 1));
    const statement = existing
      ? `UPDATE billing_customers SET ${columns.map((key, index) => `${key}=${parameters[index]}`).join(', ')} WHERE id=$${values.length + 1}`
      : `INSERT INTO billing_customers (${columns.join(', ')}) VALUES (${parameters.join(', ')})`;
    const { rows } = await client.query(
      statement + ' RETURNING *',
      existing ? [...values, id] : values
    );
    return rows[0];
  };
  if (scopedClient) return save(scopedClient);
  return transaction(async (client) => {
    await client.query("SELECT set_config('search_path', $1, true)", [companySchema(companyId)]);
    return save(client);
  });
}

const save = route(async (req, res) => {
  const id = req.params.id ?? null;
  if (id && !positiveId(id)) throw fail(400, 'Invalid customer ID');
  try {
    const customer = await saveCustomer(
      req.site.companyId,
      parseCustomer(req.body),
      id
    );
    res
      .status(id ? 200 : 201)
      .json({
        success: true,
        message: id ? 'Customer updated' : 'Customer added',
        data: customer
      });
  } catch (error) {
    if (error.constraint === 'billing_customers_code_idx')
      throw fail(409, 'Customer code is already in use');
    if (error.constraint === 'billing_customers_portal_user_idx')
      throw fail(409, 'The portal account is already linked to a customer');
    throw error;
  }
});
router.post('/', save);
router.patch('/:id', save);

export default router;
