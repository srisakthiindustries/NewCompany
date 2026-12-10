import express from 'express';
import { authenticateUser } from '../session.js';
import {
  companyTransaction,
  recordErpAudit,
  requireBranchRole
} from '../erp-access.js';
import { date, decimal, id, submissionId, text } from '../erp-input.js';
import { fail, route } from '../platform.js';
import { calculateClassifiedInvoice, calculateInvoice } from './billing.js';
import { resolveSalesTax } from '../gst-sales.js';
import { invoiceIssuer } from '../company-identity.js';

const router = express.Router();
router.use(authenticateUser);
const accountsRoles = ['accounts', 'management'];

const eligible = `SELECT l.id,l.quantity AS delivered_quantity,l.weight,l.unit,d.id AS challan_id,d.number,d.challan_on::text AS challan_on,
  d.branch_id,d.customer_id,d.status,j.number AS job_number,o.order_number,o.customer_reference,o.gst_terms,w.agreed_rate,w.rate_method,w.hsn_sac,w.gst_rate,
  c.id AS component_id,c.name AS component_name,c.customer_part_number,
  coalesce(a.quantity,0) AS billed_quantity,l.quantity-coalesce(a.quantity,0) AS unbilled_quantity,
  CURRENT_DATE-d.challan_on AS age_days,CASE w.rate_method
    WHEN 'component' THEN round((l.quantity-coalesce(a.quantity,0))*w.agreed_rate,2)
    WHEN 'kilogram' THEN round((l.quantity-coalesce(a.quantity,0))*l.weight/l.quantity*w.agreed_rate,2) END AS unbilled_amount
  FROM erp_dispatch_lines l JOIN erp_dispatch_challans d ON d.id=l.challan_id JOIN erp_job_cards j ON j.id=l.job_id
  JOIN erp_work_order_lines w ON w.id=j.work_order_line_id JOIN erp_work_orders o ON o.id=w.work_order_id
  JOIN erp_components c ON c.id=w.component_id LEFT JOIN LATERAL
  (SELECT sum(a.quantity) AS quantity FROM erp_invoice_challan_allocations a JOIN erp_job_work_invoices e ON e.invoice_id=a.invoice_id
   WHERE a.dispatch_line_id=l.id AND e.cancelled_at IS NULL) a ON true
  WHERE d.branch_id=$1 AND d.customer_id=$2 AND d.status IN ('Dispatched','Acknowledged')`;

router.get(
  '/unbilled',
  route(async (req, res) => {
    const branchId = id(req.query.branchId),
      customerId = id(req.query.customerId);
    const start = date(req.query.start, 'billing period start'),
      end = date(req.query.end, 'billing period end');
    if (end < start)
      throw fail(400, 'Billing period end must be on or after the start date');
    const lines = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, accountsRoles);
      return (
        await client.query(
          eligible +
            ` AND d.challan_on <= $3 AND l.quantity>coalesce(a.quantity,0)
      ORDER BY d.challan_on,l.id`,
          [branchId, customerId, end]
        )
      ).rows;
    });
    res.json({
      current: lines.filter((line) => line.challan_on >= start),
      earlier: lines.filter((line) => line.challan_on < start)
    });
  })
);

function readSelection(body) {
  const branchId = id(body.branch_id),
    customerId = id(body.customer_id);
  const start = date(body.period_start, 'billing period start'),
    end = date(body.period_end, 'billing period end');
  if (end < start)
    throw fail(400, 'Billing period end must be on or after the start date');
  const presentation = body.presentation || 'challan';
  if (!['challan', 'component'].includes(presentation))
    throw fail(400, 'Choose an invoice presentation');
  if (typeof body.is_interstate !== 'boolean')
    throw fail(400, 'Choose the GST treatment for the invoice');
  if (
    !Array.isArray(body.lines) ||
    !body.lines.length ||
    body.lines.length > 250 ||
    body.lines.some((line) => !line || typeof line !== 'object')
  )
    throw fail(400, 'Choose between 1 and 250 eligible Delivery Challan lines');
  const chosen = body.lines.map((line) => [
    id(line.id),
    decimal(line.quantity, 'billing quantity', 12, 4, true),
    line.rate_units
      ? decimal(line.rate_units, 'job work billing units', 12, 4, true)
      : null
  ]);
  if (new Set(chosen.map(([lineId]) => lineId)).size !== chosen.length)
    throw fail(400, 'Select each Delivery Challan line once');
  return {
    branchId,
    customerId,
    start,
    end,
    presentation,
    chosen,
    isInterstate: body.is_interstate,
    includeEarlier: body.include_earlier === true
  };
}

