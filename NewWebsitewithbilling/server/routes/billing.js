import express from 'express';
import { query } from '../db.js';
import { authenticateAdmin } from '../middleware/auth.js';
import customers from './customers.js';
import vendors from './vendors.js';
import { companyTransaction } from '../erp-access.js';
import { date, decimal, text } from '../erp-input.js';
import { fail } from '../platform.js';
import { optionalInvoiceBranch, resolveSalesTax } from '../gst-sales.js';
import { invoiceIssuer } from '../company-identity.js';

const router = express.Router();
router.use('/customers', customers);
router.use('/vendors', vendors);

// Indian Currency Words Converter
function numberToIndianWords(number) {
  const num = Math.round(Number(number) || 0);
  if (num === 0) return 'Rupees Zero Only';

  const units = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  const teens = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function convertTwoDigits(n) {
    if (n < 10) return units[n];
    if (n >= 10 && n < 20) return teens[n - 10];
    const unitPart = units[n % 10];
    return tens[Math.floor(n / 10)] + (unitPart ? ' ' + unitPart : '');
  }

  function convertThreeDigits(n) {
    const hundred = Math.floor(n / 100);
    const rest = n % 100;
    let res = '';
    if (hundred > 0) {
      res += units[hundred] + ' Hundred';
      if (rest > 0) res += ' and ';
    }
    if (rest > 0) {
      res += convertTwoDigits(rest);
    }
    return res;
  }

  let crore = Math.floor(num / 10000000);
  let remainder = num % 10000000;
  let lakh = Math.floor(remainder / 100000);
  remainder = remainder % 100000;
  let thousand = Math.floor(remainder / 1000);
  remainder = remainder % 1000;
  let hundreds = remainder;

  let words = 'Rupees ';
  if (crore > 0) words += convertTwoDigits(crore) + ' Crore ';
  if (lakh > 0) words += convertTwoDigits(lakh) + ' Lakh ';
  if (thousand > 0) words += convertTwoDigits(thousand) + ' Thousand ';
  if (hundreds > 0) words += convertThreeDigits(hundreds) + ' ';

  return words.trim() + ' Only';
}

export function calculateInvoice(items, is_interstate, { allowZeroTax = false, useAllocatedTaxable = false } = {}) {
  // Process Items & Calculate Taxes
  let subtotal = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalIgst = 0;

  const processedItems = items.map(item => {
    const qty = Number(item.quantity) || 0;
    const rate = Number(item.rate) || 0;
    const taxable = Math.round((useAllocatedTaxable ? item.taxable_amount : qty * rate) * 100) / 100;
    const gstRate = allowZeroTax && Number(item.gst_rate) === 0 ? 0 : Number(item.gst_rate) || 18.00;

    let cgst = 0;
    let sgst = 0;
    let igst = 0;

    if (is_interstate) {
      igst = Math.round((taxable * gstRate / 100) * 100) / 100;
    } else {
      cgst = Math.round((taxable * (gstRate / 2) / 100) * 100) / 100;
      sgst = Math.round((taxable * (gstRate / 2) / 100) * 100) / 100;
    }

    const lineTotal = Math.round((taxable + cgst + sgst + igst) * 100) / 100;

    subtotal += taxable;
    totalCgst += cgst;
    totalSgst += sgst;
    totalIgst += igst;

    return {
      item_desc: item.item_desc,
      hsn_sac: item.hsn_sac || '8483',
      quantity: qty,
      uom: item.uom || 'NOS',
      rate: rate,
      taxable_amount: taxable,
      gst_rate: gstRate,
      cgst_amount: cgst,
      sgst_amount: sgst,
      igst_amount: igst,
      total: lineTotal
    };
  });

  const calculatedTotal = subtotal + totalCgst + totalSgst + totalIgst;
  const roundedGrandTotal = Math.round(calculatedTotal);
  const roundOff = Math.round((roundedGrandTotal - calculatedTotal) * 100) / 100;
  const amountInWords = numberToIndianWords(roundedGrandTotal);
  return { processedItems, subtotal, totalCgst, totalSgst, totalIgst, roundOff, roundedGrandTotal, amountInWords };
}

