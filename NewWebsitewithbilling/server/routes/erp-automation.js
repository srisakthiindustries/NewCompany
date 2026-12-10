import express from 'express';
import { authenticateAdmin } from '../middleware/auth.js';
import {
  companyTransaction,
  recordErpAudit,
  requireBranchRole
} from '../erp-access.js';
import { date, id } from '../erp-input.js';
import { createScheduledDrafts } from '../erp-automation.js';
import { fail, route } from '../platform.js';

const router = express.Router();
router.use(authenticateAdmin);

router.get(
  '/',
  route(async (req, res) => {
    const branchId = id(req.query.branchId);
    const result = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, ['management']);
      const policy =
        (
          await client.query(
            'SELECT * FROM erp_branch_policies WHERE branch_id=$1',
            [branchId]
          )
        ).rows[0] || {};
      const drafts = (
        await client.query(
          `SELECT d.id,d.customer_id,c.customer_name,d.period_start::text,d.period_end::text,
      cardinality(d.line_ids) AS challan_lines FROM erp_invoice_drafts d JOIN billing_customers c ON c.id=d.customer_id
      WHERE d.branch_id=$1 AND EXISTS (SELECT 1 FROM erp_dispatch_lines l JOIN erp_dispatch_challans h ON h.id=l.challan_id
        WHERE l.id=ANY(d.line_ids) AND h.status IN ('Dispatched','Acknowledged') AND l.quantity>coalesce((SELECT sum(a.quantity)
        FROM erp_invoice_challan_allocations a JOIN erp_job_work_invoices e ON e.invoice_id=a.invoice_id WHERE a.dispatch_line_id=l.id AND e.cancelled_at IS NULL),0))
      ORDER BY d.period_end DESC,d.id DESC`,
          [branchId]
        )
      ).rows;
      const alerts = (
        await client.query(
          `WITH alerts(kind,reference,detail) AS (
      SELECT 'material_received',i.inward_number,c.customer_name FROM erp_material_inwards i JOIN billing_customers c ON c.id=i.customer_id
        WHERE i.branch_id=$1 AND i.inward_on=CURRENT_DATE AND i.confirmed_at IS NOT NULL
      UNION ALL SELECT 'awaiting_material',o.order_number,c.customer_name FROM erp_work_orders o JOIN billing_customers c ON c.id=o.customer_id
        WHERE o.branch_id=$1 AND o.status IN ('Confirmed','Awaiting Material') AND NOT EXISTS (SELECT 1 FROM erp_material_inwards i WHERE i.work_order_id=o.id AND i.confirmed_at IS NOT NULL)
      UNION ALL SELECT 'production_delayed',j.number,j.planned_end::text FROM erp_job_cards j WHERE j.branch_id=$1 AND j.planned_end<CURRENT_DATE
        AND j.planned_quantity>coalesce((SELECT sum(accepted_quantity+rejected_quantity+rework_quantity) FROM erp_final_inspections WHERE job_id=j.id),0)
      UNION ALL SELECT 'quality_pending',j.number,j.planned_end::text FROM erp_job_cards j WHERE j.branch_id=$1 AND
        coalesce((SELECT sum(produced_quantity) FROM erp_production_entries WHERE job_id=j.id AND operation_number=cardinality(j.operations)),0)>
        coalesce((SELECT sum(accepted_quantity+rejected_quantity+rework_quantity) FROM erp_final_inspections WHERE job_id=j.id),0)
      UNION ALL SELECT 'dispatch_ready',j.number,'Approved stock' FROM erp_job_cards j WHERE j.branch_id=$1 AND
        coalesce((SELECT sum(quantity_delta) FROM erp_stock_ledger WHERE job_id=j.id AND account='finished'),0)>0
      UNION ALL SELECT 'invoice_overdue',i.invoice_number,i.due_date::text FROM erp_job_work_invoices e JOIN billing_invoices i ON i.id=e.invoice_id
        WHERE e.branch_id=$1 AND e.cancelled_at IS NULL AND i.due_date<CURRENT_DATE AND i.payment_status<>'Paid'
      UNION ALL SELECT 'unbilled_challan',d.number,d.challan_on::text FROM erp_dispatch_challans d WHERE d.branch_id=$1 AND d.status IN ('Dispatched','Acknowledged')
        AND ($2::integer IS NULL OR d.challan_on<=CURRENT_DATE-$2) AND EXISTS (SELECT 1 FROM erp_dispatch_lines l WHERE l.challan_id=d.id
          AND l.quantity>coalesce((SELECT sum(a.quantity) FROM erp_invoice_challan_allocations a JOIN erp_job_work_invoices e ON e.invoice_id=a.invoice_id
            WHERE a.dispatch_line_id=l.id AND e.cancelled_at IS NULL),0))
      UNION ALL SELECT 'material_age',i.inward_number,i.inward_on::text FROM erp_material_inwards i WHERE i.branch_id=$1 AND i.ownership='customer' AND $3::integer IS NOT NULL
        AND i.inward_on<=CURRENT_DATE-$3 AND EXISTS (SELECT 1 FROM erp_stock_ledger l JOIN erp_material_batches b ON b.id=l.batch_id
          WHERE b.inward_id=i.id AND l.account IN ('raw','wip','finished','incoming_rejected','rejected','rework','scrap')
          GROUP BY l.batch_id,l.account HAVING sum(quantity_delta)>0 OR sum(weight_delta)>0)
    ) SELECT * FROM alerts ORDER BY kind,reference LIMIT 250`,
          [
            branchId,
            policy.billing_age_days ?? null,
            policy.material_age_days ?? null
          ]
        )
      ).rows;
      return { policy, drafts, alerts };
    });
    res.json(result);
  })
);

router.put(
  '/',
  route(async (req, res) => {
    const body = req.body ?? {},
      branchId = id(body.branch_id);
    function days(value) {
      if (value == null || value === '') return null;
      const count = id(value);
      if (count > 3650) throw fail(400, 'Enter a threshold of 1 to 3650 days');
      return count;
    }
    const billing = days(body.billing_age_days),
      material = days(body.material_age_days);
    if (typeof body.scheduled_drafts !== 'boolean')
      throw fail(400, 'Choose whether to enable scheduled drafts');
    const policy = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, ['management']);
      const previous = (
        await client.query(
          'SELECT * FROM erp_branch_policies WHERE branch_id=$1 FOR UPDATE',
          [branchId]
        )
      ).rows[0];
      const { rows } = await client.query(
        `INSERT INTO erp_branch_policies(branch_id,material_age_days,billing_age_days,scheduled_drafts)
      VALUES($1,$2,$3,$4) ON CONFLICT(branch_id) DO UPDATE SET material_age_days=excluded.material_age_days,billing_age_days=excluded.billing_age_days,
      scheduled_drafts=excluded.scheduled_drafts RETURNING *`,
        [branchId, material, billing, body.scheduled_drafts]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId,
        action: 'configure',
        entity: 'erp_automation',
        reference: branchId,
        previousValues: previous,
        updatedValues: rows[0],
        reason: 'Branch billing and material alert settings updated'
      });
      return rows[0];
    });
    res.json(policy);
  })
);

router.post(
  '/drafts',
  route(async (req, res) => {
    const branchId = id(req.body?.branch_id),
      asOf = date(req.body?.as_of, 'billing run date');
    await companyTransaction(req.site, (client) =>
      requireBranchRole(client, req.user, branchId, ['management'])
    );
    const drafts = await createScheduledDrafts(
      req.site.companyId,
      asOf,
      branchId
    );
    res.status(201).json(drafts);
  })
);

export default router;
