import express from 'express';
import { authenticateUser } from '../session.js';
import { companyTransaction, requireBranchRole } from '../erp-access.js';
import { date, id, text } from '../erp-input.js';
import { fail, route } from '../platform.js';

const router = express.Router();
router.get(
  '/',
  authenticateUser,
  route(async (req, res) => {
    const branchId = id(req.query.branchId),
      customerId = req.query.customerId ? id(req.query.customerId) : null;
    const start = date(req.query.start, 'dashboard start date'),
      end = date(req.query.end, 'dashboard end date');
    const componentId=req.query.componentId ? id(req.query.componentId):null;
    const orderId=req.query.orderId ? id(req.query.orderId):null;
    const machineId=req.query.machineId ? id(req.query.machineId):null;
    const operatorId=req.query.operatorId ? id(req.query.operatorId):null;
    const shift=text(req.query.shift,'shift',false,80);
    if (end < start)
      throw fail(400, 'Dashboard end date must be on or after the start date');
    const data = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, ['management']);
      const args = [branchId, customerId, start, end];
      const sales = (
        await client.query(
          `WITH quote_metrics AS (
        SELECT count(DISTINCT q.rfq_id) FILTER(WHERE r.status='Quoted') AS quotations_pending,
          count(DISTINCT q.rfq_id) FILTER(WHERE r.status='Approved') AS quotations_approved
        FROM erp_rfq_quotations q JOIN quote_inquiries r ON r.id=q.rfq_id
        WHERE q.branch_id=$1 AND ($2::integer IS NULL OR q.customer_id=$2) AND q.created_at::date BETWEEN $3 AND $4
      ), order_metrics AS (
        SELECT count(*) AS active_orders FROM erp_work_orders WHERE branch_id=$1 AND ($2::integer IS NULL OR customer_id=$2)
          AND status NOT IN ('Draft','Closed','Cancelled','Delivered')
      ), pending AS (
        SELECT coalesce(sum(greatest(w.ordered_quantity-coalesce(d.quantity,0),0)),0) AS pending_order_quantity
        FROM erp_work_order_lines w JOIN erp_work_orders o ON o.id=w.work_order_id
        LEFT JOIN LATERAL (SELECT sum(l.quantity_delta) AS quantity FROM erp_stock_ledger l JOIN erp_job_cards j ON j.id=l.job_id
          WHERE j.work_order_line_id=w.id AND l.account='dispatched') d ON true
        WHERE o.branch_id=$1 AND ($2::integer IS NULL OR o.customer_id=$2) AND o.status NOT IN ('Draft','Closed','Cancelled','Delivered')
      ) SELECT * FROM quote_metrics,order_metrics,pending`,
          args
        )
      ).rows[0];
      const materials = (
        await client.query(
          `WITH totals AS (SELECT c.customer_name,b.id AS batch_id,l.account,coalesce(l.unit,b.unit) AS unit,
        sum(l.quantity_delta) AS quantity,sum(l.weight_delta) AS weight,CURRENT_DATE-i.inward_on AS age_days
      FROM erp_stock_ledger l JOIN erp_material_batches b ON b.id=l.batch_id JOIN billing_customers c ON c.id=b.customer_id
      JOIN erp_material_inwards i ON i.id=b.inward_id WHERE b.branch_id=$1 AND ($2::integer IS NULL OR b.customer_id=$2)
      AND i.ownership='customer' AND l.account IN ('raw','wip','finished','incoming_rejected','rejected','rework','scrap') GROUP BY c.id,b.id,l.account,l.unit,i.id)
      SELECT customer_name,account,unit,sum(quantity) AS quantity,sum(weight) AS weight,max(age_days) AS oldest_days,
        count(*) FILTER(WHERE quantity<0 OR weight<0) AS negative_batches FROM totals
      GROUP BY customer_name,account,unit HAVING sum(quantity)<>0 OR sum(weight)<>0 ORDER BY customer_name,account,unit`,
          [branchId, customerId]
        )
      ).rows;
      const flows = (
        await client.query(
          `SELECT count(*) FILTER(WHERE inward_on=CURRENT_DATE) AS received_today
      FROM erp_material_inwards WHERE branch_id=$1 AND ($2::integer IS NULL OR customer_id=$2) AND confirmed_at IS NOT NULL`,
          [branchId, customerId]
        )
      ).rows[0];
      const production = (
        await client.query(
          `WITH jobs AS (SELECT j.*,coalesce(q.checked,0) AS inspected FROM erp_job_cards j
      LEFT JOIN LATERAL (SELECT sum(accepted_quantity+rejected_quantity+rework_quantity) AS checked FROM erp_final_inspections WHERE job_id=j.id) q ON true
      WHERE j.branch_id=$1 AND ($2::integer IS NULL OR j.customer_id=$2)), entries AS (
      SELECT coalesce(sum(p.produced_quantity) FILTER(WHERE p.production_on=CURRENT_DATE AND p.operation_number=cardinality(j.operations)),0) AS actual_today,
      coalesce(sum(p.running_hours) FILTER(WHERE p.production_on BETWEEN $3 AND $4),0) AS machine_running_hours
      FROM erp_production_entries p JOIN jobs j ON j.id=p.job_id), inspections AS (
      SELECT coalesce(sum(i.accepted_quantity),0) AS accepted,coalesce(sum(i.rejected_quantity),0) AS rejected,coalesce(sum(i.rework_quantity),0) AS rework
      FROM erp_final_inspections i JOIN jobs j ON j.id=i.job_id WHERE i.inspected_on BETWEEN $3 AND $4), counts AS (
      SELECT count(*) FILTER(WHERE inspected<planned_quantity) AS active_jobs,count(*) FILTER(WHERE inspected>=planned_quantity) AS inspected_jobs,
        coalesce(sum(planned_quantity) FILTER(WHERE planned_start=CURRENT_DATE),0) AS planned_today FROM jobs)
      SELECT * FROM counts,entries,inspections`,
          args
        )
      ).rows[0];
      const finance = (
        await client.query(
          `WITH invoices AS (
      SELECT i.*,i.grand_total-coalesce(a.settled,0) AS outstanding FROM erp_job_work_invoices e JOIN billing_invoices i ON i.id=e.invoice_id
      LEFT JOIN LATERAL (SELECT sum(a.amount+a.tds) AS settled FROM erp_payment_allocations a JOIN erp_payment_receipts r ON r.id=a.receipt_id
        WHERE a.invoice_id=i.id AND r.reversed_at IS NULL) a ON true
      WHERE e.branch_id=$1 AND ($2::integer IS NULL OR e.customer_id=$2) AND e.cancelled_at IS NULL
    ), due AS (SELECT coalesce(sum(outstanding),0) AS outstanding,count(*) FILTER(WHERE outstanding>0 AND due_date<CURRENT_DATE) AS overdue_invoices FROM invoices),
    totals AS (SELECT coalesce(sum(subtotal),0) AS taxable_job_work,coalesce(sum(grand_total),0) AS gross_job_work,
        coalesce(sum(total_cgst+total_sgst+total_igst),0) AS gst_amount FROM invoices WHERE invoice_date BETWEEN $3 AND $4),
    cash AS (SELECT coalesce(sum(amount),0) AS payments_received FROM erp_payment_receipts WHERE branch_id=$1 AND ($2::integer IS NULL OR customer_id=$2)
      AND payment_on BETWEEN $3 AND $4 AND reversed_at IS NULL), unbilled AS (SELECT count(DISTINCT d.id) FILTER(WHERE d.status IN ('Dispatched','Acknowledged') AND l.quantity>coalesce(a.billed,0)) AS unbilled_challans,
        count(DISTINCT d.id) FILTER(WHERE d.status IN ('Draft','Confirmed')) AS pending_deliveries,
        count(DISTINCT d.id) FILTER(WHERE d.challan_on BETWEEN $3 AND $4 AND d.status IN ('Dispatched','Acknowledged')) AS posted_challans,
        coalesce(sum(CASE w.rate_method WHEN 'component' THEN (l.quantity-coalesce(a.billed,0))*w.agreed_rate
          WHEN 'kilogram' THEN (l.quantity-coalesce(a.billed,0))*l.weight/l.quantity*w.agreed_rate END)
          FILTER(WHERE d.status IN ('Dispatched','Acknowledged') AND l.quantity>coalesce(a.billed,0)),0) AS known_unbilled_value
      FROM erp_dispatch_challans d JOIN erp_dispatch_lines l ON l.challan_id=d.id JOIN erp_job_cards j ON j.id=l.job_id
      JOIN erp_work_order_lines w ON w.id=j.work_order_line_id LEFT JOIN LATERAL (SELECT sum(a.quantity) AS billed FROM erp_invoice_challan_allocations a
        JOIN erp_job_work_invoices e ON e.invoice_id=a.invoice_id WHERE a.dispatch_line_id=l.id AND e.cancelled_at IS NULL) a ON true
      WHERE d.branch_id=$1 AND ($2::integer IS NULL OR d.customer_id=$2)) SELECT * FROM due,totals,cash,unbilled`,
          args
        )
      ).rows[0];
      const isAdmin=['admin','superadmin'].includes(req.user.role);
      const pipeline=isAdmin ? (await client.query(`SELECT
        (SELECT count(*) FROM quote_inquiries i WHERE i.created_at::date BETWEEN $1 AND $2 AND ($3::int IS NULL OR i.customer_id=$3)) AS new_enquiries,
        (SELECT count(*) FROM quote_inquiries i WHERE i.pipeline_stage='Awaiting drawing' AND ($3::int IS NULL OR i.customer_id=$3)) AS awaiting_drawings,
        (SELECT count(*) FROM erp_sample_attempts s WHERE s.status IN ('Pending','Under development','Inspection pending') AND ($3::int IS NULL OR s.customer_id=$3)) AS active_samples,
        (SELECT count(*) FROM erp_sample_attempts s WHERE s.status='Submitted to customer' AND ($3::int IS NULL OR s.customer_id=$3)) AS awaiting_sample_approval`,
        [start,end,customerId])).rows[0] : null;
      const quality=(await client.query(`WITH jobs AS (
        SELECT j.*,w.work_order_id,c.customer_part_number,plan.operations AS plan_operations
        FROM erp_job_cards j JOIN erp_work_order_lines w ON w.id=j.work_order_line_id
        JOIN erp_components c ON c.id=w.component_id JOIN erp_process_plans plan ON plan.id=j.process_plan_id
        JOIN erp_work_orders o ON o.id=w.work_order_id
        WHERE j.branch_id=$1 AND ($2::int IS NULL OR j.customer_id=$2) AND j.planned_start<=$4 AND j.planned_end>=$3
          AND o.status NOT IN ('Closed','Cancelled','Delivered') AND ($5::int IS NULL OR w.component_id=$5)
          AND ($6::int IS NULL OR w.work_order_id=$6) AND ($7::int IS NULL OR (j.machine_id=$7 AND j.website_id=$10))
          AND ($8::int IS NULL OR j.operator_id=$8) AND ($9='' OR lower(j.shift)=lower($9))
          AND j.planned_quantity>(SELECT coalesce(sum(f.accepted_quantity+f.rejected_quantity+f.rework_quantity),0)
            FROM erp_final_inspections f WHERE f.job_id=j.id)
      ), alerts AS (
        SELECT j.id,j.number,j.customer_part_number,plan.operation->>'number' AS operation_code,plan.operation->>'name' AS operation_name,
          s.setting_number,s.next_due_at,
          CASE WHEN s.hold_kind IS NOT NULL THEN 'Quality hold' WHEN s.paused_at IS NOT NULL THEN 'Paused'
            WHEN s.first_passed_at IS NULL THEN 'First setting pending'
            WHEN s.next_due_at<=now() THEN 'Inspection overdue' WHEN s.next_due_at IS NOT NULL THEN 'Inspection scheduled' END AS status
        FROM jobs j CROSS JOIN LATERAL jsonb_array_elements(j.plan_operations) WITH ORDINALITY AS plan(operation,sequence)
        LEFT JOIN LATERAL (SELECT * FROM erp_operation_settings x WHERE x.job_id=j.id AND x.operation_sequence=plan.sequence
          ORDER BY x.setting_number DESC LIMIT 1) s ON true
      ) SELECT * FROM alerts WHERE status IS NOT NULL ORDER BY next_due_at NULLS LAST,id,operation_code LIMIT 100`,
        [...args,componentId,orderId,machineId,operatorId,shift,req.site.websiteId])).rows;
      const calibration=isAdmin ? (await client.query(`SELECT count(*)::int AS due
        FROM erp_instruments i CROSS JOIN (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today) calendar
        LEFT JOIN LATERAL (SELECT c.* FROM erp_calibrations c WHERE c.instrument_id=i.id AND c.calibrated_on<=today ORDER BY c.calibrated_on DESC LIMIT 1) latest ON true
        WHERE i.active AND (latest.id IS NULL OR NOT latest.passed OR latest.due_on<=today+30)`)).rows[0].due : null;
      return { sales, materials, flows, production, finance,pipeline,quality,calibration };
    });
    res.json(data);
  })
);

export default router;
