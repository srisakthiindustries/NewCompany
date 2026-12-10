import express from 'express';
import { authenticateUser } from '../session.js';
import { companyTransaction, requireBranchRole } from '../erp-access.js';
import { date, id } from '../erp-input.js';
import { fail, route, websiteSchema } from '../platform.js';

const router = express.Router();
router.use(authenticateUser);
const reports = {
  materials: 'Materials and inward registers',
  production: 'Production summary',
  machines: 'Machine and operator activity',
  dispatch: 'Delivery Challan register',
  financial: 'Job work billing and GST',
  payments: 'Payment register',
  profitability: 'Job work profitability',
  enquiries: 'Customer enquiries', samples: 'Sample development', quotations: 'Quotation status',
  orders: 'Pending purchase orders and line balances', operations: 'Operation-wise production',
  first_setting: 'First-setting inspections', hourly: 'In-process inspections', final_quality: 'Final inspections',
  nonconformance: 'Rejection and rework cases', pending_dispatch: 'Pending deliveries',
  customer_sales: 'Customer sales', receivables: 'Outstanding payments'
};

const operationInspections=(kind)=>`SELECT j.number AS job,s.operation_sequence,s.setting_number,i.inspected_at,i.sample_quantity,
  i.passed,i.affected_quantity,i.notes,i.report_id FROM erp_operation_inspections i JOIN erp_operation_settings s ON s.id=i.setting_id
  JOIN erp_job_cards j ON j.id=s.job_id JOIN erp_work_order_lines w ON w.id=j.work_order_line_id WHERE j.branch_id=$1
  AND ($2::int IS NULL OR j.customer_id=$2) AND (i.inspected_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $3 AND $4
  AND ($5::int IS NULL OR w.component_id=$5) AND i.kind='${kind}' ORDER BY i.id DESC`;
const companyWide=new Set(['enquiries','samples']);
const componentReports=new Set(['samples','orders','operations','first_setting','hourly','final_quality','nonconformance','pending_dispatch']);
const qualityReports=new Set(['first_setting','hourly','final_quality','nonconformance']);