export async function calculateClassifiedInvoice(client, items, tax, allocated = false) {
  const lines = items.map((item) => {
    const gstRate = decimal(item.gst_rate, 'line GST rate', 3, 2);
    if (Number(gstRate) > 100) throw fail(400, 'GST rates must be between 0 and 100 percent.');
    if ((tax.requiresZeroRate && Number(gstRate) !== 0) || (tax.requiresPositiveRate && Number(gstRate) <= 0))
      throw fail(400, 'The line GST rate is inconsistent with the selected tax treatment.');
    return {
      item_desc: text(item.item_desc, 'line description', true, 500),
      hsn_sac: text(item.hsn_sac, 'HSN/SAC', true, 12),
      uom: text(item.uom, 'unit', false, 30) || 'NOS',
      quantity: decimal(item.quantity, 'quantity', 12, 4, true),
      rate: decimal(item.rate, 'rate', 12, 4),
      gst_rate: tax.rateOverride ?? gstRate,
      allocated: allocated ? decimal(item.taxable_amount, 'allocated taxable value', 14, 2) : null
    };
  });
  const { rows: [totals] } = await client.query(`
    WITH items AS (
      SELECT row_number() OVER () AS line_no,item_desc,hsn_sac,uom,quantity,rate,
        CASE WHEN $3::boolean THEN allocated ELSE round(quantity*rate*$4::numeric,2) END AS taxable_amount,
        gst_rate
      FROM jsonb_to_recordset($1::jsonb) AS item(item_desc text,hsn_sac text,uom text,quantity numeric,rate numeric,gst_rate numeric,allocated numeric)
    ), taxed AS (
      SELECT *,CASE WHEN $2 THEN 0 ELSE round(taxable_amount*gst_rate/200,2) END AS cgst_amount,
        CASE WHEN $2 THEN 0 ELSE round(taxable_amount*gst_rate/200,2) END AS sgst_amount,
        CASE WHEN $2 THEN round(taxable_amount*gst_rate/100,2) ELSE 0 END AS igst_amount FROM items
    ), amounts AS (
      SELECT *,taxable_amount+cgst_amount+sgst_amount+igst_amount AS total FROM taxed
    )
    SELECT jsonb_agg(to_jsonb(amounts)-'line_no' ORDER BY line_no) AS items,sum(taxable_amount) AS subtotal,sum(cgst_amount) AS cgst,
      sum(sgst_amount) AS sgst,sum(igst_amount) AS igst,round(sum(total)) AS grand,
      round(sum(total))-sum(total) AS round_off FROM amounts`,
    [JSON.stringify(lines), tax.interstate, allocated, tax.conversion]
  );
  return {
    processedItems: totals.items, subtotal: Number(totals.subtotal), totalCgst: Number(totals.cgst),
    totalSgst: Number(totals.sgst), totalIgst: Number(totals.igst), roundOff: Number(totals.round_off),
    roundedGrandTotal: Number(totals.grand), amountInWords: numberToIndianWords(totals.grand)
  };
}

