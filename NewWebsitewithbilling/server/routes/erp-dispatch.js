import express from 'express';
import { authenticateUser } from '../session.js';
import {
  companyTransaction,
  recordErpAudit,
  requireBranchRole
} from '../erp-access.js';
import { date, decimal, id, submissionId, text } from '../erp-input.js';
import { fail, route } from '../platform.js';
import { operationHold } from '../erp-operation-quality.js';

const router = express.Router();
router.use(authenticateUser);
const dispatchRoles = ['dispatch', 'management'];

const lineDetails = `SELECT l.*,j.number AS job_number,o.order_number,o.customer_reference,o.gst_terms,i.challan_number AS inward_challan,
  c.name AS component_name,c.customer_part_number,d.drawing_number,d.revision,w.hsn_sac,w.line_number,b.batch_number,
  (SELECT coalesce(jsonb_agg(jsonb_build_object('inspection_id',a.final_inspection_id,'quantity',a.quantity,'report_id',f.report_id)
      ORDER BY a.final_inspection_id),'[]'::jsonb) FROM erp_dispatch_inspection_allocations a
    JOIN erp_final_inspections f ON f.id=a.final_inspection_id WHERE a.dispatch_line_id=l.id) AS final_inspections
  FROM erp_dispatch_lines l JOIN erp_job_cards j ON j.id=l.job_id JOIN erp_work_order_lines w ON w.id=j.work_order_line_id
  JOIN erp_work_orders o ON o.id=w.work_order_id JOIN erp_components c ON c.id=w.component_id
  JOIN erp_drawing_revisions d ON d.id=w.drawing_id JOIN erp_material_batches b ON b.id=j.material_batch_id
  JOIN erp_material_inwards i ON i.id=b.inward_id WHERE l.challan_id=$1 ORDER BY l.job_id`;

async function allocateFinalInspections(client,line) {
  await client.query(`WITH posted AS (
      SELECT l.id,l.quantity FROM erp_dispatch_lines l JOIN erp_dispatch_challans d ON d.id=l.challan_id
      WHERE l.job_id=$2 AND d.status IN ('Dispatched','Acknowledged')
    ), allocated AS (
      SELECT a.final_inspection_id,sum(a.quantity) AS used FROM erp_dispatch_inspection_allocations a
      JOIN posted p ON p.id=a.dispatch_line_id GROUP BY a.final_inspection_id
    ), legacy AS (
      SELECT greatest(coalesce((SELECT sum(quantity) FROM posted),0)-coalesce((SELECT sum(used) FROM allocated),0),0) AS remaining
    ), lots AS (
      SELECT f.id,greatest(f.accepted_quantity-coalesce(a.used,0),0) AS room
      FROM erp_final_inspections f LEFT JOIN allocated a ON a.final_inspection_id=f.id WHERE f.job_id=$2
    ), after_legacy AS (
      SELECT id,greatest(room-greatest(legacy.remaining-coalesce(sum(room) OVER (ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0),0),0) AS room
      FROM lots CROSS JOIN legacy
    ), to_post AS (
      SELECT id,least(room,greatest($3::numeric-coalesce(sum(room) OVER (ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0),0)) AS quantity
      FROM after_legacy
    ) INSERT INTO erp_dispatch_inspection_allocations(dispatch_line_id,final_inspection_id,quantity)
      SELECT $1,id,quantity FROM to_post WHERE quantity>0`,[line.id,line.job_id,line.quantity]);
  const {fits}=(await client.query(`SELECT coalesce(sum(quantity),0)=$2::numeric AS fits
    FROM erp_dispatch_inspection_allocations WHERE dispatch_line_id=$1`,[line.id,line.quantity])).rows[0];
  if(!fits) throw fail(409,'Dispatch quantity exceeds available final inspection approvals');
}

