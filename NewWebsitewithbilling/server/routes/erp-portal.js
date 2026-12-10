import express from 'express';
import { authenticateUser } from '../session.js';
import { companyTransaction } from '../erp-access.js';
import { id } from '../erp-input.js';
import { fail, route } from '../platform.js';
import { renderBusinessDocument } from './documents.js';

const router = express.Router();
router.use(authenticateUser);
const customerQueries = {
  quotations: `SELECT q.business_document_id AS document_id,r.rfq_number,q.revision,q.valid_until::text FROM erp_rfq_quotations q
    JOIN quote_inquiries r ON r.id=q.rfq_id WHERE q.customer_id=$1 AND q.quote_status IS DISTINCT FROM 'Draft' ORDER BY q.id DESC`,
  work_orders: `SELECT order_number,customer_reference,reference_date::text,status FROM erp_work_orders
    WHERE customer_id=$1 AND status NOT IN ('Draft','Cancelled') ORDER BY id DESC`,
  inwards: `SELECT i.inward_number,i.challan_number,i.inward_on::text,b.description,b.unit,b.received_quantity,b.accepted_quantity,b.accepted_weight
    FROM erp_material_inwards i JOIN erp_material_batches b ON b.inward_id=i.id WHERE i.customer_id=$1 AND i.ownership='customer' AND i.confirmed_at IS NOT NULL ORDER BY i.id DESC,b.id`,
  stock: `SELECT b.description,b.batch_number,l.account,coalesce(l.unit,b.unit) AS unit,sum(l.quantity_delta) AS quantity,sum(l.weight_delta) AS weight
    FROM erp_stock_ledger l JOIN erp_material_batches b ON b.id=l.batch_id JOIN erp_material_inwards i ON i.id=b.inward_id
    WHERE l.customer_id=$1 AND i.ownership='customer' AND l.account IN ('raw','incoming_rejected','finished','rejected','scrap')
    GROUP BY b.id,l.account,l.unit HAVING sum(l.quantity_delta)<>0 OR sum(l.weight_delta)<>0 ORDER BY b.id,l.account`,
  production: `SELECT o.order_number,c.customer_part_number,c.name,l.ordered_quantity,
    coalesce((SELECT sum(p.produced_quantity) FROM erp_job_cards j JOIN erp_production_entries p ON p.job_id=j.id
      AND p.operation_number=cardinality(j.operations) WHERE j.work_order_line_id=l.id),0) AS produced_quantity,
    coalesce((SELECT sum(i.accepted_quantity) FROM erp_job_cards j JOIN erp_final_inspections i ON i.job_id=j.id WHERE j.work_order_line_id=l.id),0) AS accepted_quantity
    FROM erp_work_order_lines l JOIN erp_work_orders o ON o.id=l.work_order_id JOIN erp_components c ON c.id=l.component_id
    WHERE o.customer_id=$1 AND o.status NOT IN ('Draft','Cancelled') ORDER BY o.id DESC,l.id`,
  dispatch: `SELECT number,challan_on::text,delivery_address,status,business_document_id AS document_id FROM erp_dispatch_challans
    WHERE customer_id=$1 AND status IN ('Dispatched','Acknowledged') ORDER BY id DESC`,
  invoices: `SELECT i.invoice_number,i.invoice_date::text,i.due_date::text,i.subtotal,i.total_cgst,i.total_sgst,i.total_igst,i.grand_total,
    e.annexure_id AS document_id FROM erp_job_work_invoices e JOIN billing_invoices i ON i.id=e.invoice_id WHERE e.customer_id=$1 AND e.cancelled_at IS NULL ORDER BY i.id DESC`,
  payments: `SELECT i.invoice_number,i.payment_status,i.grand_total,coalesce(a.paid,0) AS settled,
    i.grand_total-coalesce(a.paid,0) AS outstanding FROM erp_job_work_invoices e JOIN billing_invoices i ON i.id=e.invoice_id
    LEFT JOIN LATERAL (SELECT sum(a.amount+a.tds) AS paid FROM erp_payment_allocations a JOIN erp_payment_receipts r ON r.id=a.receipt_id
      WHERE a.invoice_id=i.id AND r.reversed_at IS NULL) a ON true
    WHERE e.customer_id=$1 AND e.cancelled_at IS NULL ORDER BY i.id DESC`,
  receipts: `SELECT receipt_number,payment_on::text,amount,CASE WHEN reversed_at IS NULL THEN 'Posted' ELSE 'Reversed' END AS status,receipt_document_id AS document_id FROM erp_payment_receipts
    WHERE customer_id=$1 ORDER BY id DESC`
};

async function linkedCustomer(client, user) {
  return (
    await client.query(
      'SELECT id,erp_portal_visibility AS visibility FROM billing_customers WHERE portal_user_id=$1 AND active',
      [user.id]
    )
  ).rows[0];
}

