import express from 'express';
import { authenticateAdmin } from '../middleware/auth.js';
import { companyTransaction } from '../erp-access.js';
import { id, text } from '../erp-input.js';
import { route } from '../platform.js';

const router = express.Router();
router.use(authenticateAdmin);

router.get(
  '/',
  route(async (req, res) => {
    const query = text(
      req.query.search,
      'part number, PO, job or batch',
      true,
      160
    ).toLowerCase();
    const branch = req.query.branchId ? id(req.query.branchId) : null;
    const customer = req.query.customerId ? id(req.query.customerId) : null;
    const data = await companyTransaction(req.site, async (client) => {
      const { rows: lines } = await client.query(
        `SELECT l.id,l.line_number,l.ordered_quantity,l.delivery_on::text AS delivery_date,
      o.id AS order_id,o.order_number,o.customer_reference,o.status AS order_status,o.branch_id,o.quotation_id,o.agreement_id,o.gst_terms,
      coalesce(nullif(b.company_name,''),b.customer_name) AS customer_name,c.id AS component_id,c.name,c.customer_part_number,
      c.internal_part_number,d.drawing_number,d.revision,q.revision AS quotation_revision,q.business_document_id AS quotation_document,
      q.sample_id,q.rfq_id,i.rfq_number,i.pipeline_stage,a.agreement_number
      FROM erp_work_order_lines l JOIN erp_work_orders o ON o.id=l.work_order_id JOIN billing_customers b ON b.id=l.customer_id
      JOIN erp_components c ON c.id=l.component_id JOIN erp_drawing_revisions d ON d.id=l.drawing_id
      LEFT JOIN erp_rfq_quotations q ON q.id=o.quotation_id LEFT JOIN quote_inquiries i ON i.id=q.rfq_id
      LEFT JOIN erp_customer_agreements a ON a.id=o.agreement_id
      WHERE ($2::int IS NULL OR o.branch_id=$2) AND ($3::int IS NULL OR o.customer_id=$3)
        AND (strpos(lower(concat_ws(' ',o.customer_reference,o.order_number,c.customer_part_number,c.internal_part_number,d.drawing_number)), $1)>0
          OR EXISTS(SELECT 1 FROM erp_job_cards j JOIN erp_material_batches mb ON mb.id=j.material_batch_id
            WHERE j.work_order_line_id=l.id AND strpos(lower(concat_ws(' ',j.number,mb.batch_number,mb.heat_number)),$1)>0))
      ORDER BY o.id DESC,l.id LIMIT 51`,
        [query, branch, customer]
      );
      const truncated = lines.length > 50;
      const records = lines.slice(0, 50);
      const lineIds = records.map((row) => row.id);
      const { rows: jobs } = await client.query(
        `SELECT j.id,j.work_order_line_id,j.number,j.shift,j.operations,j.planned_quantity,j.planned_start::text,
      j.planned_end::text,p.revision AS process_plan_revision,b.batch_number,b.heat_number,i.inward_number,i.ownership
      FROM erp_job_cards j JOIN erp_material_batches b ON b.id=j.material_batch_id JOIN erp_material_inwards i ON i.id=b.inward_id
      LEFT JOIN erp_process_plans p ON p.id=j.process_plan_id WHERE j.work_order_line_id=ANY($1::int[]) ORDER BY j.id`,
        [lineIds]
      );
      const jobIds = jobs.map((job) => job.id);
      const { rows: entries } = await client.query(
        `SELECT job_id,operation_number,sum(input_quantity) AS input,sum(produced_quantity) AS produced
      FROM erp_production_entries WHERE job_id=ANY($1::int[]) GROUP BY job_id,operation_number ORDER BY operation_number`,
        [jobIds]
      );
      const { rows: checks } = await client.query(
        `SELECT s.job_id,s.operation_sequence,s.setting_number,i.id,i.kind,i.passed,i.inspected_at,i.report_id
      FROM erp_operation_inspections i JOIN erp_operation_settings s ON s.id=i.setting_id
      WHERE s.job_id=ANY($1::int[]) ORDER BY i.id`,
        [jobIds]
      );
      const { rows: finals } = await client.query(
        `SELECT job_id,id,inspected_on::text,inspection_method,accepted_quantity,rejected_quantity,rework_quantity,report_id
      FROM erp_final_inspections WHERE job_id=ANY($1::int[]) ORDER BY id`,
        [jobIds]
      );
      const { rows: cases } = await client.query(
        `SELECT job_id,id,origin,status,defect FROM erp_nonconformances
      WHERE job_id=ANY($1::int[]) ORDER BY id`,
        [jobIds]
      );
      const { rows: shipments } = await client.query(
        `SELECT l.job_id,l.id,l.quantity,l.unit,d.id AS challan_id,d.number,d.status,d.challan_on::text,
      d.business_document_id,a.invoice_id,h.invoice_number,a.quantity AS billed_quantity,inv.cancelled_at,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('inspection_id',approved.final_inspection_id,'quantity',approved.quantity)
        ORDER BY approved.final_inspection_id),'[]'::jsonb) FROM erp_dispatch_inspection_allocations approved WHERE approved.dispatch_line_id=l.id) AS approvals,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('number',r.receipt_number,'amount',p.amount,'tds',p.tds,
          'date',r.payment_on::text,'reversed_at',r.reversed_at) ORDER BY r.id),'[]'::jsonb)
        FROM erp_payment_allocations p JOIN erp_payment_receipts r ON r.id=p.receipt_id WHERE p.invoice_id=a.invoice_id) AS payments
      FROM erp_dispatch_lines l JOIN erp_dispatch_challans d ON d.id=l.challan_id
      LEFT JOIN erp_invoice_challan_allocations a ON a.dispatch_line_id=l.id LEFT JOIN erp_job_work_invoices inv ON inv.invoice_id=a.invoice_id
      LEFT JOIN billing_invoices h ON h.id=a.invoice_id WHERE l.job_id=ANY($1::int[]) ORDER BY d.id,a.invoice_id`,
        [jobIds]
      );
      const { rows: samples } = await client.query(
        `SELECT id,inquiry_id,component_id,drawing_id,attempt_number,status
      FROM erp_sample_attempts WHERE inquiry_id=ANY($1::int[]) ORDER BY id`,
        [records.map((row) => row.rfq_id).filter(Boolean)]
      );
      function group(rows, key) {
        const result = new Map();
        for (const row of rows) {
          if (!result.has(row[key])) result.set(row[key], []);
          result.get(row[key]).push(row);
        }
        return result;
      }
      const byJob = [entries, checks, finals, cases, shipments].map((rows) =>
        group(rows, 'job_id')
      );
      const byLine = group(jobs, 'work_order_line_id');
      const byInquiry = group(samples, 'inquiry_id');
      return {
        truncated,
        records: records.map((line) => ({
          ...line,
          samples: (byInquiry.get(line.rfq_id) || []).filter(
            (sample) => sample.component_id === line.component_id
          ),
          jobs: (byLine.get(line.id) || []).map((job) => ({
            ...job,
            entries: byJob[0].get(job.id) || [],
            checks: byJob[1].get(job.id) || [],
            finals: byJob[2].get(job.id) || [],
            cases: byJob[3].get(job.id) || [],
            shipments: byJob[4].get(job.id) || []
          }))
        }))
      };
    });
    res.json(data);
  })
);

export default router;
