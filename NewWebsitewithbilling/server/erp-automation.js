import { companyTransaction } from './erp-access.js';

export function createScheduledDrafts(companyId, asOf, branchId = null) {
  return companyTransaction({ companyId }, async (client) => {
    const { rows } = await client.query(
      `WITH boundaries AS (
      SELECT date_trunc('month',$1::date)::date AS month_start,date_trunc('month',$1::date)::date-1 AS last_end,
        (date_trunc('month',$1::date)-interval '1 month')::date AS last_start), periods AS (
      SELECT c.id AS customer_id,p.branch_id,
        CASE WHEN c.billing_frequency='monthly' THEN b.last_start
          WHEN c.billing_frequency='first_half' THEN CASE WHEN $1::date>=b.month_start+15 THEN b.month_start ELSE b.last_start END
          WHEN c.billing_frequency='fortnightly' AND $1::date>=b.month_start+15 THEN b.month_start ELSE b.last_start+15 END AS start_on,
        CASE WHEN c.billing_frequency IN ('first_half','fortnightly') AND $1::date>=b.month_start+15 THEN b.month_start+14
          WHEN c.billing_frequency='first_half' THEN b.last_start+14 ELSE b.last_end END AS end_on
      FROM erp_branch_policies p CROSS JOIN billing_customers c CROSS JOIN boundaries b
      WHERE p.scheduled_drafts AND c.active AND c.billing_frequency IN ('first_half','second_half','fortnightly','monthly')
        AND ($2::integer IS NULL OR p.branch_id=$2)), ready AS (
      SELECT p.branch_id,p.customer_id,p.start_on,p.end_on,array_agg(l.id ORDER BY d.challan_on,l.id) AS line_ids
      FROM periods p JOIN erp_dispatch_challans d ON d.branch_id=p.branch_id AND d.customer_id=p.customer_id
        AND d.challan_on BETWEEN p.start_on AND p.end_on AND d.status IN ('Dispatched','Acknowledged')
      JOIN erp_dispatch_lines l ON l.challan_id=d.id LEFT JOIN LATERAL (
        SELECT sum(a.quantity) AS quantity FROM erp_invoice_challan_allocations a JOIN erp_job_work_invoices e ON e.invoice_id=a.invoice_id
        WHERE a.dispatch_line_id=l.id AND e.cancelled_at IS NULL) a ON true
      WHERE l.quantity>coalesce(a.quantity,0) GROUP BY p.branch_id,p.customer_id,p.start_on,p.end_on)
      INSERT INTO erp_invoice_drafts(branch_id,customer_id,period_start,period_end,line_ids) SELECT * FROM ready
      ON CONFLICT(branch_id,customer_id,period_start,period_end) DO NOTHING RETURNING id,branch_id,customer_id,period_start,period_end`,
      [asOf, branchId]
    );
    return rows;
  });
}