router.get(
  '/customer',
  route(async (req, res) => {
    if (req.user.role !== 'customer')
      throw fail(403, 'Customer access is required');
    const result = await companyTransaction(req.site, async (client) => {
      const customer = await linkedCustomer(client, req.user);
      const sections = {};
      if (!customer) return sections;
      for (const [key, sql] of Object.entries(customerQueries)) {
        const visibility = ['inwards', 'stock'].includes(key)
          ? 'materials'
          : key === 'receipts'
            ? 'payments'
            : key;
        if (customer.visibility[visibility] === true)
          sections[key] = (await client.query(sql, [customer.id])).rows;
      }
      return sections;
    });
    res.json(result);
  })
);

router.get(
  '/customer/documents/:id',
  route(async (req, res) => {
    if (req.user.role !== 'customer')
      throw fail(403, 'Customer access is required');
    const documentId = id(req.params.id);
    const allowed = await companyTransaction(req.site, async (client) => {
      const customer = await linkedCustomer(client, req.user);
      if (!customer) return false;
      const { quotations, dispatch, invoices, payments } = customer.visibility;
      const { access } = (
        await client.query(
          `SELECT ($3::boolean AND EXISTS (SELECT 1 FROM erp_rfq_quotations WHERE customer_id=$1 AND business_document_id=$2
          AND quote_status IS DISTINCT FROM 'Draft')) OR
      ($4::boolean AND EXISTS (SELECT 1 FROM erp_dispatch_challans WHERE customer_id=$1 AND business_document_id=$2 AND status IN ('Dispatched','Acknowledged'))) OR
      ($5::boolean AND EXISTS (SELECT 1 FROM erp_job_work_invoices WHERE customer_id=$1 AND annexure_id=$2 AND cancelled_at IS NULL)) OR
      ($6::boolean AND EXISTS (SELECT 1 FROM erp_payment_receipts WHERE customer_id=$1 AND receipt_document_id=$2)) AS access`,
          [
            customer.id,
            documentId,
            quotations === true,
            dispatch === true,
            invoices === true,
            payments === true
          ]
        )
      ).rows[0];
      return access;
    });
    if (!allowed) throw fail(404, 'Document not available');
    res.json({ html: await renderBusinessDocument(req.site, documentId) });
  })
);

router.get(
  '/employee',
  route(async (req, res) => {
    if (req.user.role !== 'employee')
      throw fail(403, 'Employee access is required');
    const result = await companyTransaction(req.site, async (client) => {
      const userId = req.user.id;
      const { rows } = await client.query(
        `SELECT j.id,j.number,j.shift,j.operations,j.planned_start::text,j.planned_end::text,j.process_plan_id,
      j.planned_quantity,c.name AS component_name,d.drawing_number,d.revision,d.specifications,
      EXISTS (SELECT 1 FROM erp_branch_roles r WHERE r.branch_id=j.branch_id AND r.user_id=$1 AND r.role IN ('quality_inspector','quality_manager')) AS may_inspect,
      EXISTS (SELECT 1 FROM erp_branch_roles r WHERE r.branch_id=j.branch_id AND r.user_id=$1 AND r.role='quality_manager') AS may_approve_exception,
      j.operator_id=$1 AS assigned_operator,
      EXISTS (SELECT 1 FROM erp_branch_roles r WHERE r.branch_id=j.branch_id AND r.user_id=$1 AND
        (r.role='production_supervisor' OR (r.role='machine_operator' AND j.operator_id=$1))) AS may_produce,
      (SELECT s.hold_kind IS NOT NULL OR (s.paused_at IS NULL AND s.next_due_at<=now()) FROM erp_operation_settings s
        WHERE s.job_id=j.id AND NOT EXISTS(SELECT 1 FROM erp_operation_settings newer WHERE newer.job_id=s.job_id
          AND newer.operation_sequence=s.operation_sequence AND newer.setting_number>s.setting_number)
          AND (s.hold_kind IS NOT NULL OR (s.paused_at IS NULL AND s.next_due_at<=now())) LIMIT 1) AS quality_alert
      FROM erp_job_cards j JOIN erp_work_order_lines l ON l.id=j.work_order_line_id JOIN erp_components c ON c.id=l.component_id
      JOIN erp_drawing_revisions d ON d.id=l.drawing_id WHERE j.website_id=$2 AND EXISTS (
        SELECT 1 FROM erp_branch_roles r WHERE r.branch_id=j.branch_id AND r.user_id=$1
        AND (r.role IN ('quality_inspector','quality_manager','production_supervisor','production_planner') OR (r.role='machine_operator' AND j.operator_id=$1))) ORDER BY j.id DESC`,
        [userId, req.site.websiteId]
      );
      return rows;
    });
    res.json(result);
  })
);

export default router;