async function updateOrderDispatch(client, challanId) {
  await client.query(
    `UPDATE erp_work_orders o SET status=CASE
    WHEN NOT EXISTS (SELECT 1 FROM erp_work_order_lines w WHERE w.work_order_id=o.id
      AND w.ordered_quantity>coalesce((SELECT sum(l.quantity_delta) FROM erp_stock_ledger l JOIN erp_job_cards j ON j.id=l.job_id
        WHERE j.work_order_line_id=w.id AND l.account='dispatched'),0)) THEN 'Delivered'
    WHEN (SELECT coalesce(sum(l.quantity_delta),0) FROM erp_stock_ledger l JOIN erp_job_cards j ON j.id=l.job_id
      JOIN erp_work_order_lines w ON w.id=j.work_order_line_id WHERE w.work_order_id=o.id AND l.account='dispatched')>0 THEN 'Partially Delivered'
    ELSE 'Ready for Dispatch' END
    WHERE o.id IN (SELECT w.work_order_id FROM erp_dispatch_lines d JOIN erp_job_cards j ON j.id=d.job_id
      JOIN erp_work_order_lines w ON w.id=j.work_order_line_id WHERE d.challan_id=$1)`,
    [challanId]
  );
}

router.get(
  '/available',
  route(async (req, res) => {
    const branchId = id(req.query.branchId),
      customerId = id(req.query.customerId);
    const rows = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, dispatchRoles);
      return (
        await client.query(
          `SELECT j.id,j.number AS job_number,c.name AS component_name,c.customer_part_number,
      o.customer_reference,l.unit,sum(l.quantity_delta) AS quantity,sum(l.weight_delta) AS weight
      FROM erp_stock_ledger l JOIN erp_job_cards j ON j.id=l.job_id JOIN erp_work_order_lines w ON w.id=j.work_order_line_id
      JOIN erp_components c ON c.id=w.component_id JOIN erp_work_orders o ON o.id=w.work_order_id
      WHERE j.branch_id=$1 AND j.customer_id=$2 AND l.account='finished'
      AND NOT EXISTS(SELECT 1 FROM erp_operation_settings s WHERE s.job_id=j.id AND s.hold_kind IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM erp_operation_settings newer WHERE newer.job_id=s.job_id
          AND newer.operation_sequence=s.operation_sequence AND newer.setting_number>s.setting_number))
      GROUP BY j.id,c.id,o.id,l.unit HAVING sum(l.quantity_delta)>0 ORDER BY j.id`,
          [branchId, customerId]
        )
      ).rows;
    });
    res.json(rows);
  })
);

router.get(
  '/challans',
  route(async (req, res) => {
    const branchId = id(req.query.branchId);
    const rows = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, dispatchRoles);
      return (
        await client.query(
          `SELECT d.*,coalesce(nullif(c.company_name,''),c.customer_name) AS customer_name,
      CASE WHEN d.status NOT IN ('Dispatched','Acknowledged') THEN 'Not Applicable'
        WHEN coalesce(t.billed,0)=0 THEN 'Unbilled' WHEN t.billed<t.quantity THEN 'Partially Billed' ELSE 'Fully Billed' END AS billing_status
      FROM erp_dispatch_challans d JOIN billing_customers c ON c.id=d.customer_id
      LEFT JOIN LATERAL (SELECT sum(l.quantity) AS quantity,sum(a.quantity) AS billed FROM erp_dispatch_lines l
        LEFT JOIN LATERAL (SELECT sum(a.quantity) AS quantity FROM erp_invoice_challan_allocations a JOIN erp_job_work_invoices e ON e.invoice_id=a.invoice_id
          WHERE a.dispatch_line_id=l.id AND e.cancelled_at IS NULL) a ON true
        WHERE l.challan_id=d.id) t ON true WHERE d.branch_id=$1 ORDER BY d.challan_on DESC,d.id DESC`,
          [branchId]
        )
      ).rows;
    });
    res.json(rows);
  })
);

router.get(
  '/challans/:id',
  route(async (req, res) => {
    const challanId = id(req.params.id);
    const record = await companyTransaction(req.site, async (client) => {
      const challan = (
        await client.query('SELECT * FROM erp_dispatch_challans WHERE id=$1', [
          challanId
        ])
      ).rows[0];
      if (!challan) throw fail(404, 'Delivery challan not found');
      await requireBranchRole(
        client,
        req.user,
        challan.branch_id,
        dispatchRoles
      );
      return {
        challan,
        items: (await client.query(lineDetails, [challanId])).rows
      };
    });
    res.json(record);
  })
);

