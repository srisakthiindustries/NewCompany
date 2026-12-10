import express from 'express';
import { draftGstTerms } from '../gst-sales.js';
import { salesTaxOptions } from '../../src/services/gst-treatments.js';
import { authenticateAdmin } from '../middleware/auth.js';
import { authenticateUser } from '../session.js';
import {
  companyTransaction,
  recordErpAudit,
  requireBranchRole
} from '../erp-access.js';
import { date, decimal, id, text } from '../erp-input.js';
import { fail, route } from '../platform.js';
import { quotableSamples } from './erp-samples.js';

const router = express.Router();
const salesRoles = ['sales', 'management'];
const orderPriorities = ['Low', 'Normal', 'High', 'Urgent'];
const quoteTransitions = {
  Draft:['Submitted','Rejected'], Submitted:['Under negotiation','Accepted','Rejected'],
  'Under negotiation':['Submitted','Accepted','Rejected'], Revised:[], Accepted:[], Rejected:[]
};
const quoteCosts = ['material','labour','tooling','inspection','packing_transport'];
const rateMethods = [
  'component',
  'kilogram',
  'operation',
  'hour',
  'batch',
  'fixed'
];

function readDrawing(body) {
  const specifications = {};
  for (const key of [
    'material_grade',
    'material_specification',
    'raw_material_dimensions',
    'technical_requirements',
    'dimensional_tolerances',
    'full_inspection_characteristics',
    'operations',
    'inspection_requirements',
    'packing_instructions'
  ]) {
    specifications[key] = text(
      body[key],
      key.replaceAll('_', ' '),
      false,
      4000
    );
  }
  for (const key of ['raw_weight', 'finished_weight', 'cycle_time_minutes']) {
    specifications[key] =
      body[key] == null || body[key] === ''
        ? null
        : decimal(body[key], key.replaceAll('_', ' '), 10, 4);
  }
  specifications.unit = text(body.unit, 'unit', true, 40);
  specifications.received_on = body.received_on ? date(body.received_on, 'drawing receipt date') : null;
  specifications.approval_status = body.approval_status || 'Unrecorded';
  specifications.final_inspection_method = body.final_inspection_method || '';
  if (!['Unrecorded','Pending','Approved','Rejected'].includes(specifications.approval_status))
    throw fail(400,'Choose a drawing approval status');
  if (!['','full','sampling','visual','dimensional','customer'].includes(specifications.final_inspection_method))
    throw fail(400,'Choose a final inspection method');
  return [
    text(body.drawing_number, 'drawing number'),
    text(body.revision, 'drawing revision'),
    date(body.effective_on, 'drawing effective date'),
    specifications
  ];
}

function readRate(body) {
  const method = text(body.method, 'rate method');
  if (!rateMethods.includes(method))
    throw fail(400, 'Choose a supported rate method');
  const gst = decimal(body.gst_rate, 'GST rate', 3, 2);
  if (+gst > 100) throw fail(400, 'Enter a GST rate between 0 and 100');
  return [
    date(body.effective_on, 'rate effective date'),
    decimal(body.rate, 'job work rate'),
    method,
    text(body.hsn_sac, 'HSN/SAC'),
    gst
  ];
}

async function saveRevision(client, kind, componentId, values, userId) {
  const sql =
    kind === 'drawing'
      ? `INSERT INTO erp_drawing_revisions(component_id,drawing_number,revision,effective_on,specifications,created_by)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING *`
      : `INSERT INTO erp_component_rates(component_id,effective_on,rate,method,hsn_sac,gst_rate,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`;
  return (await client.query(sql, [componentId, ...values, userId])).rows[0];
}

function handleConflict(error) {
  if (error.code !== '23505') throw error;
  throw fail(
    409,
    'A record with the same part, revision or order reference already exists'
  );
}

function readCosting(line) {
  const cost = Object.fromEntries(quoteCosts.filter((key) => line[key] != null && line[key] !== '')
    .map((key) => [key,decimal(line[key],`${key.replaceAll('_',' ')} cost`,12,2)]));
  if (line.profit_margin != null && line.profit_margin !== '') {
    cost.profit_margin = decimal(line.profit_margin,'profit margin percentage',3,2);
    if (Number(cost.profit_margin)>100) throw fail(400,'Enter a profit margin from 0 to 100 percent');
  }
  if (line.operation_costs != null) {
    if (!Array.isArray(line.operation_costs) || line.operation_costs.length>30)
      throw fail(400,'Enter up to 30 operation costs per line');
    cost.operations = line.operation_costs.map((row) => ({
      operation:text(row?.operation,'costed operation',true,150), amount:decimal(row?.amount,'operation cost',12,2)
    }));
  }
  return cost;
}

router.get(
  '/components',
  authenticateAdmin,
  route(async (req, res) => {
    const data = await companyTransaction(
      req.site,
      async (client) =>
        (
          await client.query(`
    SELECT c.*, coalesce(nullif(b.company_name,''),b.customer_name) AS customer_name
    FROM erp_components c JOIN billing_customers b ON b.id=c.customer_id ORDER BY c.name,c.id`)
        ).rows
    );
    res.json(data);
  })
);