const queries = {
  enquiries:`SELECT i.rfq_number,i.company_name,i.customer_name,i.pipeline_stage,i.status,i.follow_up_on::text AS follow_up,i.next_action
    FROM quote_inquiries i WHERE $1::int>0 AND ($2::int IS NULL OR i.customer_id=$2) AND i.created_at::date BETWEEN $3 AND $4 ORDER BY i.id DESC`,
  samples:`SELECT s.id AS sample_id,i.rfq_number,c.customer_part_number,s.attempt_number,s.started_on::text,s.target_on::text,s.submitted_on::text,s.status
    FROM erp_sample_attempts s JOIN quote_inquiries i ON i.id=s.inquiry_id JOIN erp_components c ON c.id=s.component_id WHERE $1::int>0
    AND ($2::int IS NULL OR s.customer_id=$2) AND s.started_on BETWEEN $3 AND $4 AND ($5::int IS NULL OR s.component_id=$5) ORDER BY s.id DESC`,
  quotations:`SELECT i.rfq_number,q.revision,c.customer_name,q.valid_until::text,
    CASE WHEN o.id IS NOT NULL THEN 'Accepted' WHEN q.quote_status IN ('Accepted','Rejected','Revised') THEN q.quote_status
         WHEN q.valid_until<CURRENT_DATE THEN 'Expired' ELSE coalesce(q.quote_status,i.status) END AS quotation_status
    FROM erp_rfq_quotations q JOIN quote_inquiries i ON i.id=q.rfq_id JOIN billing_customers c ON c.id=q.customer_id
    LEFT JOIN erp_work_orders o ON o.quotation_id=q.id WHERE q.branch_id=$1 AND ($2::int IS NULL OR q.customer_id=$2)
    AND q.created_at::date BETWEEN $3 AND $4 ORDER BY q.id DESC`,
  orders:`SELECT o.order_number,o.customer_reference,l.line_number,c.customer_part_number,l.delivery_on::text AS due_date,l.ordered_quantity,
    coalesce(posted.quantity,0) AS delivered,l.ordered_quantity-coalesce(posted.quantity,0) AS balance,o.status
    FROM erp_work_order_lines l JOIN erp_work_orders o ON o.id=l.work_order_id JOIN erp_components c ON c.id=l.component_id
    LEFT JOIN LATERAL(SELECT sum(s.quantity_delta) AS quantity FROM erp_stock_ledger s JOIN erp_job_cards j ON j.id=s.job_id
      WHERE j.work_order_line_id=l.id AND s.account='dispatched') posted ON true
    WHERE o.branch_id=$1 AND ($2::int IS NULL OR o.customer_id=$2) AND l.delivery_on BETWEEN $3 AND $4
    AND ($5::int IS NULL OR l.component_id=$5) AND o.status NOT IN ('Draft','Cancelled','Closed','Delivered')
    AND l.ordered_quantity>coalesce(posted.quantity,0) ORDER BY l.delivery_on,l.id`,
  operations:`SELECT p.production_on::text,j.number AS job,c.customer_part_number,p.operation_number AS sequence,j.operations[p.operation_number] AS operation,
    j.machine_id,coalesce(p.shift,j.shift) AS shift,sum(p.input_quantity) AS input,sum(p.produced_quantity) AS produced,
    sum(coalesce(p.accepted_quantity,p.produced_quantity)) AS accepted,sum(p.rejected_quantity) AS rejected,
    sum(p.rework_quantity) AS rework,sum(p.scrap_quantity) AS scrap,sum(p.running_hours) AS running_hours
    FROM erp_production_entries p JOIN erp_job_cards j ON j.id=p.job_id JOIN erp_work_order_lines w ON w.id=j.work_order_line_id JOIN erp_components c ON c.id=w.component_id
    WHERE j.branch_id=$1 AND ($2::int IS NULL OR j.customer_id=$2) AND p.production_on BETWEEN $3 AND $4 AND ($5::int IS NULL OR w.component_id=$5)
    GROUP BY p.production_on,j.id,c.id,p.operation_number,p.shift ORDER BY p.production_on,j.id,p.operation_number`,
  first_setting:operationInspections('first_setting'), hourly:operationInspections('in_process'),
  final_quality:`SELECT i.id AS inspection_id,j.number AS job,i.inspected_on::text,i.inspection_method,i.sample_quantity,i.accepted_quantity,
    i.rejected_quantity,i.rework_quantity,i.report_id FROM erp_final_inspections i JOIN erp_job_cards j ON j.id=i.job_id
    JOIN erp_work_order_lines w ON w.id=j.work_order_line_id WHERE j.branch_id=$1 AND ($2::int IS NULL OR j.customer_id=$2)
    AND i.inspected_on BETWEEN $3 AND $4 AND ($5::int IS NULL OR w.component_id=$5) ORDER BY i.id DESC`,
  nonconformance:`SELECT n.id AS case_id,j.number AS job,n.origin,n.rejected_quantity,n.defect,n.root_cause,n.corrective_action,n.status
    FROM erp_nonconformances n JOIN erp_job_cards j ON j.id=n.job_id JOIN erp_work_order_lines w ON w.id=j.work_order_line_id
    WHERE j.branch_id=$1 AND ($2::int IS NULL OR j.customer_id=$2) AND n.created_at::date BETWEEN $3 AND $4
    AND ($5::int IS NULL OR w.component_id=$5) ORDER BY n.id DESC`,
  pending_dispatch:`SELECT d.number,d.challan_on::text,c.customer_part_number,l.quantity,l.unit,d.status FROM erp_dispatch_challans d
    JOIN erp_dispatch_lines l ON l.challan_id=d.id JOIN erp_job_cards j ON j.id=l.job_id
    JOIN erp_work_order_lines w ON w.id=j.work_order_line_id JOIN erp_components c ON c.id=w.component_id
    WHERE d.branch_id=$1 AND ($2::int IS NULL OR d.customer_id=$2) AND d.challan_on BETWEEN $3 AND $4
    AND ($5::int IS NULL OR w.component_id=$5) AND d.status IN ('Draft','Confirmed') ORDER BY d.challan_on,d.id`,
  customer_sales:`SELECT b.customer_name,count(*) AS invoice_count,sum(i.subtotal) AS taxable,sum(i.grand_total) AS grand_total
    FROM erp_job_work_invoices e JOIN billing_invoices i ON i.id=e.invoice_id JOIN billing_customers b ON b.id=e.customer_id
    WHERE e.branch_id=$1 AND ($2::int IS NULL OR e.customer_id=$2) AND i.invoice_date BETWEEN $3 AND $4 AND e.cancelled_at IS NULL
    GROUP BY b.id ORDER BY b.customer_name`,
  receivables:`SELECT b.customer_name,i.invoice_number,i.invoice_date::text,i.due_date::text,i.grand_total,
    i.grand_total-coalesce(p.settled,0) AS outstanding FROM erp_job_work_invoices e JOIN billing_invoices i ON i.id=e.invoice_id
    JOIN billing_customers b ON b.id=e.customer_id LEFT JOIN LATERAL(SELECT sum(a.amount+a.tds) AS settled FROM erp_payment_allocations a
      JOIN erp_payment_receipts r ON r.id=a.receipt_id WHERE a.invoice_id=i.id AND r.reversed_at IS NULL) p ON true
    WHERE e.branch_id=$1 AND ($2::int IS NULL OR e.customer_id=$2) AND i.invoice_date BETWEEN $3 AND $4
    AND e.cancelled_at IS NULL AND i.grand_total>coalesce(p.settled,0) ORDER BY i.due_date,i.id`,
  materials: `SELECT i.inward_number,i.inward_on::text AS inward_date,i.challan_number,i.ownership,c.customer_name,b.description,b.grade,b.heat_number,b.batch_number,b.unit,
    b.received_quantity,b.accepted_quantity,b.received_quantity-b.accepted_quantity AS rejected_quantity,b.accepted_weight,CURRENT_DATE-i.inward_on AS age_days
    FROM erp_material_inwards i JOIN erp_material_batches b ON b.inward_id=i.id JOIN billing_customers c ON c.id=i.customer_id
    WHERE i.branch_id=$1 AND ($2::integer IS NULL OR i.customer_id=$2) AND i.inward_on BETWEEN $3 AND $4 AND i.confirmed_at IS NOT NULL
    ORDER BY i.inward_on,i.id,b.id`,
  production: `SELECT date_trunc($5,p.production_on)::date::text AS period,c.customer_part_number,c.name AS component,
    sum(p.produced_quantity) FILTER(WHERE p.operation_number=cardinality(j.operations)) AS completed_quantity,
    sum(p.running_hours) AS running_hours,sum(p.setup_hours) AS setup_hours,sum(p.downtime_hours) AS downtime_hours
    FROM erp_production_entries p JOIN erp_job_cards j ON j.id=p.job_id JOIN erp_work_order_lines l ON l.id=j.work_order_line_id
    JOIN erp_components c ON c.id=l.component_id WHERE j.branch_id=$1 AND ($2::integer IS NULL OR j.customer_id=$2)
    AND p.production_on BETWEEN $3 AND $4 GROUP BY 1,c.id ORDER BY 1,c.customer_part_number`,
  machines: `SELECT p.production_on::text AS day,j.website_id,j.machine_id,j.shift,u.username AS operator,
    sum(p.running_hours) AS running_hours,sum(p.setup_hours) AS setup_hours,sum(p.downtime_hours) AS downtime_hours
    FROM erp_production_entries p JOIN erp_job_cards j ON j.id=p.job_id JOIN admin_users u ON u.id=j.operator_id
    WHERE j.branch_id=$1 AND ($2::integer IS NULL OR j.customer_id=$2) AND p.production_on BETWEEN $3 AND $4
    GROUP BY p.production_on,j.website_id,j.machine_id,j.shift,u.id ORDER BY p.production_on,j.website_id,j.machine_id,u.id`,
  dispatch: `SELECT d.number,d.challan_on::text AS challan_date,c.customer_name,d.status,p.customer_part_number,l.quantity,l.unit,l.weight,
    CASE WHEN d.status IN ('Dispatched','Acknowledged') THEN coalesce(a.quantity,0) END AS billed_quantity,
    CASE WHEN d.status IN ('Dispatched','Acknowledged') THEN l.quantity-coalesce(a.quantity,0) END AS unbilled_quantity
    FROM erp_dispatch_challans d JOIN erp_dispatch_lines l ON l.challan_id=d.id JOIN billing_customers c ON c.id=d.customer_id
    JOIN erp_job_cards j ON j.id=l.job_id JOIN erp_work_order_lines w ON w.id=j.work_order_line_id JOIN erp_components p ON p.id=w.component_id
    LEFT JOIN LATERAL(SELECT sum(a.quantity) AS quantity FROM erp_invoice_challan_allocations a JOIN erp_job_work_invoices e ON e.invoice_id=a.invoice_id
      WHERE a.dispatch_line_id=l.id AND e.cancelled_at IS NULL) a ON true
    WHERE d.branch_id=$1 AND ($2::integer IS NULL OR d.customer_id=$2) AND d.challan_on BETWEEN $3 AND $4 ORDER BY d.challan_on,d.id,l.id`,
  financial: `SELECT i.invoice_number,i.invoice_date::text AS invoice_date,e.period_start::text,e.period_end::text,i.customer_name,
    i.subtotal AS taxable,i.total_cgst,i.total_sgst,i.total_igst,i.grand_total,i.payment_status
    FROM erp_job_work_invoices e JOIN billing_invoices i ON i.id=e.invoice_id WHERE e.branch_id=$1 AND ($2::integer IS NULL OR e.customer_id=$2)
    AND i.invoice_date BETWEEN $3 AND $4 AND e.cancelled_at IS NULL ORDER BY i.invoice_date,i.id`,
  payments: `SELECT p.receipt_number,p.payment_on::text AS payment_date,c.customer_name,p.payment_mode,p.bank_reference,p.amount,
    coalesce(a.cash,0) AS cash_allocated,coalesce(a.tds,0) AS tds,CASE WHEN p.reversed_at IS NULL THEN p.amount-coalesce(a.cash,0) ELSE 0 END AS advance,
    CASE WHEN p.reversed_at IS NULL THEN 'Posted' ELSE 'Reversed' END AS status
    FROM erp_payment_receipts p JOIN billing_customers c ON c.id=p.customer_id LEFT JOIN LATERAL
    (SELECT sum(amount) AS cash,sum(tds) AS tds FROM erp_payment_allocations WHERE receipt_id=p.id) a ON true
    WHERE p.branch_id=$1 AND ($2::integer IS NULL OR p.customer_id=$2) AND p.payment_on BETWEEN $3 AND $4 ORDER BY p.payment_on,p.id`,
  profitability: `WITH billed AS (SELECT j.id,j.number,c.customer_name,j.planned_quantity,sum(a.quantity) AS billed_quantity,sum(a.taxable_amount) AS revenue
    FROM erp_invoice_challan_allocations a JOIN erp_job_work_invoices e ON e.invoice_id=a.invoice_id JOIN billing_invoices i ON i.id=e.invoice_id
    JOIN erp_dispatch_lines d ON d.id=a.dispatch_line_id JOIN erp_job_cards j ON j.id=d.job_id JOIN billing_customers c ON c.id=e.customer_id
    WHERE e.branch_id=$1 AND ($2::integer IS NULL OR e.customer_id=$2) AND i.invoice_date BETWEEN $3 AND $4 AND e.cancelled_at IS NULL GROUP BY j.id,c.id),
    costs AS (SELECT b.*,r.hourly_rate,coalesce(p.hours,0) AS machine_hours,coalesce(x.total,0) AS processing_expenses,
      coalesce(q.accepted,0) AS accepted_quantity FROM billed b LEFT JOIN erp_job_cost_rates r ON r.job_id=b.id
      LEFT JOIN LATERAL (SELECT sum(running_hours+setup_hours) AS hours FROM erp_production_entries WHERE job_id=b.id) p ON true
      LEFT JOIN LATERAL (SELECT sum(amount) AS total FROM erp_job_expenses WHERE job_id=b.id AND expense_on<=$4) x ON true
      LEFT JOIN LATERAL (SELECT sum(accepted_quantity) AS accepted FROM erp_final_inspections WHERE job_id=b.id) q ON true)
    SELECT number,customer_name,billed_quantity,revenue,machine_hours,hourly_rate,processing_expenses,accepted_quantity,
      round((machine_hours*hourly_rate+processing_expenses)*billed_quantity/nullif(accepted_quantity,0),2) AS allocated_processing_cost,
      revenue-round((machine_hours*hourly_rate+processing_expenses)*billed_quantity/nullif(accepted_quantity,0),2) AS estimated_job_profit
    FROM costs ORDER BY number`
};

