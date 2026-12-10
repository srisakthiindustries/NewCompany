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
const materialRoles = ['stores', 'management'];
const moves = {
  raw_return: ['raw', 'returned', 'Unused raw material return'],
  scrap_return: ['scrap', 'returned', 'Scrap return'],
  rejected_return: ['rejected', 'returned', 'Rejected component return'],
  incoming_rejected_return: [
    'incoming_rejected',
    'returned',
    'Rejected incoming material return'
  ],
  scrap_disposal: ['scrap', 'process_loss', 'Customer-approved scrap disposal'],
  process_loss: ['wip', 'process_loss', 'Approved process loss'],
  unused_to_stores: ['wip', 'raw', 'Unused material returned to stores']
};

router.get(
  '/inwards',
  route(async (req, res) => {
    const branchId = id(req.query.branchId);
    const receipts = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, materialRoles);
      return (
        await client.query(
          `SELECT i.*, coalesce(nullif(c.company_name,''),c.customer_name) AS customer_name
      FROM erp_material_inwards i JOIN billing_customers c ON c.id=i.customer_id
      WHERE i.branch_id=$1 ORDER BY i.inward_on DESC,i.id DESC`,
          [branchId]
        )
      ).rows;
    });
    res.json(receipts);
  })
);

router.get(
  '/inwards/:id',
  route(async (req, res) => {
    const inwardId = id(req.params.id);
    const data = await companyTransaction(req.site, async (client) => {
      const receipt = (
        await client.query('SELECT * FROM erp_material_inwards WHERE id=$1', [
          inwardId
        ])
      ).rows[0];
      if (!receipt) throw fail(404, 'Material inward not found');
      await requireBranchRole(
        client,
        req.user,
        receipt.branch_id,
        materialRoles
      );
      const items = (
        await client.query(
          `SELECT *, received_quantity-accepted_quantity AS rejected_quantity,
      received_weight-accepted_weight AS rejected_weight FROM erp_material_batches WHERE inward_id=$1 ORDER BY id`,
          [inwardId]
        )
      ).rows;
      return { receipt, items };
    });
    res.json(data);
  })
);

