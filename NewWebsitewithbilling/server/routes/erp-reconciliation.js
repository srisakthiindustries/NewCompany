import express from 'express';
import { authenticateUser } from '../session.js';
import { companyTransaction, requireBranchRole } from '../erp-access.js';
import { date, id, text } from '../erp-input.js';
import { fail, route } from '../platform.js';

const router = express.Router();
router.use(authenticateUser);
const roles = ['stores', 'management', 'accounts'];
const physical =
  "('raw','incoming_rejected','wip','finished','rejected','rework','scrap')";

async function report(client, user, filters) {
  const branchId = id(filters.branchId),
    customerId = id(filters.customerId);
  const start = date(filters.start, 'start date'),
    end = date(filters.end, 'end date');
  const grade = text(filters.grade, 'material grade', false),
    heat = text(filters.heat, 'heat number', false);
  const batch = text(filters.batch, 'batch number', false),
    challan = text(filters.challan, 'inward challan number', false);
  const orderId = filters.workOrderId ? id(filters.workOrderId) : null;
  if (end < start)
    throw fail(400, 'End date must be on or after the start date');
  await requireBranchRole(client, user, branchId, roles);
  const customer = (
    await client.query(
      "SELECT coalesce(nullif(company_name,''),customer_name) AS name FROM billing_customers WHERE id=$1",
      [customerId]
    )
  ).rows[0];
  if (!customer) throw fail(404, 'Customer not found');
  const args = [
    branchId,
    customerId,
    start,
    end,
    grade,
    heat,
    batch,
    challan,
    orderId
  ];
  const source = `WITH movements AS (
    SELECT l.*,coalesce(l.movement_on,l.posted_at::date) AS day,coalesce(l.unit,b.unit) AS measure,b.description,b.grade,b.heat_number,
      b.batch_number,i.challan_number,i.inward_number,i.inward_on
    FROM erp_stock_ledger l JOIN erp_material_batches b ON b.id=l.batch_id JOIN erp_material_inwards i ON i.id=b.inward_id
    WHERE l.branch_id=$1 AND l.customer_id=$2 AND i.ownership='customer' AND coalesce(l.movement_on,l.posted_at::date)<=$4 AND ($5='' OR lower(b.grade)=lower($5))
      AND ($6='' OR lower(b.heat_number)=lower($6)) AND ($7='' OR lower(b.batch_number)=lower($7)) AND ($8='' OR lower(i.challan_number)=lower($8))
      AND ($9::integer IS NULL OR i.work_order_id=$9))`;
  const quantities = (
    await client.query(
      source +
        `SELECT batch_id,description,grade,heat_number,batch_number,challan_number,inward_number,
    account,measure,current_date-inward_on AS age_days,coalesce(sum(quantity_delta) FILTER (WHERE day<$3),0) AS opening_quantity,
    coalesce(sum(quantity_delta) FILTER (WHERE day>=$3),0) AS period_quantity,sum(quantity_delta) AS closing_quantity,
    coalesce(sum(weight_delta) FILTER (WHERE day<$3),0) AS opening_weight,coalesce(sum(weight_delta) FILTER (WHERE day>=$3),0) AS period_weight,
    sum(weight_delta) AS closing_weight FROM movements GROUP BY batch_id,description,grade,heat_number,batch_number,challan_number,
    inward_number,inward_on,account,measure ORDER BY batch_id,account,measure`,
      args
    )
  ).rows;
  const weights = (
    await client.query(
      source +
        `, totals AS (
    SELECT coalesce(sum(weight_delta) FILTER(WHERE day<$3 AND account IN ${physical}),0) AS opening,
      coalesce(sum(weight_delta) FILTER(WHERE day>=$3 AND event='inward'),0) AS received,
      coalesce(sum(weight_delta) FILTER(WHERE day>=$3 AND event='job_issue' AND account='wip'),0) AS issued,
      coalesce(sum(weight_delta) FILTER(WHERE day>=$3 AND account='dispatched'),0) AS dispatched,
      coalesce(sum(weight_delta) FILTER(WHERE day>=$3 AND account='returned'),0) AS returned,
      coalesce(sum(weight_delta) FILTER(WHERE day>=$3 AND account='process_loss'),0) AS process_loss,
      coalesce(sum(weight_delta) FILTER(WHERE account IN ${physical}),0) AS closing FROM movements)
    SELECT *,opening+received-dispatched-returned-process_loss-closing AS unexplained_variance FROM totals`,
      args
    )
  ).rows[0];
  return { branchId, customer: customer.name, start, end, quantities, weights };
}

router.get(
  '/',
  route(async (req, res) => {
    res.json(
      await companyTransaction(req.site, (client) =>
        report(client, req.user, req.query)
      )
    );
  })
);

router.post(
  '/statement',
  route(async (req, res) => {
    const result = await companyTransaction(req.site, async (client) => {
      const data = await report(client, req.user, req.body ?? {});
      const { customer, start, end, weights, quantities, branchId } = data;
      const summary = [
        `Period ${start} to ${end}`,
        ...Object.entries(weights).map(
          ([key, value]) => `${key.replaceAll('_', ' ')} ${value} kg`
        ),
        ...quantities.map(
          (row) =>
            `${row.inward_number} · ${row.challan_number} · ${row.description} · ${row.batch_number || '—'} · ${row.account.replaceAll('_', ' ')} · ${row.opening_quantity} opening · ${row.period_quantity} movement · ${row.closing_quantity} closing ${row.measure} · ${row.closing_weight} kg`
        )
      ];
      return (
        await client.query(
          `INSERT INTO business_documents(kind,title,recipient,body,branch_id)
      VALUES('Customer material reconciliation',$1,$2,$3,$4) RETURNING id`,
          [
            'Customer material reconciliation',
            customer,
            summary.join('\n\n'),
            branchId
          ]
        )
      ).rows[0];
    });
    res.status(201).json(result);
  })
);

export default router;