async function load(req, filters) {
  const name = req.params.name,
    branchId = id(filters.branchId),
    customerId = filters.customerId ? id(filters.customerId) : null;
  if (!Object.hasOwn(reports, name)) throw fail(404, 'Report not found');
  const start = date(filters.start, 'report start date'),
    end = date(filters.end, 'report end date');
  const grouping = filters.group || 'day';
  if (start > end || !['day', 'week', 'month'].includes(grouping))
    throw fail(400, 'Enter a valid report period and grouping');
  const financial = ['financial', 'payments', 'profitability','customer_sales','receivables'].includes(name);
  if(companyWide.has(name) && !['admin','superadmin'].includes(req.user.role)) throw fail(403,'Company-wide sales report requires an administrator');
  return companyTransaction(req.site, async (client) => {
    await requireBranchRole(
      client,
      req.user,
      branchId,
      financial
        ? ['accounts', 'management']
        : qualityReports.has(name) ? ['management','quality_inspector','quality_manager'] : ['management', 'stores', 'production_supervisor', 'dispatch']
    );
    const args = [branchId, customerId, start, end];
    if (name === 'production') args.push(grouping);
    if (componentReports.has(name)) args.push(filters.componentId ? id(filters.componentId) : null);
    const result = await client.query(queries[name], args);
    if (name === 'machines') {
      const current = websiteSchema(req.site.websiteId);
      const machines = (
        await client.query(`SELECT m.id,m.machine_name,s.working_hours FROM ${current}.machinery_equipment m
        LEFT JOIN ${current}.erp_machine_settings s ON s.machine_id=m.id`)
      ).rows;
      // Multiple operators or shifts can share the same machine-day capacity.
      const totals = new Map();
      for (const row of result.rows) {
        const key = `${row.website_id}/${row.machine_id}/${row.day}`;
        totals.set(key, (totals.get(key) || 0) + Number(row.running_hours));
      }
      for (const row of result.rows) {
        const machine =
          row.website_id === req.site.websiteId
            ? machines.find((item) => item.id === row.machine_id)
            : null;
        row.machine_name =
          machine?.machine_name ??
          `Site ${row.website_id} / Machine ${row.machine_id}`;
        row.configured_daily_capacity = machine?.working_hours ?? null;
        row.machine_day_utilization_pct =
          Number(machine?.working_hours) > 0
            ? (
                (100 *
                  totals.get(
                    `${row.website_id}/${row.machine_id}/${row.day}`
                  )) /
                Number(machine.working_hours)
              ).toFixed(2)
            : null;
      }
    }
    return { title: reports[name], rows: result.rows, branchId, start, end };
  });
}

router.get(
  '/:name',
  route(async (req, res) => res.json(await load(req, req.query)))
);
router.post(
  '/:name/print',
  route(async (req, res) => {
    const report = await load(req, req.body ?? {});
    if (report.rows.length > 1000)
      throw fail(
        400,
        'Use a shorter date range for print or export the report'
      );
    const document = await companyTransaction(req.site, async (client) => {
      const lines = report.rows.map((row) =>
        Object.entries(row)
          .map(([key, value]) => `${key.replaceAll('_', ' ')} ${value ?? '—'}`)
          .join(' · ')
      );
      const { rows } = await client.query(
        `INSERT INTO business_documents(kind,title,recipient,body,branch_id) VALUES('Report',$1,$2,$3,$4) RETURNING id`,
        [
          report.title,
          'Internal report',
          [`Period ${report.start} to ${report.end}`, ...lines].join('\n\n'),
          report.branchId
        ]
      );
      return rows[0];
    });
    res.status(201).json(document);
  })
);

export default router;