router.post(
  '/inwards',
  route(async (req, res) => {
    const body = req.body ?? {};
    const branchId = id(body.branch_id),
      customerId = id(body.customer_id);
    const orderId = body.work_order_id ? id(body.work_order_id) : null;
    const ownership=body.ownership ?? 'customer';
    const vendorId = body.vendor_id ? id(body.vendor_id) : null;
    if (vendorId && ownership !== 'company') throw fail(400, 'Choose a vendor only for company-owned material.');
    if (!['customer','company'].includes(ownership)) throw fail(400,'Choose the material owner');
    if (ownership==='company' && !orderId) throw fail(400,'Reserve company material against an open work order');
    const inwardDate = date(body.inward_on, 'inward date');
    const challanDate = date(body.challan_on, 'customer challan date');
    const challanNumber = text(
      body.challan_number,
      'customer delivery challan number'
    );
    const remarks = text(body.remarks, 'remarks', false, 4000);
    if (challanDate > inwardDate)
      throw fail(400, 'The challan date must be on or before the inward date');
    if (
      !Array.isArray(body.items) ||
      !body.items.length ||
      body.items.length > 100 ||
      body.items.some((item) => !item || typeof item !== 'object')
    )
      throw fail(400, 'Enter between 1 and 100 inward items');
    const items = body.items.map((item) => {
      const received = decimal(
        item.received_quantity,
        'received quantity',
        12,
        4,
        true
      );
      const accepted = decimal(
        item.accepted_quantity,
        'accepted quantity',
        12,
        4
      );
      const weight = decimal(
        item.received_weight || '0',
        'received weight',
        12,
        4
      );
      const acceptedWeight = decimal(
        item.accepted_weight || '0',
        'accepted weight',
        12,
        4
      );
      return [
        text(item.description, 'material description'),
        text(item.grade, 'material grade', false),
        text(item.heat_number, 'heat number', false),
        text(item.batch_number, 'batch number', false),
        text(item.dimensions, 'dimensions', false),
        text(item.unit, 'unit', true, 40),
        text(item.location, 'storage location'),
        received,
        accepted,
        weight,
        acceptedWeight
      ];
    });

    const receipt = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, materialRoles);
      if (
        !(
          await client.query(
            'SELECT 1 FROM billing_customers WHERE id=$1 AND active',
            [customerId]
          )
        ).rowCount
      )
        throw fail(400, 'Choose an active customer');
      if (
        orderId &&
        !(
          await client.query(
            `SELECT 1 FROM erp_work_orders WHERE id=$1 AND branch_id=$2 AND customer_id=$3
      AND status NOT IN ('Draft','Closed','Cancelled')`,
            [orderId, branchId, customerId]
          )
        ).rowCount
      )
        throw fail(
          400,
          'Choose an open work order for this customer and branch'
        );
      const { rows } = await client.query(
        // The customer still identifies the originating manufacturing work order.
        `WITH next_inward AS (SELECT nextval(pg_get_serial_sequence('erp_material_inwards','id')) AS id)
      INSERT INTO erp_material_inwards(id,inward_number,branch_id,customer_id,work_order_id,inward_on,challan_number,challan_on,received_by,remarks,ownership,vendor_id)
      OVERRIDING SYSTEM VALUE SELECT id,'GRN-' || id,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10 FROM next_inward
      WHERE $10::integer IS NULL OR EXISTS (SELECT 1 FROM billing_vendors WHERE id=$10 AND active) RETURNING *`,
        [
          branchId,
          customerId,
          orderId,
          inwardDate,
          challanNumber,
          challanDate,
          req.user.id,
          remarks,ownership,vendorId
        ]
      );
      if (!rows.length) throw fail(400, 'Choose an active vendor.');
      for (const item of items) {
        await client.query(
          `INSERT INTO erp_material_batches(inward_id,branch_id,customer_id,description,grade,heat_number,batch_number,
        dimensions,unit,location,received_quantity,accepted_quantity,received_weight,accepted_weight)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [rows[0].id, branchId, customerId, ...item]
        );
      }
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId,
        action: 'create',
        entity: 'material_inward',
        reference: rows[0].id,
        updatedValues: rows[0],
        reason: ownership==='company'?'Company-owned material reserved for work order':'Customer material received'
      });
      return rows[0];
    }).catch((error) => {
      if (['erp_inward_customer_origin_idx','erp_inward_company_origin_idx'].includes(error.constraint))
        throw fail(
          409,
          'This receipt reference is already recorded for that date and material owner'
        );
      if (error.code === '23514')
        throw fail(
          400,
          'Accepted quantities and weights must agree with the received material'
        );
      throw error;
    });
    res.status(201).json(receipt);
  })
);

router.post(
  '/inwards/:id/confirm',
  route(async (req, res) => {
    const inwardId = id(req.params.id);
    const receipt = await companyTransaction(req.site, async (client) => {
      const inward = (
        await client.query(
          'SELECT * FROM erp_material_inwards WHERE id=$1 FOR UPDATE',
          [inwardId]
        )
      ).rows[0];
      if (!inward) throw fail(404, 'Material inward not found');
      await requireBranchRole(
        client,
        req.user,
        inward.branch_id,
        materialRoles
      );
      if (inward.confirmed_at) return inward;
      await client.query(
        `INSERT INTO erp_stock_ledger(branch_id,customer_id,batch_id,account,event,source_id,quantity_delta,weight_delta,posted_by,movement_on)
      SELECT b.branch_id,b.customer_id,b.id,v.account,'inward',b.inward_id,v.quantity,v.weight,$2,i.inward_on
      FROM erp_material_batches b CROSS JOIN LATERAL (VALUES ('raw',b.accepted_quantity,b.accepted_weight),
        ('incoming_rejected',b.received_quantity-b.accepted_quantity,b.received_weight-b.accepted_weight)) v(account,quantity,weight)
      JOIN erp_material_inwards i ON i.id=b.inward_id WHERE b.inward_id=$1 AND (v.quantity<>0 OR v.weight<>0)`,
        [inwardId, req.user.id]
      );
      const { rows } = await client.query(
        'UPDATE erp_material_inwards SET verified_by=$2,confirmed_at=now() WHERE id=$1 RETURNING *',
        [inwardId, req.user.id]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId: inward.branch_id,
        action: 'confirm',
        entity: 'material_inward',
        reference: inwardId,
        previousValues: inward,
        updatedValues: rows[0],
        reason: 'Inward inspected and posted to stock under the recorded ownership'
      });
      return rows[0];
    });
    res.json(receipt);
  })
);

router.get(
  '/stock',
  route(async (req, res) => {
    const branchId = id(req.query.branchId);
    const customerId = req.query.customerId ? id(req.query.customerId) : null;
    const rows = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, materialRoles);
      return (
        await client.query(
          `SELECT b.id AS batch_id,b.customer_id,b.description,b.grade,b.heat_number,b.batch_number,coalesce(l.unit,b.unit) AS unit,b.location,
      i.inward_number,i.challan_number,i.ownership,i.work_order_id,c.customer_name,l.account,sum(l.quantity_delta) AS quantity,sum(l.weight_delta) AS weight
      FROM erp_stock_ledger l JOIN erp_material_batches b ON b.id=l.batch_id JOIN erp_material_inwards i ON i.id=b.inward_id
      JOIN billing_customers c ON c.id=b.customer_id WHERE b.branch_id=$1 AND ($2::integer IS NULL OR b.customer_id=$2)
      GROUP BY b.id,i.id,c.id,l.account,l.unit HAVING sum(l.quantity_delta)<>0 OR sum(l.weight_delta)<>0 ORDER BY i.id,b.id,l.account`,
          [branchId, customerId]
        )
      ).rows;
    });
    res.json(rows);
  })
);

router.get(
  '/returns',
  route(async (req, res) => {
    const branchId = id(req.query.branchId);
    const result = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, materialRoles);
      return (
        await client.query(
          `SELECT r.*,c.customer_name,b.description FROM erp_material_returns r JOIN billing_customers c ON c.id=r.customer_id
      JOIN erp_material_batches b ON b.id=r.batch_id WHERE r.branch_id=$1 ORDER BY r.moved_on DESC,r.id DESC`,
          [branchId]
        )
      ).rows;
    });
    res.json(result);
  })
);

router.post(
  '/returns',
  route(async (req, res) => {
    const body = req.body ?? {};
    const branchId = id(body.branch_id),
      batchId = id(body.batch_id),
      jobId = body.job_id ? id(body.job_id) : null;
    const key = submissionId(body.request_id),
      moved = date(body.moved_on, 'movement date'),
      kind = body.kind;
    if (typeof kind !== 'string' || !Object.hasOwn(moves, kind))
      throw fail(400, 'Choose a material movement type');
    const [from, to, label] = moves[kind];
    const approvalRequired = ['scrap_disposal', 'process_loss'].includes(kind);
    const authorization = text(
        body.authorization_reference,
        'approval reference',
        approvalRequired,
        4000
      ),
      reason = text(body.reason, 'movement reason', true, 4000);
    const quantity = decimal(body.quantity || '0', 'quantity', 12, 4),
      weight = decimal(body.weight || '0', 'weight', 12, 4);
    if (Number(quantity) + Number(weight) === 0)
      throw fail(400, 'Enter a movement quantity or weight');
    if (['wip', 'scrap', 'rejected'].includes(from) !== Boolean(jobId))
      throw fail(
        400,
        'Select a job card for work-in-progress, production rejection or scrap'
      );
    const record = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(
        client,
        req.user,
        branchId,
        approvalRequired ? ['management'] : materialRoles
      );
      await client.query('SELECT pg_advisory_xact_lock(59210311,$1)', [
        req.site.companyId
      ]);
      const replay = (
        await client.query(
          'SELECT * FROM erp_material_returns WHERE request_id=$1',
          [key]
        )
      ).rows[0];
      if (replay) {
        if (replay.branch_id !== branchId || replay.batch_id !== batchId)
          throw fail(409, 'Duplicate material submission');
        return replay;
      }
      if (
        jobId &&
        !(
          await client.query(
            'SELECT 1 FROM erp_job_cards WHERE id=$1 AND material_batch_id=$2 AND branch_id=$3 FOR UPDATE',
            [jobId, batchId, branchId]
          )
        ).rowCount
      )
        throw fail(400, 'Choose a job card tied to this material batch');
      const batch = (
        await client.query(
          `SELECT b.*,i.challan_number,i.inward_number,i.ownership,c.customer_name FROM erp_material_batches b
      JOIN erp_material_inwards i ON i.id=b.inward_id JOIN billing_customers c ON c.id=b.customer_id
      WHERE b.id=$1 AND b.branch_id=$2 AND i.confirmed_at IS NOT NULL FOR UPDATE OF b`,
          [batchId, branchId]
        )
      ).rows[0];
      if (!batch) throw fail(404, 'Confirmed material batch not found');
      if (batch.ownership==='company' && to==='returned') throw fail(409,'Company-owned material cannot be posted as a customer return');
      const { fits, unit } = (
        await client.query(
          `SELECT coalesce(sum(l.quantity_delta),0)>=$4::numeric AND coalesce(sum(l.weight_delta),0)>=$5::numeric
        AND (coalesce(sum(l.quantity_delta),0)=0 OR coalesce(sum(l.quantity_delta),0)>$4::numeric OR coalesce(sum(l.weight_delta),0)=$5::numeric) AS fits,
        max(l.unit) AS unit FROM erp_stock_ledger l WHERE l.batch_id=$1 AND ($2::integer IS NULL OR l.job_id=$2) AND l.account=$3`,
          [batchId, jobId, from, quantity, weight]
        )
      ).rows[0];
      if (!fits)
        throw fail(409, 'The movement exceeds available customer material');
      const { next } = (
        await client.query(
          "SELECT nextval(pg_get_serial_sequence('erp_material_returns','id')) AS next"
        )
      ).rows[0];
      const number = 'MAT-' + next;
      let documentId = null;
      if (to === 'returned') {
        const note = [
          label,
          `Date ${moved}`,
          `Inward ${batch.inward_number} · Customer challan ${batch.challan_number}`,
          batch.description,
          `Quantity ${quantity} ${unit || batch.unit} · Weight ${weight} kg`,
          reason,
          'Authorized signature __________________'
        ].join('\n\n');
        documentId = (
          await client.query(
            `INSERT INTO business_documents(kind,title,recipient,body,branch_id)
        VALUES('Delivery challan',$1,$2,$3,$4) RETURNING id`,
            [number, batch.customer_name, note, branchId]
          )
        ).rows[0].id;
      }
      const { rows } = await client.query(
        `INSERT INTO erp_material_returns(id,number,branch_id,customer_id,batch_id,job_id,request_id,kind,quantity,
      weight,moved_on,authorization_reference,reason,business_document_id,created_by) OVERRIDING SYSTEM VALUE
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
        [
          next,
          number,
          branchId,
          batch.customer_id,
          batchId,
          jobId,
          key,
          kind,
          quantity,
          weight,
          moved,
          authorization,
          reason,
          documentId,
          req.user.id
        ]
      );
      await client.query(
        `INSERT INTO erp_stock_ledger(branch_id,customer_id,batch_id,account,event,source_id,quantity_delta,weight_delta,posted_by,job_id,unit,movement_on)
      VALUES($1,$2,$3,$4,'material_return',$5,-($6::numeric),-($7::numeric),$8,$9,$10,$11),
            ($1,$2,$3,$12,'material_return',$5,$6,$7,$8,$9,$13,$11)`,
        [
          branchId,
          batch.customer_id,
          batchId,
          from,
          next,
          quantity,
          weight,
          req.user.id,
          jobId,
          unit,
          moved,
          to,
          to === 'raw' ? null : unit
        ]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId,
        action: 'confirm',
        entity: 'material_return',
        reference: next,
        updatedValues: rows[0],
        reason
      });
      return rows[0];
    });
    res.status(201).json(record);
  })
);

export default router;