async function calculations(client, selection, tax) {
  const {
    branchId,
    customerId,
    start,
    end,
    presentation,
    chosen,
    isInterstate,
    includeEarlier
  } = selection;
  const lines = (
    await client.query(
      eligible +
        ` AND l.id=ANY($3::int[]) AND d.challan_on<=$4 AND ($5::boolean OR d.challan_on>=$6)
    ORDER BY d.challan_on,l.id`,
      [
        branchId,
        customerId,
        chosen.map(([lineId]) => lineId),
        end,
        includeEarlier,
        start
      ]
    )
  ).rows;
  if (lines.length !== chosen.length)
    throw fail(
      409,
      'Some selected Delivery Challan lines are outside the approved period or scope'
    );
  if (lines.some((line) => line.gst_terms?.supply_type && line.gst_terms.supply_type !== tax?.details.supply_type))
    throw fail(409, 'The invoice GST treatment must match the selected work orders. Bill orders with different treatments separately.');
  const allocations = [];
  const groups = new Map();
  const names = lines
    .map((line) => line.number)
    .filter((number, index, all) => all.indexOf(number) === index);
  for (const line of lines) {
    const [, quantity, override] = chosen.find(
      ([lineId]) => lineId === line.id
    );
    const { fits, proportional } = (
      await client.query(
        `SELECT $1::numeric<=$2::numeric AS fits,
      round($3::numeric*$1::numeric/$4::numeric,4) AS proportional`,
        [quantity, line.unbilled_quantity, line.weight, line.delivered_quantity]
      )
    ).rows[0];
    if (!fits)
      throw fail(
        409,
        'A selected Delivery Challan quantity has already been billed or exceeds eligible quantity'
      );
    let rateUnits = override;
    let unit = 'Service units';
    if (line.rate_method === 'component') {
      rateUnits = quantity;
      unit = line.unit;
    }
    if (line.rate_method === 'kilogram') {
      rateUnits = proportional;
      unit = 'KG';
    }
    if (!rateUnits || Number(rateUnits) <= 0)
      throw fail(
        400,
        'Enter approved billing units for the selected job work rate'
      );
    const amount = (
      await client.query('SELECT round($1::numeric*$2::numeric,2) AS amount', [
        rateUnits,
        line.agreed_rate
      ])
    ).rows[0].amount;
    allocations.push({
      ...line,
      invoice_quantity: quantity,
      rate_units: rateUnits,
      taxable_amount: amount
    });
    const description = `${line.component_name} · ${line.customer_part_number}`;
    const group =
      presentation === 'challan'
        ? String(line.id)
        : JSON.stringify([
            line.component_id,
            line.agreed_rate,
            line.gst_rate,
            line.hsn_sac,
            unit,
            line.rate_method
          ]);
    const item = groups.get(group) || {
      item_desc:
        presentation === 'challan'
          ? `${line.number} · ${description}`
          : description,
      hsn_sac: line.hsn_sac,
      uom: unit,
      rate: line.agreed_rate,
      gst_rate: line.gst_rate,
      quantity: 0,
      taxable_amount: 0
    };
    item.quantity += Number(rateUnits);
    item.taxable_amount += Number(amount);
    groups.set(group, item);
  }
  const totals = tax?.details.supply_type ? await calculateClassifiedInvoice(client, [...groups.values()], tax, true) : calculateInvoice([...groups.values()], isInterstate, {
    allowZeroTax: true,
    useAllocatedTaxable: true
  });
  return { totals, allocations, challanNumbers: names, gst_details: tax?.details ?? {} };
}

async function billingCustomer(client, customerId) {
  const { rows: [customer] } = await client.query(
    "SELECT *,coalesce(nullif(company_name,''),customer_name) AS name FROM billing_customers WHERE id=$1 FOR SHARE",
    [customerId]
  );
  if (!customer) throw fail(404, 'Customer not found.');
  return customer;
}