router.post(
  '/challans',
  route(async (req, res) => {
    const body = req.body ?? {};
    const branchId = id(body.branch_id),
      customerId = id(body.customer_id),
      key = submissionId(body.request_id);
    const challanDate = date(body.challan_on, 'delivery challan date');
    const shipping = text(
      body.delivery_address,
      'delivery address',
      false,
      4000
    );
    const info = [
      'vehicle_number',
      'transport_details',
      'eway_reference',
      'packing_details',
      'remarks'
    ].map((field) =>
      text(body[field], field.replaceAll('_', ' '), false, 4000)
    );
    if (
      !Array.isArray(body.items) ||
      !body.items.length ||
      body.items.length > 100 ||
      body.items.some((item) => !item || typeof item !== 'object')
    )
      throw fail(400, 'Add between 1 and 100 delivery lines');
    const items = body.items.map((item) => [
      id(item.job_id),
      decimal(item.quantity, 'delivery quantity', 12, 4, true),
      decimal(item.weight || '0', 'delivery weight', 12, 4)
    ]);
    if (new Set(items.map(([job]) => job)).size !== items.length)
      throw fail(400, 'Enter each job card once per Delivery Challan');
    const challan = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, dispatchRoles);
      await client.query('SELECT pg_advisory_xact_lock(59210309,$1)', [
        req.site.companyId
      ]);
      const replay = (
        await client.query(
          'SELECT * FROM erp_dispatch_challans WHERE request_id=$1',
          [key]
        )
      ).rows[0];
      if (replay) {
        if (replay.branch_id !== branchId || replay.customer_id !== customerId)
          throw fail(409, 'Duplicate delivery submission');
        return replay;
      }
      const customer = (
        await client.query(
          'SELECT billing_address,shipping_address,gstin FROM billing_customers WHERE id=$1 AND active',
          [customerId]
        )
      ).rows[0];
      if (!customer) throw fail(400, 'Choose an active customer');
      const address =
        shipping || customer.shipping_address || customer.billing_address;
      if (!address) throw fail(400, 'Enter a delivery address');
      const { rows } = await client.query(
        `WITH next_challan AS (SELECT nextval(pg_get_serial_sequence('erp_dispatch_challans','id')) AS id)
      INSERT INTO erp_dispatch_challans(id,number,customer_id,branch_id,request_id,challan_on,billing_address,delivery_address,gstin,
        vehicle_number,transport_details,eway_reference,packing_details,remarks,created_by) OVERRIDING SYSTEM VALUE
      SELECT id,'DC-' || lpad(id::text,greatest(3,length(id::text)),'0'),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13 FROM next_challan RETURNING *`,
        [
          customerId,
          branchId,
          key,
          challanDate,
          customer.billing_address || '',
          address,
          customer.gstin || '',
          ...info,
          req.user.id
        ]
      );
      for (const item of items) {
        const inserted = await client.query(
          `INSERT INTO erp_dispatch_lines(challan_id,job_id,quantity,weight,unit)
        SELECT $1,j.id,$2,$3,d.specifications->>'unit' FROM erp_job_cards j JOIN erp_work_order_lines w ON w.id=j.work_order_line_id
        JOIN erp_drawing_revisions d ON d.id=w.drawing_id WHERE j.id=$4 AND j.customer_id=$5 AND j.branch_id=$6`,
          [rows[0].id, item[1], item[2], item[0], customerId, branchId]
        );
        if (!inserted.rowCount)
          throw fail(
            400,
            'Every delivery line must belong to this customer and branch'
          );
      }
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId,
        action: 'create',
        entity: 'dispatch_challan',
        reference: rows[0].id,
        updatedValues: rows[0],
        reason: 'Finished component Delivery Challan drafted'
      });
      return rows[0];
    });
    res.status(201).json(challan);
  })
);