// Get Next Auto Invoice Number
router.get('/next-number', authenticateAdmin, async (req, res) => {
  try {
    const currentYear = new Date().getFullYear();
    const nextYearShort = (currentYear + 1).toString().slice(-2);
    const financialYear = `${currentYear}-${nextYearShort}`;

    const countRes = await query('SELECT COUNT(*) FROM billing_invoices');
    const nextCount = parseInt(countRes.rows[0].count, 10) + 1;
    const formattedSeq = String(nextCount).padStart(4, '0');

    const nextInvoiceNumber = `INV/${financialYear}/${formattedSeq}`;
    return res.json({ success: true, nextInvoiceNumber });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// --- Invoices CRUD ---
router.get('/invoices', authenticateAdmin, async (req, res) => {
  try {
    const result = await query(`
      SELECT 
        i.*,
        e.annexure_id,
        e.cancelled_at as invoice_cancelled_at,
        b.name as issuing_branch,
        b.address as issuing_branch_address,
        c.phone as customer_phone,
        c.email as customer_email
      FROM billing_invoices i
      LEFT JOIN billing_customers c ON i.customer_id = c.id
      LEFT JOIN erp_job_work_invoices e ON e.invoice_id = i.id
      LEFT JOIN company_branches b ON b.id=e.branch_id
      ORDER BY i.invoice_date DESC, i.id DESC
    `);
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/invoices/:id', authenticateAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    const invRes = await query('SELECT * FROM billing_invoices WHERE id = $1', [id]);
    if (invRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Invoice not found' });
    }
    const compRes = await query('SELECT * FROM company_settings LIMIT 1');
    return res.json({
      success: true,
      invoice: invRes.rows[0],
      company: invRes.rows[0].issuer_snapshot || compRes.rows[0] || {}
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Create Invoice with Line Items & Automated Calculations
router.post('/invoices', authenticateAdmin, async (req, res) => {
  const {
    invoice_number, invoice_date, due_date, challan_number, customer_id,
    customer_name, customer_gstin, billing_address, place_of_supply,
    items, is_interstate, notes
  } = req.body;

  if (!customer_name || !items || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ success: false, message: 'Customer name and at least one line item are required' });
  }

  try {
    const issued = invoice_date ? date(invoice_date, 'invoice date') : new Date().toISOString().slice(0, 10);
    const row = await companyTransaction(req.site, async (client) => {
      const customer = customer_id && (await client.query('SELECT * FROM billing_customers WHERE id=$1 FOR SHARE', [customer_id])).rows[0];
      if (customer_id && !customer) throw fail(400, 'Customer not found.');
      const branch = optionalInvoiceBranch(req.body.branch_id);
      if (branch && !(await client.query('SELECT 1 FROM company_branches WHERE id=$1', [branch])).rowCount)
        throw fail(400, 'The supplier branch was not found.');
      const issuer = await invoiceIssuer(client, req.site.companyId, issued, branch);
      const tax = await resolveSalesTax(client, req.body, customer, issued, branch, { issuer });
      const classified = Boolean(tax.details.supply_type);
      const totals = classified ? await calculateClassifiedInvoice(client, items, tax) : calculateInvoice(items, is_interstate);
      const { processedItems, subtotal, totalCgst, totalSgst, totalIgst, roundOff, roundedGrandTotal, amountInWords } = totals;
      const rates = new Set(processedItems.map((item) => item.gst_rate));
      const uniformRate = rates.size === 1 ? processedItems[0].gst_rate : null;
      const invNum = invoice_number || `INV/${new Date().getFullYear()}/${Date.now().toString().slice(-4)}`;
      const result = await client.query(`
      INSERT INTO billing_invoices (
        invoice_number, invoice_date, due_date, challan_number, customer_id,
        customer_name, customer_gstin, billing_address, place_of_supply,
        items, subtotal, cgst_rate, total_cgst, sgst_rate, total_sgst,
        igst_rate, total_igst, round_off, grand_total, amount_in_words,
        payment_status, notes, gst_details, gst_lut_id, issuer_snapshot
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, 'Unpaid', $21, $22, $23, $24
      ) RETURNING *
    `, [
      invNum,
      issued,
      due_date || null,
      challan_number || '',
      customer_id || null,
      customer_name,
      classified ? (tax.details.country === 'IN' ? customer?.gstin || customer_gstin || '' : '') : customer_gstin || '',
      billing_address || '',
      tax.details.place_of_supply_code || place_of_supply || null,
      JSON.stringify(processedItems),
      subtotal,
      tax.interstate ? 0 : classified ? (uniformRate == null ? null : uniformRate / 2) : 9,
      totalCgst,
      tax.interstate ? 0 : classified ? (uniformRate == null ? null : uniformRate / 2) : 9,
      totalSgst,
      tax.interstate ? (classified ? uniformRate : 18) : 0,
      totalIgst,
      roundOff,
      roundedGrandTotal,
      amountInWords,
      notes || '',
      tax.details,
      tax.lutId,
      issuer
    ]);

    await client.query(
      'INSERT INTO audit_logs (action, entity, details, ip_address) VALUES ($1, $2, $3, $4)',
      ['CREATE_INVOICE', 'billing_invoices', `Created Tax Invoice ${invNum} for ${customer_name} (Total: ₹${roundedGrandTotal})`, req.ip]
    );

      return result.rows[0];
    });
    return res.status(201).json({ success: true, message: 'Invoice generated successfully', data: row });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error('Invoice creation error:', err);
    return res.status(500).json({ success: false, message: 'Failed to generate invoice', error: err.message });
  }
});

// Update Invoice Payment Status
router.patch('/invoices/:id/status', authenticateAdmin, async (req, res) => {
  const { id } = req.params;
  const { payment_status, payment_mode } = req.body;
  try {
    const result = await query(`
      UPDATE billing_invoices SET
        payment_status = COALESCE($1, payment_status),
        payment_mode = COALESCE($2, payment_mode)
      WHERE id = $3 AND NOT EXISTS (SELECT 1 FROM erp_job_work_invoices e WHERE e.invoice_id=$3)
      RETURNING *
    `, [payment_status, payment_mode, id]);

    if (!result.rowCount && (await query('SELECT 1 FROM erp_job_work_invoices WHERE invoice_id=$1', [id])).rowCount) {
      return res.status(409).json({ success: false, message: 'Record payments using the job work receivables workflow' });
    }
    return res.json({ success: true, message: 'Payment status updated', data: result.rows[0] });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Delete Invoice
router.delete('/invoices/:id', authenticateAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    if ((await query('SELECT 1 FROM erp_job_work_invoices WHERE invoice_id=$1', [id])).rowCount) {
      return res.status(409).json({ success: false, message: 'A finalized job work invoice cannot be deleted' });
    }
    await query('DELETE FROM billing_invoices WHERE id = $1', [id]);
    return res.json({ success: true, message: 'Invoice deleted successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

export default router;