router.post(
  '/preview',
  route(async (req, res) => {
    const selection = readSelection(req.body ?? {});
    const result = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(
        client,
        req.user,
        selection.branchId,
        accountsRoles
      );
      const customer = await billingCustomer(client, selection.customerId);
      const issued = req.body.invoice_date ? date(req.body.invoice_date, 'invoice date') : selection.end;
      const issuer = await invoiceIssuer(client, req.site.companyId, issued, selection.branchId);
      const tax = await resolveSalesTax(client, req.body, customer, issued, selection.branchId, { issuer, services: true });
      return calculations(client, selection, tax);
    });
    res.json(result);
  })
);

router.post(
  '/invoices',
  route(async (req, res) => {
    const body = req.body ?? {},
      selection = readSelection(body);
    const key = submissionId(body.request_id),
      issued = date(body.invoice_date, 'invoice date');
    const due = body.due_date ? date(body.due_date, 'due date') : null;
    if (issued < selection.end || (due && due < issued))
      throw fail(
        400,
        'Invoice and due dates must follow the selected billing period'
      );
    const place = text(body.place_of_supply, 'place of supply', false, 100);
    const notes = text(body.notes, 'invoice notes', false, 4000);
    const timingReason = text(
      body.timing_reason,
      'billing timing review reason',
      false,
      4000
    );
    const { branchId, customerId, start, end, presentation } =
      selection;
    const invoice = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, accountsRoles);
      await client.query('SELECT pg_advisory_xact_lock(59210310,$1)', [
        req.site.companyId
      ]);
      const replay = (
        await client.query(
          `SELECT i.*,e.annexure_id FROM erp_job_work_invoices e JOIN billing_invoices i ON i.id=e.invoice_id
      WHERE e.request_id=$1 AND e.branch_id=$2 AND e.customer_id=$3 AND e.cancelled_at IS NULL`,
          [key, branchId, customerId]
        )
      ).rows[0];
      if (replay) return replay;
      const customer = await billingCustomer(client, customerId);
      const issuer = await invoiceIssuer(client, req.site.companyId, issued, branchId);
      const tax = await resolveSalesTax(client, body, customer, issued, branchId, { issuer, services: true });
      const isInterstate = tax.interstate;
      const { totals, allocations, challanNumbers } = await calculations(
        client,
        selection,
        tax
      );
      const timing = (
        await client.query(
          `SELECT billing_age_days FROM erp_branch_policies WHERE branch_id=$1`,
          [branchId]
        )
      ).rows[0]?.billing_age_days;
      if (
        timing &&
        !timingReason &&
        (
          await client.query(
            `SELECT 1 FROM unnest($1::date[]) AS posted WHERE $2::date-posted>$3 LIMIT 1`,
            [allocations.map((line) => line.challan_on), issued, timing]
          )
        ).rowCount
      )
        throw fail(
          409,
          'One or more deliveries exceed the configured billing age. Enter a timing review reason before finalizing.'
        );
      const financialYear =
        Number(issued.slice(0, 4)) - (Number(issued.slice(5, 7)) < 4 ? 1 : 0);
      const prefix = `INV/${financialYear}-${String(financialYear + 1).slice(-2)}/`;
      const { next } = (
        await client.query(
          `SELECT coalesce(max(substring(invoice_number FROM $1)::integer),0)+1 AS next
      FROM billing_invoices WHERE invoice_number LIKE $2`,
          ['^' + prefix + '([0-9]{1,8})$', prefix + '%']
        )
      ).rows[0];
      const number = prefix + String(next).padStart(4, '0');
      const taxRates = new Set(
        totals.processedItems.map((item) => item.gst_rate)
      );
      const uniformRate =
        taxRates.size === 1 ? totals.processedItems[0].gst_rate : null;
      const { rows } = await client.query(
        `INSERT INTO billing_invoices(invoice_number,invoice_date,due_date,challan_number,customer_id,
      customer_name,customer_gstin,billing_address,place_of_supply,items,subtotal,cgst_rate,total_cgst,sgst_rate,total_sgst,
      igst_rate,total_igst,round_off,grand_total,amount_in_words,notes,gst_details,gst_lut_id,issuer_snapshot)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) RETURNING *`,
        [
          number,
          issued,
          due,
          challanNumbers.join(', ').slice(0, 100),
          customerId,
          customer.name,
          tax.details.country && tax.details.country !== 'IN' ? '' : customer.gstin,
          customer.billing_address,
          tax.details.place_of_supply_code || place || customer.state,
          JSON.stringify(totals.processedItems),
          totals.subtotal,
          isInterstate ? 0 : uniformRate == null ? null : uniformRate / 2,
          totals.totalCgst,
          isInterstate ? 0 : uniformRate == null ? null : uniformRate / 2,
          totals.totalSgst,
          isInterstate ? uniformRate : 0,
          totals.totalIgst,
          totals.roundOff,
          totals.roundedGrandTotal,
          totals.amountInWords,
          notes,
          tax.details,
          tax.lutId,
          issuer
        ]
      );
      const invoice = rows[0];
      const annexure = [
        `Invoice ${number}`,
        `Billing period ${start} to ${end}`,
        ...allocations.map(
          (line) =>
            `${line.number} · ${line.challan_on} · ${line.customer_part_number} ${line.component_name} · ${line.invoice_quantity} ${line.unit} · Rate ₹${line.agreed_rate} · Taxable ₹${line.taxable_amount}`
        )
      ].join('\n\n');
      const document = (
        await client.query(
          `INSERT INTO business_documents(kind,title,recipient,body,branch_id)
      VALUES('Invoice annexure',$1,$2,$3,$4) RETURNING id`,
          [
            number + ' — Delivery Challan annexure',
            customer.name,
            annexure,
            branchId
          ]
        )
      ).rows[0];
      await client.query(
        `INSERT INTO erp_job_work_invoices(invoice_id,branch_id,customer_id,period_start,period_end,presentation,request_id,annexure_id,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          invoice.id,
          branchId,
          customerId,
          start,
          end,
          presentation,
          key,
          document.id,
          req.user.id
        ]
      );
      for (const line of allocations)
        await client.query(
          `INSERT INTO erp_invoice_challan_allocations(invoice_id,dispatch_line_id,quantity,rate,rate_units,gst_rate,taxable_amount)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,
          [
            invoice.id,
            line.id,
            line.invoice_quantity,
            line.agreed_rate,
            line.rate_units,
            tax.rateOverride ?? line.gst_rate,
            line.taxable_amount
          ]
        );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId,
        action: 'invoice',
        entity: 'job_work_invoice',
        reference: invoice.id,
        updatedValues: { invoice_number: number, allocations },
        reason: timingReason || 'Consolidated job work invoice finalized'
      });
      return { ...invoice, annexure_id: document.id };
    }).catch((error) => {
      if (error.code === '23505')
        throw fail(
          409,
          'The invoice number or submission ID has already been used. Refresh the invoice preview.'
        );
      throw error;
    });
    res.status(201).json(invoice);
  })
);