router.post(
  '/challans/:id/cancel',
  route(async (req, res) => {
    const challanId = id(req.params.id),
      reason = text(req.body?.reason, 'cancellation reason', true, 4000);
    const cancelled = await companyTransaction(req.site, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(59210310,$1)', [
        req.site.companyId
      ]);
      const challan = (
        await client.query(
          'SELECT * FROM erp_dispatch_challans WHERE id=$1 FOR UPDATE',
          [challanId]
        )
      ).rows[0];
      if (!challan) throw fail(404, 'Delivery Challan not found');
      await requireBranchRole(client, req.user, challan.branch_id, [
        'management'
      ]);
      if (challan.status === 'Cancelled') return challan;
      if (challan.status === 'Acknowledged')
        throw fail(
          409,
          'An acknowledged delivery requires a separate return transaction'
        );
      if (challan.status === 'Dispatched') {
        if (
          (
            await client.query(
              `SELECT 1 FROM erp_dispatch_lines l JOIN erp_invoice_challan_allocations a ON a.dispatch_line_id=l.id
        JOIN erp_job_work_invoices e ON e.invoice_id=a.invoice_id WHERE l.challan_id=$1 AND e.cancelled_at IS NULL LIMIT 1`,
              [challanId]
            )
          ).rowCount
        ) {
          throw fail(
            409,
            'Cancel dependent invoices before reversing this delivery'
          );
        }
        if (req.body?.stock_return_confirmed !== true)
          throw fail(
            400,
            'Confirm the dispatched goods have been returned to stock'
          );
        await client.query(
          `SELECT j.id FROM erp_job_cards j JOIN erp_dispatch_lines l ON l.job_id=j.id
        WHERE l.challan_id=$1 ORDER BY j.id FOR UPDATE OF j`,
          [challanId]
        );
        await client.query(
          `INSERT INTO erp_stock_ledger(branch_id,customer_id,batch_id,account,event,source_id,quantity_delta,weight_delta,posted_by,job_id,unit,movement_on)
        SELECT x.branch_id,x.customer_id,x.batch_id,x.account,'dispatch_reversal',x.source_id,-x.quantity_delta,-x.weight_delta,$2,x.job_id,x.unit,CURRENT_DATE
        FROM erp_stock_ledger x JOIN erp_dispatch_lines l ON l.id=x.source_id WHERE x.event='dispatch' AND l.challan_id=$1`,
          [challanId, req.user.id]
        );
        await updateOrderDispatch(client, challanId);
      }
      const { rows } = await client.query(
        "UPDATE erp_dispatch_challans SET status='Cancelled' WHERE id=$1 RETURNING *",
        [challanId]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId: challan.branch_id,
        action: 'cancel',
        entity: 'dispatch_challan',
        reference: challanId,
        previousValues: challan,
        updatedValues: rows[0],
        reason
      });
      return rows[0];
    });
    res.json(cancelled);
  })
);

