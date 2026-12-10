import express from 'express';
import { authenticateUser } from '../session.js';
import {
  companyTransaction,
  recordErpAudit,
  requireBranchRole
} from '../erp-access.js';
import { date, decimal, id, submissionId, text } from '../erp-input.js';
import { fail, route } from '../platform.js';

const router = express.Router();
router.use(authenticateUser);
const roles = ['accounts', 'management'];
const receivables = `SELECT i.id,i.invoice_number,i.invoice_date,i.due_date,i.grand_total,i.payment_status,
  coalesce(a.received,0) AS received,coalesce(a.tds,0) AS tds,i.grand_total-coalesce(a.received,0)-coalesce(a.tds,0) AS outstanding,
  CASE WHEN i.due_date IS NOT NULL THEN greatest(CURRENT_DATE-i.due_date,0) END AS overdue_days
  FROM erp_job_work_invoices e JOIN billing_invoices i ON i.id=e.invoice_id LEFT JOIN LATERAL
  (SELECT sum(a.amount) AS received,sum(a.tds) AS tds FROM erp_payment_allocations a JOIN erp_payment_receipts r ON r.id=a.receipt_id
    WHERE a.invoice_id=i.id AND r.reversed_at IS NULL) a ON true
  WHERE e.branch_id=$1 AND e.customer_id=$2 AND e.cancelled_at IS NULL`;

router.get(
  '/',
  route(async (req, res) => {
    const branchId = id(req.query.branchId),
      customerId = id(req.query.customerId);
    const result = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, roles);
      const invoices = (
        await client.query(
          receivables + ' ORDER BY i.invoice_date DESC,i.id DESC',
          [branchId, customerId]
        )
      ).rows;
      const receipts = (
        await client.query(
          `SELECT r.*,CASE WHEN r.reversed_at IS NULL THEN r.amount-coalesce(a.allocated,0) ELSE 0 END AS advance,coalesce(a.tds,0) AS tds,
      coalesce(a.allocations,'[]'::jsonb) AS allocations FROM erp_payment_receipts r LEFT JOIN LATERAL (
        SELECT sum(a.amount) AS allocated,sum(a.tds) AS tds,jsonb_agg(jsonb_build_object('invoice_number',i.invoice_number,'amount',a.amount,'tds',a.tds)) AS allocations
        FROM erp_payment_allocations a JOIN billing_invoices i ON i.id=a.invoice_id WHERE a.receipt_id=r.id
      ) a ON true WHERE r.branch_id=$1 AND r.customer_id=$2 ORDER BY r.payment_on DESC,r.id DESC`,
          [branchId, customerId]
        )
      ).rows;
      const balance = (
        await client.query(
          'SELECT opening_outstanding FROM billing_customers WHERE id=$1',
          [customerId]
        )
      ).rows[0];
      return {
        invoices,
        receipts,
        opening_outstanding: balance?.opening_outstanding ?? '0'
      };
    });
    res.json(result);
  })
);