router.post(
  '/invoices/:id/cancel',
  route(async (req, res) => {
    const invoiceId = id(req.params.id),
      reason = text(req.body?.reason, 'cancellation reason', true, 4000);
    const result = await companyTransaction(req.site, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(59210310,$1)', [
        req.site.companyId
      ]);
      const invoice = (
        await client.query(
          'SELECT * FROM erp_job_work_invoices WHERE invoice_id=$1 FOR UPDATE',
          [invoiceId]
        )
      ).rows[0];
      if (!invoice) throw fail(404, 'Job work invoice not found');
      await requireBranchRole(client, req.user, invoice.branch_id, [
        'management'
      ]);
      if (invoice.cancelled_at) return invoice;
      if (
        (
          await client.query(
            `SELECT 1 FROM erp_payment_allocations a JOIN erp_payment_receipts r ON r.id=a.receipt_id
      WHERE a.invoice_id=$1 AND r.reversed_at IS NULL LIMIT 1`,
            [invoiceId]
          )
        ).rowCount
      ) {
        throw fail(
          409,
          'Reverse the payment allocations before cancelling this invoice'
        );
      }
      const { rows } = await client.query(
        `UPDATE erp_job_work_invoices SET cancelled_at=now(),cancelled_by=$2,cancellation_reason=$3
      WHERE invoice_id=$1 RETURNING *`,
        [invoiceId, req.user.id, reason]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId: invoice.branch_id,
        action: 'cancel',
        entity: 'job_work_invoice',
        reference: invoiceId,
        previousValues: invoice,
        updatedValues: rows[0],
        reason
      });
      return rows[0];
    });
    res.json(result);
  })
);

export default router;