router.post(
  '/components',
  authenticateAdmin,
  route(async (req, res) => {
    const body = req.body ?? {};
    const customerId = id(body.customer_id);
    const part = text(body.customer_part_number, 'customer part number');
    const internal = text(body.internal_part_number, 'internal part number');
    const name = text(body.name, 'component name');
    const description = text(body.description, 'description', false, 4000);
    const drawing = readDrawing(body.drawing ?? {});
    const rate = readRate(body.rate ?? {});

    const component = await companyTransaction(req.site, async (client) => {
      if (
        !(
          await client.query(
            'SELECT 1 FROM billing_customers WHERE id=$1 AND active',
            [customerId]
          )
        ).rowCount
      )
        throw fail(400, 'Choose an active customer');
      const { rows } = await client.query(
        `INSERT INTO erp_components(customer_id,customer_part_number,internal_part_number,name,description,created_by)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
        [customerId, part, internal, name, description, req.user.id]
      );
      await saveRevision(client, 'drawing', rows[0].id, drawing, req.user.id);
      await saveRevision(client, 'rate', rows[0].id, rate, req.user.id);
      return rows[0];
    }).catch(handleConflict);
    res.status(201).json(component);
  })
);

router.get(
  '/components/:id',
  authenticateAdmin,
  route(async (req, res) => {
    const componentId = id(req.params.id);
    const detail = await companyTransaction(req.site, async (client) => {
      const component = (
        await client.query('SELECT * FROM erp_components WHERE id=$1', [
          componentId
        ])
      ).rows[0];
      if (!component) throw fail(404, 'Component not found');
      const drawings = (
        await client.query(
          'SELECT *,effective_on::text AS effective_on_iso FROM erp_drawing_revisions WHERE component_id=$1 ORDER BY effective_on DESC, id DESC',
          [componentId]
        )
      ).rows;
      const rates = (
        await client.query(
          'SELECT *,effective_on::text AS effective_on_iso FROM erp_component_rates WHERE component_id=$1 ORDER BY effective_on DESC, id DESC',
          [componentId]
        )
      ).rows;
      const attachments = (
        await client.query(
          `SELECT f.id,f.drawing_id,f.kind,m.filename FROM erp_drawing_files f
      JOIN erp_drawing_revisions d ON d.id=f.drawing_id JOIN public."MediaFile" m ON m.id=f.id
      WHERE d.component_id=$1 AND m."companyId"=$2 AND m.visibility='private' ORDER BY f.created_at,f.id`,
          [componentId, req.site.companyId]
        )
      ).rows;
      return { component, drawings, rates, attachments };
    });
    res.json(detail);
  })
);

router.post(
  '/components/:id/revisions/:kind',
  authenticateAdmin,
  route(async (req, res) => {
    const componentId = id(req.params.id);
    const { kind } = req.params;
    if (!['rate', 'drawing'].includes(kind))
      throw fail(404, 'Unknown revision type');
    const fields =
      kind === 'drawing'
        ? readDrawing(req.body ?? {})
        : readRate(req.body ?? {});
    const revision = await companyTransaction(req.site, async (client) => {
      if (
        !(
          await client.query('SELECT 1 FROM erp_components WHERE id=$1', [
            componentId
          ])
        ).rowCount
      )
        throw fail(404, 'Component not found');
      return saveRevision(client, kind, componentId, fields, req.user.id);
    }).catch(handleConflict);
    res.status(201).json(revision);
  })
);

router.get(
  '/work-orders',
  authenticateUser,
  route(async (req, res) => {
    const branchId = id(req.query.branchId);
    const rows = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, salesRoles);
      return (
        await client.query(
          `SELECT o.*, o.reference_date::text AS reference_date_iso, coalesce(nullif(b.company_name,''),b.customer_name) AS customer_name
      FROM erp_work_orders o JOIN billing_customers b ON b.id=o.customer_id WHERE o.branch_id=$1 ORDER BY o.id DESC`,
          [branchId]
        )
      ).rows;
    });
    res.json(rows);
  })
);

router.get(
  '/work-orders/:id',
  authenticateUser,
  route(async (req, res) => {
    const workOrderId = id(req.params.id);
    const detail = await companyTransaction(req.site, async (client) => {
      const order = (
        await client.query(`SELECT o.*,o.reference_date::text AS reference_date_iso,
          a.agreement_number FROM erp_work_orders o LEFT JOIN erp_customer_agreements a ON a.id=o.agreement_id WHERE o.id=$1`, [
          workOrderId
        ])
      ).rows[0];
      if (!order) throw fail(404, 'Work order not found');
      await requireBranchRole(client, req.user, order.branch_id, salesRoles);
      const lines = (
        await client.query(
          `SELECT l.*, l.delivery_on::text AS delivery_on_iso, c.name, c.customer_part_number, d.drawing_number, d.revision,
      coalesce(l.line_number,row_number() OVER (ORDER BY l.id)::int) AS display_line_number,
      coalesce(p.completed,0) AS completed_quantity,coalesce(q.accepted,0) AS accepted_quantity,coalesce(q.rejected,0) AS rejected_quantity,
      coalesce(s.delivered,0) AS delivered_quantity,coalesce(a.billed,0) AS billed_quantity,
      greatest(l.ordered_quantity-coalesce(s.delivered,0),0) AS pending_quantity
      FROM erp_work_order_lines l JOIN erp_components c ON c.id=l.component_id
      JOIN erp_drawing_revisions d ON d.id=l.drawing_id
      LEFT JOIN LATERAL (SELECT sum(p.produced_quantity) AS completed FROM erp_job_cards j JOIN erp_production_entries p ON p.job_id=j.id
        AND p.operation_number=cardinality(j.operations) WHERE j.work_order_line_id=l.id) p ON true
      LEFT JOIN LATERAL (SELECT sum(i.accepted_quantity) AS accepted,sum(i.rejected_quantity) AS rejected FROM erp_job_cards j JOIN erp_final_inspections i ON i.job_id=j.id
        WHERE j.work_order_line_id=l.id) q ON true
      LEFT JOIN LATERAL (SELECT sum(x.quantity_delta) AS delivered FROM erp_job_cards j JOIN erp_stock_ledger x ON x.job_id=j.id
        AND x.account='dispatched' WHERE j.work_order_line_id=l.id) s ON true
      LEFT JOIN LATERAL (SELECT sum(a.quantity) AS billed FROM erp_job_cards j JOIN erp_dispatch_lines x ON x.job_id=j.id
        JOIN erp_invoice_challan_allocations a ON a.dispatch_line_id=x.id JOIN erp_job_work_invoices e ON e.invoice_id=a.invoice_id
        AND e.cancelled_at IS NULL WHERE j.work_order_line_id=l.id) a ON true
      WHERE l.work_order_id=$1 ORDER BY l.id`,
          [workOrderId]
        )
      ).rows;
      const amendments = (await client.query(`SELECT id,reason,previous_values,updated_values,created_at
        FROM erp_audit_events WHERE entity='work_order' AND reference=$1 AND action='amend' ORDER BY id DESC`,[String(workOrderId)])).rows;
      return { order, lines, amendments };
    });
    res.json(detail);
  })
);

router.post(
  '/work-orders',
  authenticateUser,
  route(async (req, res) => {
    const body = req.body ?? {};
    const branchId = id(body.branch_id);
    const customerId = id(body.customer_id);
    const reference = text(
      body.customer_reference,
      'customer PO or work order reference'
    );
    const referenceDate = date(body.reference_date, 'customer reference date');
    const instructions = text(body.instructions, 'instructions', false, 4000);
    const paymentTerms = text(body.payment_terms, 'payment terms', false, 4000);
    const deliveryTerms = text(body.delivery_terms, 'delivery terms', false, 4000);
    const priority = body.priority ?? 'Normal';
    if (!orderPriorities.includes(priority)) throw fail(400, 'Choose a production priority');
    const agreementId = body.agreement_id == null || body.agreement_id === '' ? null : id(body.agreement_id);
    if (
      !Array.isArray(body.lines) ||
      !body.lines.length ||
      body.lines.length > 100 ||
      body.lines.some((line) => !line || typeof line !== 'object')
    )
      throw fail(400, 'Add at least one work order line, up to 100 lines');
    const lines = body.lines.map((line, index) => ({
      componentId: id(line.component_id),
      drawingId: id(line.drawing_id),
      rateId: id(line.rate_id),
      quantity: decimal(line.ordered_quantity, 'ordered quantity', 12, 4, true),
      deliveryOn: date(line.delivery_on, 'delivery date'),
      material: text(line.material_requirements, 'material requirements', false, 4000),
      number: line.line_number == null || line.line_number === '' ? index + 1 : id(line.line_number),
      operations: text(line.manufacturing_operations, 'manufacturing operations', false, 4000),
      inspection: text(line.inspection_requirements, 'inspection requirements', false, 4000),
      agreedRate: line.agreed_rate == null || line.agreed_rate === ''
        ? null
        : decimal(line.agreed_rate, 'agreed PO rate')
    }));
    if (new Set(lines.map((line) => line.number)).size !== lines.length)
      throw fail(400, 'Use a different PO line number for each line');

    const order = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, salesRoles);
      return createOrder(client, req.user.id, {
        branchId,
        customerId,
        reference,
        referenceDate,
        instructions,
        paymentTerms,
        deliveryTerms,
        priority,
        agreementId,
        lines,
        taxTreatment: body.tax_treatment
      });
    }).catch(handleConflict);
    res.status(201).json(order);
  })
);

async function createOrder(
  client,
  actorId,
  {
    branchId,
    customerId,
    reference,
    referenceDate,
    instructions,
    paymentTerms = '',
    deliveryTerms = '',
    priority = 'Normal',
    agreementId = null,
    lines,
    quotationId = null,
    gstTerms = null,
    taxTreatment = ''
  }
) {
  const { rows: [customer] } = await client.query(
    'SELECT gst_treatment,gst_profile FROM billing_customers WHERE id=$1 AND active',
    [customerId]
  );
  if (!customer) throw fail(400, 'Choose an active customer');
  const orderGst = gstTerms && Object.keys(gstTerms).length
    ? gstTerms : draftGstTerms({ tax_treatment: taxTreatment }, customer);
  if (agreementId && !(await client.query(
    `SELECT 1 FROM erp_customer_agreements WHERE id=$1 AND customer_id=$2
      AND effective_on<=$3 AND (expires_on IS NULL OR expires_on>=$3)`, [agreementId,customerId,referenceDate]
  )).rowCount) throw fail(400,'Choose an agreement for this customer that covers the PO date');
  const { rows } = await client.query(
    `WITH next_order AS (SELECT nextval(pg_get_serial_sequence('erp_work_orders','id')) AS id)
      INSERT INTO erp_work_orders(id,order_number,branch_id,customer_id,customer_reference,reference_date,instructions,created_by,quotation_id,payment_terms,delivery_terms,agreement_id,gst_terms,priority)
      OVERRIDING SYSTEM VALUE SELECT id, 'WO-' || id, $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12 FROM next_order RETURNING *`,
    [
      branchId,
      customerId,
      reference,
      referenceDate,
      instructions,
      actorId,
      quotationId,
      paymentTerms,
      deliveryTerms,
      agreementId,
      orderGst,
      priority
    ]
  );
  const orderLines = [];
  for (const line of lines) {
    const inserted = await client.query(
      `INSERT INTO erp_work_order_lines(work_order_id,customer_id,component_id,drawing_id,rate_revision_id,
        ordered_quantity,agreed_rate,rate_method,hsn_sac,gst_rate,delivery_on,material_requirements,line_number,manufacturing_operations,inspection_requirements)
        SELECT $1,$2,c.id,d.id,r.id,$6,coalesce($9::numeric,r.rate),r.method,r.hsn_sac,r.gst_rate,$7,$8,$10,
          coalesce(nullif($11,''),d.specifications->>'operations',''),coalesce(nullif($12,''),d.specifications->>'inspection_requirements','')
        FROM erp_components c JOIN erp_drawing_revisions d ON d.component_id=c.id AND d.id=$4
        JOIN erp_component_rates r ON r.component_id=c.id AND r.id=$5 WHERE c.id=$3 AND c.customer_id=$2
        RETURNING id,line_number,rate_revision_id,agreed_rate`,
      [rows[0].id, customerId, line.componentId, line.drawingId, line.rateId,
        line.quantity, line.deliveryOn, line.material, line.agreedRate ?? null,
        line.number, line.operations ?? '', line.inspection ?? '']
    );
    if (!inserted.rowCount)
      throw fail(
        400,
        'Choose a component, drawing and rate that belong to the order customer'
      );
    orderLines.push(inserted.rows[0]);
  }
  await recordErpAudit(client, {
    actorId,
    branchId,
    action: 'create',
    entity: 'work_order',
    reference: rows[0].id,
    updatedValues: { ...rows[0], lines: orderLines },
    reason: quotationId
      ? 'Approved RFQ quotation converted'
      : 'Customer work order entered'
  });
  return rows[0];
}

router.post(
  '/work-orders/:id/confirm',
  authenticateUser,
  route(async (req, res) => {
    const workOrderId = id(req.params.id);
    const updated = await companyTransaction(req.site, async (client) => {
      const order = (
        await client.query(
          'SELECT * FROM erp_work_orders WHERE id=$1 FOR UPDATE',
          [workOrderId]
        )
      ).rows[0];
      if (!order) throw fail(404, 'Work order not found');
      await requireBranchRole(client, req.user, order.branch_id, [
        'management'
      ]);
      if (order.status === 'Confirmed') return order;
      if (order.status !== 'Draft')
        throw fail(409, 'Only a draft work order can be confirmed');
      const { rows } = await client.query(
        "UPDATE erp_work_orders SET status='Confirmed', confirmed_by=$2, confirmed_at=now() WHERE id=$1 RETURNING *",
        [workOrderId, req.user.id]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId: order.branch_id,
        action: 'confirm',
        entity: 'work_order',
        reference: workOrderId,
        previousValues: order,
        updatedValues: rows[0],
        reason: 'Customer work order confirmed'
      });
      return rows[0];
    });
    res.json(updated);
  })
);

router.post('/work-orders/:id/amendments',authenticateUser,route(async (req,res) => {
  const orderId=id(req.params.id);
  const body=req.body ?? {};
  const version=Number(body.version);
  if (!/^\d+$/.test(String(body.version)) || !Number.isSafeInteger(version) || version>=2147483647)
    throw fail(400,'Choose a valid order revision');
  const reason=text(body.reason,'PO amendment reason',true,4000);
  const terms=['payment_terms','delivery_terms','instructions'].map((key) => text(body[key],key.replaceAll('_',' '),false,4000));
  if (!Array.isArray(body.due_dates) || body.due_dates.length>100) throw fail(400,'Enter up to 100 amended due dates');
  const schedule=body.due_dates.map((line) => [id(line?.id),date(line?.delivery_on,'delivery date')]);
  if (new Set(schedule.map(([lineId]) => lineId)).size!==schedule.length) throw fail(400,'Use each PO line once');
  const updated=await companyTransaction(req.site,async (client) => {
    const order=(await client.query('SELECT * FROM erp_work_orders WHERE id=$1 FOR UPDATE',[orderId])).rows[0];
    if (!order) throw fail(404,'Work order not found');
    await requireBranchRole(client,req.user,order.branch_id,['management']);
    if (['Closed','Cancelled','Delivered'].includes(order.status)) throw fail(409,'Only open orders can be amended');
    if (order.amendment_version!==version) throw fail(409,'This order changed. Reopen it before saving an amendment');
    const priority = body.priority ?? order.priority;
    if (!orderPriorities.includes(priority)) throw fail(400, 'Choose a production priority');
    const previousDates=[], updatedDates=[];
    for (const [lineId,due] of schedule) {
      const line=(await client.query('SELECT delivery_on::text AS due FROM erp_work_order_lines WHERE work_order_id=$1 AND id=$2 FOR UPDATE',[orderId,lineId])).rows[0];
      if (!line) throw fail(400,'Choose due dates for lines on this work order');
      if (line.due===due) continue;
      await client.query('UPDATE erp_work_order_lines SET delivery_on=$2 WHERE id=$1',[lineId,due]);
      previousDates.push({id:lineId,delivery_on:line.due});
      updatedDates.push({id:lineId,delivery_on:due});
    }
    if (!updatedDates.length && priority === order.priority && terms.every((value,index) => value===[order.payment_terms,order.delivery_terms,order.instructions][index]))
      throw fail(400,'Make a change before saving an amendment');
    const result=(await client.query(`UPDATE erp_work_orders SET payment_terms=$2,delivery_terms=$3,instructions=$4,
      priority=$5,amendment_version=amendment_version+1 WHERE id=$1 RETURNING *`,[orderId,...terms,priority])).rows[0];
    const snapshot=(row,dueDates) => ({ revision:row.amendment_version,payment_terms:row.payment_terms,
      delivery_terms:row.delivery_terms,instructions:row.instructions,priority:row.priority,due_dates:dueDates });
    await recordErpAudit(client,{ actorId:req.user.id,branchId:order.branch_id,action:'amend',entity:'work_order',reference:orderId,
      previousValues:snapshot(order,previousDates),updatedValues:snapshot(result,updatedDates),reason });
    return result;
  });
  res.json(updated);
}));

router.get(
  '/rfqs/:id/quotations',
  authenticateAdmin,
  route(async (req, res) => {
    const rfqId = id(req.params.id);
    const rows = await companyTransaction(
      req.site,
      async (client) =>
        (
          await client.query(
            `SELECT q.*,q.valid_until::text AS valid_until_iso,w.id AS order_id,w.order_number,b.name AS branch_name,
       CASE WHEN w.id IS NOT NULL THEN 'Accepted'
            WHEN q.quote_status IN ('Accepted','Rejected','Revised') THEN q.quote_status
            WHEN q.valid_until < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'Expired'
            ELSE coalesce(q.quote_status,'Legacy') END AS display_status
    FROM erp_rfq_quotations q LEFT JOIN erp_work_orders w ON w.quotation_id=q.id JOIN company_branches b ON b.id=q.branch_id
    WHERE q.rfq_id=$1 ORDER BY q.revision DESC`,
            [rfqId]
          )
        ).rows
    );
    res.json(rows);
  })
);

router.get('/rfqs/:id/quotations/:quoteId', authenticateAdmin, route(async (req,res) => {
  const rfqId=id(req.params.id), quoteId=id(req.params.quoteId);
  const data=await companyTransaction(req.site,async (client) => {
    const quote=(await client.query('SELECT * FROM erp_rfq_quotations WHERE id=$1 AND rfq_id=$2',[quoteId,rfqId])).rows[0];
    if (!quote) throw fail(404,'Quotation revision not found');
    const { rows }=await client.query(`SELECT l.*,c.customer_part_number,d.drawing_number,d.revision,
      coalesce(l.agreed_unit_rate,r.rate) AS quoted_rate FROM erp_rfq_quotation_lines l
      JOIN erp_components c ON c.id=l.component_id JOIN erp_drawing_revisions d ON d.id=l.drawing_id
      JOIN erp_component_rates r ON r.id=l.rate_id WHERE l.quotation_id=$1 ORDER BY l.id`,[quoteId]);
    return { quote,lines:rows };
  });
  res.json(data);
}));

router.post('/rfqs/:id/quotations/:quoteId/proforma', authenticateAdmin, route(async (req, res) => {
  const rfq = id(req.params.id);
  const quoteId = id(req.params.quoteId);
  const document = await companyTransaction(req.site, async (client) => {
    const { rows: [quote] } = await client.query(
      `SELECT q.*,d.title,d.recipient,d.body FROM erp_rfq_quotations q
       JOIN quote_inquiries i ON i.id=q.rfq_id JOIN business_documents d ON d.id=q.business_document_id
       WHERE q.rfq_id=$1 AND q.id=$2 AND i.status<>'Archived' FOR UPDATE OF q`, [rfq, quoteId]
    );
    if (!quote) throw fail(404, 'Active quotation not found.');
    await requireBranchRole(client, req.user, quote.branch_id, salesRoles);
    if (quote.proforma_document_id) return { id: quote.proforma_document_id };
    const { rows: [result] } = await client.query(
      "INSERT INTO business_documents(kind,title,recipient,body,branch_id) VALUES('Proforma invoice',$1,$2,$3,$4) RETURNING id",
      ['Proforma invoice · ' + quote.title, quote.recipient, 'Proforma for review. No GST invoice has been issued.\n\n' + quote.body, quote.branch_id]
    );
    await client.query('UPDATE erp_rfq_quotations SET proforma_document_id=$2 WHERE id=$1', [quoteId, result.id]);
    return result;
  });
  res.status(201).json(document);
}));

router.patch('/rfqs/:id/quotations/:quoteId/status',authenticateAdmin,route(async (req,res) => {
  const rfqId=id(req.params.id),quoteId=id(req.params.quoteId);
  const status=req.body?.status;
  const row=await companyTransaction(req.site,async (client) => {
    const rfq=(await client.query('SELECT status FROM quote_inquiries WHERE id=$1 FOR UPDATE',[rfqId])).rows[0];
    if (!rfq) throw fail(404,'Customer enquiry not found');
    if (rfq.status==='Archived') throw fail(409,'Restore the archived enquiry before changing this quotation');
    const quote=(await client.query(`SELECT *,valid_until<(now() AT TIME ZONE 'Asia/Kolkata')::date AS expired
      FROM erp_rfq_quotations WHERE id=$1 AND rfq_id=$2 FOR UPDATE`,[quoteId,rfqId])).rows[0];
    if (!quote) throw fail(404,'Quotation revision not found');
    if (quote.quote_status===status && Object.hasOwn(quoteTransitions,status)) return quote;
    if (!quoteTransitions[quote.quote_status || 'Draft']?.includes(status) || (quote.expired && status!=='Rejected'))
      throw fail(409,'This quotation cannot move to that status');
    if (status==='Accepted' && (await client.query(`SELECT 1 FROM erp_rfq_quotations q
      LEFT JOIN erp_work_orders o ON o.quotation_id=q.id WHERE q.rfq_id=$1 AND q.id<>$2
      AND (q.quote_status='Accepted' OR o.id IS NOT NULL)`,[rfqId,quoteId])).rowCount)
      throw fail(409,'Another revision has already been accepted or converted');
    const updated=(await client.query('UPDATE erp_rfq_quotations SET quote_status=$2 WHERE id=$1 RETURNING *',[quoteId,status])).rows[0];
    if (status==='Submitted') {
      const superseded=(await client.query(`UPDATE erp_rfq_quotations SET quote_status='Revised'
        WHERE rfq_id=$1 AND revision<$2 AND quote_status IN ('Submitted','Under negotiation') RETURNING id,branch_id`,[rfqId,quote.revision])).rows;
      for (const previous of superseded) await recordErpAudit(client,{ actorId:req.user.id,branchId:previous.branch_id,
        action:'revise',entity:'quotation',reference:previous.id,updatedValues:{status:'Revised'},reason:'A newer revision was submitted' });
    }
    if (status==='Accepted') await client.query(`UPDATE quote_inquiries SET status='Approved',updated_at=now() WHERE id=$1`,[rfqId]);
    await recordErpAudit(client,{ actorId:req.user.id,branchId:quote.branch_id,action:'update_status',entity:'quotation',reference:quoteId,
      previousValues:{status:quote.quote_status},updatedValues:{status},reason:'Quotation status recorded' });
    return updated;
  });
  res.json(row);
}));

router.post(
  '/rfqs/:id/quotations',
  authenticateAdmin,
  route(async (req, res) => {
    const rfqId = id(req.params.id),
      body = req.body ?? {};
    const branchId = id(body.branch_id),
      customerId = id(body.customer_id),
      validUntil = date(body.valid_until, 'quotation validity date');
    const terms = text(body.commercial_terms, 'commercial terms', false, 4000);
    const sampleId = body.sample_id ? id(body.sample_id) : null;
    const paymentTerms = text(body.payment_terms,'payment terms',false,4000);
    const deliveryTerms = text(body.delivery_terms,'delivery terms',false,4000);
    const quoteStatus = body.quote_status ?? null;
    if (quoteStatus!==null && quoteStatus!=='Draft') throw fail(400,'Create the quotation as a draft first');
    if (typeof body.customer_supplies_material !== 'boolean')
      throw fail(400, 'Specify whether the customer supplies material');
    if (
      !Array.isArray(body.lines) ||
      !body.lines.length ||
      body.lines.length > 100 ||
      body.lines.some((line) => !line || typeof line !== 'object')
    )
      throw fail(400, 'Add between 1 and 100 quotation lines');
    const lines = body.lines.map((line) => [
      id(line.component_id),
      id(line.drawing_id),
      id(line.rate_id),
      decimal(line.estimated_quantity, 'estimated quantity', 12, 4, true),
      date(line.delivery_on, 'delivery date'),
      text(line.machining_operations, 'machining operations', false, 4000),
      text(line.material_requirements, 'material requirements', false, 4000),
      line.agreed_unit_rate == null || line.agreed_unit_rate === '' ? null : decimal(line.agreed_unit_rate,'quotation unit rate'),
      readCosting(line)
    ]);
    const quotation = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, salesRoles);
      const rfq = (
        await client.query(
          'SELECT * FROM quote_inquiries WHERE id=$1 FOR UPDATE',
          [rfqId]
        )
      ).rows[0];
      if (!rfq) throw fail(404, 'RFQ inquiry not found');
      if (rfq.status === 'Archived')
        throw fail(
          409,
          'Restore an archived RFQ to review before adding a quotation'
        );
      const customer = (
        await client.query(
          "SELECT coalesce(nullif(company_name,''),customer_name) AS name,gst_treatment,gst_profile FROM billing_customers WHERE id=$1 AND active",
          [customerId]
        )
      ).rows[0];
      if (!customer) throw fail(400, 'Choose an active customer');
      const gstTerms = draftGstTerms(body, customer);
      if (sampleId) {
        const sample = (await client.query(`SELECT * FROM erp_sample_attempts WHERE id=$1 AND inquiry_id=$2 AND customer_id=$3 FOR UPDATE`,[sampleId,rfqId,customerId])).rows[0];
        if (!sample || !quotableSamples.includes(sample.status) || !lines.some(([component,drawing]) => component===sample.component_id && drawing===sample.drawing_id))
          throw fail(400,'Choose a completed sample for this enquiry and include its drawing revision among the quote lines');
      }
      const { revision } = (
        await client.query(
          'SELECT coalesce(max(revision),0)+1 AS revision FROM erp_rfq_quotations WHERE rfq_id=$1',
          [rfqId]
        )
      ).rows[0];
      const formatted = [];
      for (const [
        component,
        drawing,
        rate,
        quantity,
        delivery,
        operations,
        requirements,
        quotedRate
      ] of lines) {
        const row = (
          await client.query(
            `SELECT c.customer_part_number,c.name,d.drawing_number,d.revision,r.rate,r.method,r.hsn_sac,r.gst_rate
        FROM erp_components c JOIN erp_drawing_revisions d ON d.component_id=c.id AND d.id=$3
        JOIN erp_component_rates r ON r.component_id=c.id AND r.id=$4 WHERE c.id=$1 AND c.customer_id=$2`,
            [component, customerId, drawing, rate]
          )
        ).rows[0];
        if (!row)
          throw fail(
            400,
            'Choose a component, drawing and rate that belong to the quotation customer'
          );
        formatted.push(
          `${row.customer_part_number} · ${row.name} · ${row.drawing_number} rev ${row.revision} · ${quantity} estimated · ₹${quotedRate ?? row.rate} per ${row.method} · HSN/SAC ${row.hsn_sac} · GST ${row.gst_rate}% · Delivery ${delivery}${operations ? ' · ' + operations : ''}${requirements ? ' · ' + requirements : ''}`
        );
      }
      const title = `${rfq.rfq_number} · Quotation revision ${revision}`;
      const document = (
        await client.query(
          `INSERT INTO business_documents(kind,title,recipient,body,branch_id) VALUES('Quotation',$1,$2,$3,$4) RETURNING id`,
          [
            title,
            customer.name,
            [
              `Valid until ${validUntil}`,
              sampleId && `Sample SR-${sampleId}`,
              body.customer_supplies_material
                ? 'Material supplied by customer'
                : 'Material supply subject to commercial terms',
              ...formatted,
              paymentTerms && `Payment terms: ${paymentTerms}`,
              gstTerms.supply_type && `Proposed GST: ${salesTaxOptions[gstTerms.supply_type]}`,
              deliveryTerms && `Delivery terms: ${deliveryTerms}`,
              terms
            ]
              .filter(Boolean)
              .join('\n\n'),
            branchId
          ]
        )
      ).rows[0];
      const { rows } = await client.query(
        `INSERT INTO erp_rfq_quotations(rfq_id,branch_id,customer_id,revision,valid_until,commercial_terms,customer_supplies_material,business_document_id,created_by,sample_id,quote_status,payment_terms,delivery_terms,gst_terms)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *,valid_until::text AS valid_until_iso`,
        [
          rfqId,
          branchId,
          customerId,
          revision,
          validUntil,
          terms,
          body.customer_supplies_material,
          document.id,
          req.user.id,
          sampleId,quoteStatus,paymentTerms,deliveryTerms,gstTerms
        ]
      );
      for (const line of lines)
        await client.query(
          `INSERT INTO erp_rfq_quotation_lines(quotation_id,component_id,drawing_id,rate_id,estimated_quantity,delivery_on,machining_operations,material_requirements,agreed_unit_rate,costing)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [rows[0].id, ...line]
        );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId,
        action: 'quote',
        entity: 'rfq',
        reference: rfqId,
        updatedValues: rows[0],
        reason: 'Branded quotation revision saved'
      });
      return rows[0];
    });
    res.status(201).json(quotation);
  })
);