router.post(
  '/',
  route(async (req, res) => {
    const body = req.body ?? {};
    const branchId = id(body.branch_id),
      customerId = id(body.customer_id),
      key = submissionId(body.request_id);
    const paymentDate = date(body.payment_on, 'payment date'),
      amount = decimal(body.amount, 'receipt amount', 12, 2);
    const mode = text(body.payment_mode, 'payment mode', true, 100),
      bankReference = text(body.bank_reference, 'bank reference', false);
    const remarks = text(body.remarks, 'payment remarks', false, 4000);
    if (
      !Array.isArray(body.allocations) ||
      body.allocations.length > 100 ||
      body.allocations.some((line) => !line || typeof line !== 'object')
    )
      throw fail(400, 'Enter up to 100 invoice allocations');
    const allocations = body.allocations.map((line) => [
      id(line.invoice_id),
      decimal(line.amount || '0', 'allocated amount', 12, 2),
      decimal(line.tds || '0', 'TDS amount', 12, 2)
    ]);
    if (
      new Set(allocations.map(([invoice]) => invoice)).size !==
        allocations.length ||
      allocations.some(([, paid, tds]) => Number(paid) + Number(tds) === 0)
    )
      throw fail(400, 'Each invoice allocation must be unique and positive');
    if (Number(amount) === 0 && !allocations.length)
      throw fail(400, 'Enter a payment or TDS amount');
    const receipt = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, roles);
      await client.query('SELECT pg_advisory_xact_lock(59210310,$1)', [
        req.site.companyId
      ]);
      const previous = (
        await client.query(
          'SELECT * FROM erp_payment_receipts WHERE request_id=$1',
          [key]
        )
      ).rows[0];
      if (previous) {
        if (
          previous.branch_id !== branchId ||
          previous.customer_id !== customerId
        )
          throw fail(409, 'Duplicate payment submission');
        return previous;
      }
      const customer = (
        await client.query(
          "SELECT coalesce(nullif(company_name,''),customer_name) AS name FROM billing_customers WHERE id=$1",
          [customerId]
        )
      ).rows[0];
      if (!customer) throw fail(404, 'Customer not found');
      const { fits } = (
        await client.query(
          'SELECT coalesce(sum(value),0)<=$2::numeric AS fits FROM unnest($1::numeric[]) AS value',
          [allocations.map(([, allocated]) => allocated), amount]
        )
      ).rows[0];
      if (!fits) throw fail(400, 'Cash allocations exceed the receipt amount');
      const invoiceRows = [];
      for (const [invoice, paid, tds] of allocations) {
        const matching = (
          await client.query(
            `SELECT i.invoice_number,i.invoice_date::text AS invoice_on,i.grand_total-coalesce(a.total,0)>=$4::numeric+$5::numeric AS fits
        FROM erp_job_work_invoices e JOIN billing_invoices i ON i.id=e.invoice_id LEFT JOIN LATERAL
        (SELECT sum(a.amount+a.tds) AS total FROM erp_payment_allocations a JOIN erp_payment_receipts r ON r.id=a.receipt_id
          WHERE a.invoice_id=i.id AND r.reversed_at IS NULL) a ON true
        WHERE e.branch_id=$1 AND e.customer_id=$2 AND i.id=$3 AND e.cancelled_at IS NULL`,
            [branchId, customerId, invoice, paid, tds]
          )
        ).rows[0];
        if (!matching || !matching.fits || matching.invoice_on > paymentDate)
          throw fail(
            409,
            'An allocation exceeds the invoice outstanding balance or does not match this payment'
          );
        invoiceRows.push(
          `${matching.invoice_number} · ₹${paid} received · ₹${tds} TDS`
        );
      }
      const { next } = (
        await client.query(
          "SELECT nextval(pg_get_serial_sequence('erp_payment_receipts','id')) AS next"
        )
      ).rows[0];
      const number = 'RCPT-' + next;
      const documentBody = [
        `Payment date ${paymentDate}`,
        `Amount received ₹${amount}`,
        `Mode ${mode}`,
        bankReference && `Bank reference ${bankReference}`,
        ...invoiceRows,
        remarks
      ]
        .filter(Boolean)
        .join('\n\n');
      const document = (
        await client.query(
          `INSERT INTO business_documents(kind,title,recipient,body,branch_id) VALUES('Payment receipt',$1,$2,$3,$4) RETURNING id`,
          [number, customer.name, documentBody, branchId]
        )
      ).rows[0];
      const { rows } = await client.query(
        `INSERT INTO erp_payment_receipts(id,receipt_number,branch_id,customer_id,request_id,payment_on,
      amount,payment_mode,bank_reference,remarks,receipt_document_id,created_by) OVERRIDING SYSTEM VALUE
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [
          next,
          number,
          branchId,
          customerId,
          key,
          paymentDate,
          amount,
          mode,
          bankReference,
          remarks,
          document.id,
          req.user.id
        ]
      );
      for (const [invoice, paid, tds] of allocations) {
        await client.query(
          'INSERT INTO erp_payment_allocations(receipt_id,invoice_id,amount,tds) VALUES($1,$2,$3,$4)',
          [next, invoice, paid, tds]
        );
        await updatePaymentStatus(client, invoice);
      }
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId,
        action: 'receive_payment',
        entity: 'payment_receipt',
        reference: next,
        updatedValues: { receipt: rows[0], allocations },
        reason: 'Customer payment recorded'
      });
      return rows[0];
    });
    res.status(201).json(receipt);
  })
);

async function updatePaymentStatus(client, invoiceId) {
  await client.query(
    `WITH allocations AS (SELECT coalesce(sum(a.amount+a.tds),0) AS total,
    (array_agg(r.payment_mode ORDER BY r.payment_on DESC,r.id DESC))[1] AS payment_mode
    FROM erp_payment_allocations a JOIN erp_payment_receipts r ON r.id=a.receipt_id
    WHERE a.invoice_id=$1 AND r.reversed_at IS NULL)
    UPDATE billing_invoices i SET payment_status=CASE WHEN a.total>=i.grand_total THEN 'Paid'
      WHEN a.total>0 THEN 'Partially Paid' ELSE 'Unpaid' END,payment_mode=coalesce(a.payment_mode,i.payment_mode)
    FROM allocations a WHERE i.id=$1`,
    [invoiceId]
  );
}

router.post(
  '/:id/reverse',
  route(async (req, res) => {
    const receiptId = id(req.params.id),
      reason = text(req.body?.reason, 'payment reversal reason', true, 4000);
    if (req.body?.reversal_confirmed !== true)
      throw fail(400, 'Confirm the receipt correction or payment reversal');
    const reversed = await companyTransaction(req.site, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(59210310,$1)', [
        req.site.companyId
      ]);
      const receipt = (
        await client.query(
          'SELECT * FROM erp_payment_receipts WHERE id=$1 FOR UPDATE',
          [receiptId]
        )
      ).rows[0];
      if (!receipt) throw fail(404, 'Payment receipt not found');
      await requireBranchRole(client, req.user, receipt.branch_id, [
        'management'
      ]);
      if (receipt.reversed_at) return receipt;
      const { rows } = await client.query(
        `UPDATE erp_payment_receipts SET reversed_at=now(),reversed_by=$2,reversal_reason=$3
      WHERE id=$1 RETURNING *`,
        [receiptId, req.user.id, reason]
      );
      const allocations = (
        await client.query(
          'SELECT invoice_id FROM erp_payment_allocations WHERE receipt_id=$1',
          [receiptId]
        )
      ).rows;
      for (const allocation of allocations)
        await updatePaymentStatus(client, allocation.invoice_id);
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId: receipt.branch_id,
        action: 'reverse',
        entity: 'payment_receipt',
        reference: receiptId,
        previousValues: receipt,
        updatedValues: rows[0],
        reason
      });
      return rows[0];
    });
    res.json(reversed);
  })
);

export default router;