router.post(
  '/challans/:id/:action',
  route(async (req, res) => {
    const challanId = id(req.params.id),
      { action } = req.params;
    const states = {
      confirm: ['Draft', 'Confirmed'],
      dispatch: ['Confirmed', 'Dispatched'],
      acknowledge: ['Dispatched', 'Acknowledged']
    };
    if (!Object.hasOwn(states, action))
      throw fail(404, 'Unknown challan action');
    const [from, to] = states[action];
    const next = await companyTransaction(req.site, async (client) => {
      if (action === 'dispatch')
        await client.query('SELECT pg_advisory_xact_lock(59210310,$1)', [
          req.site.companyId
        ]);
      const challan = (
        await client.query(
          'SELECT *,challan_on::text AS challan_date FROM erp_dispatch_challans WHERE id=$1 FOR UPDATE',
          [challanId]
        )
      ).rows[0];
      if (!challan) throw fail(404, 'Delivery Challan not found');
      await requireBranchRole(
        client,
        req.user,
        challan.branch_id,
        dispatchRoles
      );
      if (
        challan.status === to ||
        (action !== 'acknowledge' && challan.status === 'Acknowledged')
      )
        return challan;
      if (challan.status !== from)
        throw fail(409, 'Complete the preceding Delivery Challan step first');
      let documentId = challan.business_document_id;
      const acknowledgment =
        action === 'acknowledge'
          ? text(
              req.body?.acknowledgment,
              'receiver acknowledgment',
              true,
              4000
            )
          : null;
      if (action === 'dispatch') {
        const lines = (await client.query(lineDetails, [challanId])).rows;
        await client.query(
          'SELECT id FROM erp_job_cards WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE',
          [lines.map((line) => line.job_id)]
        );
        for (const line of lines) {
          if ((await operationHold(client,line.job_id)).rowCount)
            throw fail(409,'Release the job quality hold before dispatch');
          const { fits } = (
            await client.query(
              `SELECT coalesce(sum(quantity_delta),0)>=$2::numeric AND coalesce(sum(weight_delta),0)>=$3::numeric
          AND (coalesce(sum(quantity_delta),0)>$2::numeric OR coalesce(sum(weight_delta),0)=$3::numeric) AS fits
          FROM erp_stock_ledger WHERE job_id=$1 AND account='finished'`,
              [line.job_id, line.quantity, line.weight]
            )
          ).rows[0];
          if (!fits)
            throw fail(
              409,
              'Delivery exceeds quality-approved stock or does not account for its remaining weight'
            );
          await allocateFinalInspections(client,line);
          await client.query(
            `INSERT INTO erp_stock_ledger(branch_id,customer_id,batch_id,account,event,source_id,quantity_delta,weight_delta,posted_by,job_id,unit,movement_on)
          SELECT j.branch_id,j.customer_id,j.material_batch_id,v.account,'dispatch',$2,v.quantity,v.weight,$5,j.id,$6,$7
          FROM erp_job_cards j CROSS JOIN LATERAL (VALUES ('finished',-($3::numeric),-($4::numeric)),('dispatched',$3,$4)) v(account,quantity,weight)
          WHERE j.id=$1`,
            [
              line.job_id,
              line.id,
              line.quantity,
              line.weight,
              req.user.id,
              line.unit,
              challan.challan_date
            ]
          );
        }
        const customer = (
          await client.query(
            "SELECT coalesce(nullif(company_name,''),customer_name) AS name FROM billing_customers WHERE id=$1",
            [challan.customer_id]
          )
        ).rows[0];
        const approvedLines=(await client.query(lineDetails,[challanId])).rows;
        const documentBody = [
          `Delivery date ${challan.challan_date}`,
          `GSTIN ${challan.gstin || '—'}`,
          `Billing address ${challan.billing_address}`,
          `Delivery address ${challan.delivery_address}`,
          ...approvedLines.map(
            (line) =>
              `${line.component_name} · ${line.customer_part_number} · ${line.drawing_number} rev ${line.revision} · ${line.quantity} ${line.unit} · ${line.weight} kg · ${line.order_number} · PO ${line.customer_reference} · Line ${line.line_number ?? '—'} · Batch ${line.batch_number || '—'} · inward ${line.inward_challan} · ${line.job_number} · HSN/SAC ${line.hsn_sac} · ${line.final_inspections.map((row)=>`FINAL-QC-${row.inspection_id} (${row.quantity})`).join(', ')}`
          ),
          `Vehicle ${challan.vehicle_number || '—'}`,
          `Transport ${challan.transport_details || '—'}`,
          challan.packing_details && `Packing ${challan.packing_details}`,
          `E-way bill ${challan.eway_reference || '—'}`,
          challan.remarks,
          'Receiver signature __________________',
          'Authorized signature __________________'
        ]
          .filter(Boolean)
          .join('\n\n');
        documentId = (
          await client.query(
            `INSERT INTO business_documents(kind,title,recipient,body,branch_id)
        VALUES('Delivery challan',$1,$2,$3,$4) RETURNING id`,
            [challan.number, customer.name, documentBody, challan.branch_id]
          )
        ).rows[0].id;
        await updateOrderDispatch(client, challanId);
      }
      const { rows } = await client.query(
        `UPDATE erp_dispatch_challans SET status=$2,business_document_id=$3,acknowledgment=coalesce($4,acknowledgment),
      dispatched_by=CASE WHEN $2='Dispatched' THEN $5 ELSE dispatched_by END,
      dispatched_at=CASE WHEN $2='Dispatched' THEN now() ELSE dispatched_at END,
      acknowledged_at=CASE WHEN $2='Acknowledged' THEN now() ELSE acknowledged_at END WHERE id=$1 RETURNING *`,
        [challanId, to, documentId, acknowledgment, req.user.id]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId: challan.branch_id,
        action,
        entity: 'dispatch_challan',
        reference: challanId,
        previousValues: challan,
        updatedValues: rows[0],
        reason: `Delivery Challan ${to.toLowerCase()}`
      });
      return rows[0];
    });
    res.json(next);
  })
);

export default router;