router.post(
  '/rfqs/:id/quotations/:quoteId/convert',
  authenticateAdmin,
  route(async (req, res) => {
    const rfqId = id(req.params.id),
      quoteId = id(req.params.quoteId),
      body = req.body ?? {};
    const reference = text(
      body.customer_reference,
      'customer PO or work order reference'
    );
    const referenceDate = date(body.reference_date, 'customer reference date');
    const instructions = text(body.instructions, 'instructions', false, 4000);
    const agreementId = body.agreement_id == null || body.agreement_id === '' ? null : id(body.agreement_id);
    const order = await companyTransaction(req.site, async (client) => {
      const rfq = (
        await client.query(
          'SELECT status FROM quote_inquiries WHERE id=$1 FOR UPDATE',
          [rfqId]
        )
      ).rows[0];
      if (!rfq) throw fail(404, 'RFQ inquiry not found');
      const quotation = (
        await client.query(
          'SELECT *,valid_until::text AS valid_on FROM erp_rfq_quotations WHERE id=$1 AND rfq_id=$2',
          [quoteId, rfqId]
        )
      ).rows[0];
      if (!quotation) throw fail(404, 'Quotation revision not found');
      await requireBranchRole(
        client,
        req.user,
        quotation.branch_id,
        salesRoles
      );
      const existing = (
        await client.query(
          `SELECT w.* FROM erp_work_orders w JOIN erp_rfq_quotations q ON q.id=w.quotation_id WHERE q.rfq_id=$1`,
          [rfqId]
        )
      ).rows[0];
      if (existing?.quotation_id === quoteId) return existing;
      if (existing)
        throw fail(
          409,
          'A different revision of this RFQ already created a work order'
        );
      if (
        rfq.status === 'Archived' ||
        (quotation.quote_status ? quotation.quote_status!=='Accepted' : rfq.status !== 'Approved') ||
        referenceDate > quotation.valid_on
      )
        throw fail(
          409,
          'Accept the quotation and use a PO date within its validity period'
        );
      const quoteLines = (
        await client.query(
          `SELECT component_id,drawing_id,rate_id,estimated_quantity,delivery_on::text,material_requirements,machining_operations,agreed_unit_rate
      FROM erp_rfq_quotation_lines WHERE quotation_id=$1 ORDER BY id`,
          [quoteId]
        )
      ).rows;
      const lines = quoteLines.map((line, index) => ({
        componentId: line.component_id,
        drawingId: line.drawing_id,
        rateId: line.rate_id,
        quantity: line.estimated_quantity,
        deliveryOn: line.delivery_on,
        material: line.material_requirements,
        number: index + 1,
        operations: line.machining_operations,
        agreedRate: line.agreed_unit_rate
      }));
      return createOrder(client, req.user.id, {
        branchId: quotation.branch_id,
        customerId: quotation.customer_id,
        reference,
        referenceDate,
        instructions,
        agreementId,
        paymentTerms:quotation.payment_terms,
        deliveryTerms:quotation.delivery_terms,
        lines,
        quotationId: quoteId,
        gstTerms: quotation.gst_terms
      });
    }).catch(handleConflict);
    res.status(201).json(order);
  })
);

router.post('/rfqs/:id/quotations/:quoteId/link',authenticateAdmin,route(async (req,res) => {
  const rfqId=id(req.params.id),quoteId=id(req.params.quoteId),orderId=id(req.body?.work_order_id);
  const linked=await companyTransaction(req.site,async (client) => {
    const rfq=(await client.query('SELECT status FROM quote_inquiries WHERE id=$1 FOR UPDATE',[rfqId])).rows[0];
    if (!rfq) throw fail(404,'Customer enquiry not found');
    const quote=(await client.query('SELECT * FROM erp_rfq_quotations WHERE id=$1 AND rfq_id=$2',[quoteId,rfqId])).rows[0];
    if (!quote) throw fail(404,'Quotation revision not found');
    if (rfq.status==='Archived' || (quote.quote_status ? quote.quote_status!=='Accepted' : rfq.status!=='Approved'))
      throw fail(409,'Accept the quotation before linking a work order');
    const order=(await client.query('SELECT * FROM erp_work_orders WHERE id=$1 FOR UPDATE',[orderId])).rows[0];
    if (!order || order.customer_id!==quote.customer_id || order.branch_id!==quote.branch_id || order.status==='Cancelled')
      throw fail(400,'Choose an open order for the quotation customer and branch');
    if (order.quotation_id===quoteId) return order;
    if (order.quotation_id || (await client.query(`SELECT 1 FROM erp_work_orders o
      JOIN erp_rfq_quotations q ON q.id=o.quotation_id WHERE q.rfq_id=$1`,[rfqId])).rowCount)
      throw fail(409,'This order or enquiry is already linked to a quotation');
    if ((await client.query(`SELECT 1 FROM erp_rfq_quotation_lines q WHERE q.quotation_id=$1
      AND NOT EXISTS(SELECT 1 FROM erp_work_order_lines w WHERE w.work_order_id=$2
        AND w.component_id=q.component_id AND w.drawing_id=q.drawing_id)`,[quoteId,orderId])).rowCount)
      throw fail(400,'The order must include the components and drawing revisions quoted');
    if (order.gst_terms?.supply_type && quote.gst_terms?.supply_type && order.gst_terms.supply_type !== quote.gst_terms.supply_type)
      throw fail(409, 'The quotation and work order have different GST treatments.');
    const gstTerms = order.gst_terms?.supply_type ? order.gst_terms : { ...order.gst_terms, ...quote.gst_terms };
    const updated=(await client.query('UPDATE erp_work_orders SET quotation_id=$2,gst_terms=$3 WHERE id=$1 RETURNING *',[orderId,quoteId,gstTerms])).rows[0];
    await recordErpAudit(client,{ actorId:req.user.id,branchId:order.branch_id,action:'link_quotation',entity:'work_order',reference:orderId,
      previousValues:{quotation_id:null},updatedValues:{quotation_id:quoteId},reason:'Accepted quotation linked to an existing work order' });
    return updated;
  });
  res.json(linked);
}));

export default router;
