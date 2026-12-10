import express from 'express';
import { authenticateUser } from '../session.js';
import { authenticateAdmin } from '../middleware/auth.js';
import {
  companyTransaction,
  recordErpAudit,
  requireBranchRole
} from '../erp-access.js';
import { date, decimal, id, submissionId, text } from '../erp-input.js';
import { fail, route, websiteSchema } from '../platform.js';
import { latestSetting,mountOperationQuality,operationHold,readJobQuality,readCharacteristics,validateInstrumentCalibration } from '../erp-operation-quality.js';

const router = express.Router();
router.use(authenticateUser);
const supervisors = ['production_supervisor', 'management'];
const readers = [
  ...supervisors,
  'stores',
  'machine_operator',
  'quality_inspector',
  'quality_manager',
  'production_planner'
];

const inspectionRoles = ['quality_inspector', 'quality_manager', 'management'];
mountOperationQuality(router,{ getJob,supervisors,inspectors:inspectionRoles,readers,companyTransaction });
const checkTypes = {
  incoming: 'Incoming material',
  first_piece: 'First piece',
  in_process: 'In process'
};

function readMeasurements(values) {
  if (values == null) return [];
  if (
    !Array.isArray(values) ||
    values.length > 100 ||
    values.some((row) => !row || typeof row !== 'object')
  )
    throw fail(400, 'Enter up to 100 inspection measurements');
  return values.map((row) => {
    const fields = {
      parameter: text(row.parameter, 'inspection parameter'),
      instrument: text(row.instrument, 'inspection instrument', false)
    };
    for (const key of [
      'nominal',
      'lower_tolerance',
      'upper_tolerance',
      'actual'
    ]) {
      const value = String(row[key] ?? '');
      if (!/^-?\d{1,10}(?:\.\d{1,6})?$/.test(value))
        throw fail(400, 'Enter a valid ' + key.replaceAll('_', ' '));
      fields[key] = value;
    }
    if (Number(fields.lower_tolerance) > Number(fields.upper_tolerance))
      throw fail(400, 'Lower tolerance must be at or below upper tolerance');
    return fields;
  });
}

function measurementText(measurements) {
  return measurements.map(
    (row) =>
      `${row.parameter} · Nominal ${row.nominal} · Limits ${row.lower_tolerance} to ${row.upper_tolerance} · Actual ${row.actual}${row.instrument ? ' · ' + row.instrument : ''}`
  );
}

function shopTime(value,label) {
  if(value==null || value==='') return null;
  if(typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))
    throw fail(400,`Enter a valid ${label}`);
  date(value.slice(0,10),label);
  return `${value}:00+05:30`;
}

router.get(
  '/quality',
  route(async (req, res) => {
    const branchId = id(req.query.branchId);
    const rows = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, inspectionRoles);
      return (
        await client.query(
          `SELECT q.*,j.number AS job_number,i.inward_number FROM erp_quality_checks q
      LEFT JOIN erp_job_cards j ON j.id=q.job_id LEFT JOIN erp_material_inwards i ON i.id=q.inward_id WHERE q.branch_id=$1 ORDER BY q.id DESC`,
          [branchId]
        )
      ).rows;
    });
    res.json(rows);
  })
);

router.post(
  '/quality',
  route(async (req, res) => {
    const body = req.body ?? {},
      branchId = id(body.branch_id),
      key = submissionId(body.request_id),
      sourceId = id(body.source_id);
    const kind = body.kind,
      inspected = date(body.inspected_on, 'inspection date');
    if (typeof kind !== 'string' || !Object.hasOwn(checkTypes, kind))
      throw fail(400, 'Choose an inspection type');
    const measurements = readMeasurements(body.measurements);
    const amounts = [
      'accepted_quantity',
      'rejected_quantity',
      'rework_quantity'
    ].map((field) =>
      decimal(body[field] || '0', field.replaceAll('_', ' '), 12, 4)
    );
    const reason = text(
      body.reason,
      'inspection disposition reason',
      Number(amounts[1]) + Number(amounts[2]) > 0,
      4000
    );
    const result = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, inspectionRoles);
      await client.query('SELECT pg_advisory_xact_lock(59210312,$1)', [
        req.site.companyId
      ]);
      const replay = (
        await client.query(
          'SELECT * FROM erp_quality_checks WHERE request_id=$1',
          [key]
        )
      ).rows[0];
      if (replay) {
        if (replay.branch_id !== branchId)
          throw fail(409, 'Duplicate inspection submission');
        return replay;
      }
      const source =
        kind === 'incoming'
          ? (
              await client.query(
                'SELECT customer_id,inward_number AS number FROM erp_material_inwards WHERE id=$1 AND branch_id=$2',
                [sourceId, branchId]
              )
            ).rows[0]
          : (
              await client.query(
                `SELECT j.customer_id,j.number,j.operator_id,d.drawing_number,d.revision FROM erp_job_cards j JOIN erp_work_order_lines w ON w.id=j.work_order_line_id
        JOIN erp_drawing_revisions d ON d.id=w.drawing_id WHERE j.id=$1 AND j.branch_id=$2`,
                [sourceId, branchId]
              )
            ).rows[0];
      if (!source)
        throw fail(400, 'Choose a record in this branch for inspection');
      if (source.operator_id === req.user.id)
        throw fail(403,'The assigned operator cannot approve this inspection');
      const customer = (
        await client.query(
          'SELECT customer_name FROM billing_customers WHERE id=$1',
          [source.customer_id]
        )
      ).rows[0];
      const { next } = (
        await client.query(
          "SELECT nextval(pg_get_serial_sequence('erp_quality_checks','id')) AS next"
        )
      ).rows[0];
      const document = (
        await client.query(
          `INSERT INTO business_documents(kind,title,recipient,body,branch_id) VALUES('Inspection report',$1,$2,$3,$4) RETURNING id`,
          [
            `QC-${next} · ${checkTypes[kind]}`,
            customer.customer_name,
            [
              `${source.number} · ${inspected}`,
              source.drawing_number &&
                `${source.drawing_number} Rev ${source.revision}`,
              `${amounts[0]} accepted · ${amounts[1]} rejected · ${amounts[2]} rework`,
              ...measurementText(measurements),
              reason
            ]
              .filter(Boolean)
              .join('\n\n'),
            branchId
          ]
        )
      ).rows[0];
      const { rows } = await client.query(
        `INSERT INTO erp_quality_checks(id,branch_id,customer_id,request_id,kind,job_id,inward_id,inspected_on,measurements,
      accepted_quantity,rejected_quantity,rework_quantity,reason,report_id,inspector_id) OVERRIDING SYSTEM VALUE VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
        [
          next,
          branchId,
          source.customer_id,
          key,
          kind,
          kind === 'incoming' ? null : sourceId,
          kind === 'incoming' ? sourceId : null,
          inspected,
          JSON.stringify(measurements),
          ...amounts,
          reason,
          document.id,
          req.user.id
        ]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId,
        action: 'inspect',
        entity: 'quality_check',
        reference: next,
        updatedValues: rows[0],
        reason: 'Inspection report posted'
      });
      return rows[0];
    });
    res.status(201).json(result);
  })
);

router.get(
  '/fleet',
  authenticateAdmin,
  route(async (req, res) => {
    const schema = websiteSchema(req.site.websiteId);
    const rows = await companyTransaction(
      req.site,
      async (client) =>
        (
          await client.query(`SELECT m.id,m.machine_name,m.category,m.capacity,s.machine_code,
    s.working_hours,s.shift_configuration,s.status,s.hourly_cost,s.maintenance_status,coalesce(s.production_available,true) AS production_available
    FROM ${schema}.machinery_equipment m LEFT JOIN ${schema}.erp_machine_settings s ON s.machine_id=m.id ORDER BY m.sort_order,m.id`)
        ).rows
    );
    res.json(rows);
  })
);

router.put(
  '/fleet/:id',
  authenticateAdmin,
  route(async (req, res) => {
    const machineId = id(req.params.id),
      body = req.body ?? {},
      schema = websiteSchema(req.site.websiteId);
    const code =
      text(body.machine_code, 'internal machine code', false, 80) || null;
    const shifts = text(
      body.shift_configuration,
      'shift configuration',
      false,
      4000
    );
    const maintenance = text(
      body.maintenance_status,
      'maintenance status',
      false,
      4000
    );
    const hours =
      body.working_hours == null || body.working_hours === ''
        ? null
        : decimal(body.working_hours, 'available working hours', 2, 2);
    const cost =
      body.hourly_cost == null || body.hourly_cost === ''
        ? null
        : decimal(body.hourly_cost, 'hourly operating cost', 12, 2);
    if (
      Number(hours) > 24 ||
      !['Available', 'Maintenance', 'Out of service'].includes(body.status) ||
      typeof body.production_available !== 'boolean'
    )
      throw fail(400, 'Enter valid working hours and production availability');
    const record = await companyTransaction(req.site, async (client) => {
      if (
        !(
          await client.query(
            `SELECT 1 FROM ${schema}.machinery_equipment WHERE id=$1 FOR UPDATE`,
            [machineId]
          )
        ).rowCount
      )
        throw fail(404, 'Machine not found');
      const previous = (
        await client.query(
          `SELECT * FROM ${schema}.erp_machine_settings WHERE machine_id=$1`,
          [machineId]
        )
      ).rows[0];
      const { rows } = await client.query(
        `INSERT INTO ${schema}.erp_machine_settings(machine_id,machine_code,working_hours,shift_configuration,status,hourly_cost,maintenance_status,production_available)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(machine_id) DO UPDATE SET machine_code=excluded.machine_code,working_hours=excluded.working_hours,
      shift_configuration=excluded.shift_configuration,status=excluded.status,hourly_cost=excluded.hourly_cost,
      maintenance_status=excluded.maintenance_status,production_available=excluded.production_available RETURNING *`,
        [
          machineId,
          code,
          hours,
          shifts,
          body.status,
          cost,
          maintenance,
          body.production_available
        ]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        action: 'update',
        entity: 'machine_settings',
        reference: `${req.site.websiteId}/${machineId}`,
        previousValues: previous,
        updatedValues: rows[0],
        reason: 'Production fleet settings updated'
      });
      return rows[0];
    }).catch((error) => {
      if (error.code === '23505')
        throw fail(409, 'This internal machine code is already in use');
      throw error;
    });
    res.json(record);
  })
);

async function getJob(client, user, jobId, roles, lock = false) {
  const job = (
    await client.query(
      'SELECT * FROM erp_job_cards WHERE id=$1' + (lock ? ' FOR UPDATE' : ''),
      [jobId]
    )
  ).rows[0];
  if (!job) throw fail(404, 'Job card not found');
  await requireBranchRole(client, user, job.branch_id, roles);
  if (
    user.role === 'employee' &&
    job.operator_id !== user.id &&
    !(
      await client.query(
        `
    SELECT 1 FROM erp_branch_roles WHERE user_id=$1 AND branch_id=$2 AND role=ANY($3::text[])`,
        [
          user.id,
          job.branch_id,
          roles.filter((role) => role !== 'machine_operator')
        ]
      )
    ).rowCount
  )
    throw fail(403, 'This job card is assigned to another operator');
  return job;
}

router.get(
  '/jobs',
  route(async (req, res) => {
    const branchId = id(req.query.branchId);
    const jobs = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, readers);
      const userId = req.user.role === 'employee' ? req.user.id : null;
      return (
        await client.query(
          `SELECT j.*,o.order_number,d.drawing_number,d.revision,c.name AS component_name,
      coalesce((SELECT sum(p.produced_quantity) FROM erp_production_entries p WHERE p.job_id=j.id AND p.operation_number=cardinality(j.operations)),0) AS produced_quantity,
      coalesce((SELECT sum(i.accepted_quantity) FROM erp_final_inspections i WHERE i.job_id=j.id),0) AS accepted_quantity
      FROM erp_job_cards j JOIN erp_work_order_lines l ON l.id=j.work_order_line_id JOIN erp_work_orders o ON o.id=l.work_order_id
      JOIN erp_components c ON c.id=l.component_id JOIN erp_drawing_revisions d ON d.id=l.drawing_id
      WHERE j.branch_id=$1 AND ($2::integer IS NULL OR j.operator_id=$2 OR EXISTS (
        SELECT 1 FROM erp_branch_roles WHERE user_id=$2 AND branch_id=$1 AND role=ANY($3::text[]))) ORDER BY j.id DESC`,
          [
            branchId,
            userId,
            readers.filter((role) => role !== 'machine_operator')
          ]
        )
      ).rows;
    });
    res.json(jobs);
  })
);

router.get(
  '/jobs/:id',
  route(async (req, res) => {
    const jobId = id(req.params.id);
    const result = await companyTransaction(req.site, async (client) => {
      const job = await getJob(client, req.user, jobId, readers);
      const issues = (
        await client.query(
          'SELECT * FROM erp_job_material_issues WHERE job_id=$1 ORDER BY id',
          [jobId]
        )
      ).rows;
      const entries = (
        await client.query(
          'SELECT * FROM erp_production_entries WHERE job_id=$1 ORDER BY id',
          [jobId]
        )
      ).rows;
      const inspections = (
        await client.query(
          'SELECT * FROM erp_final_inspections WHERE job_id=$1 ORDER BY id',
          [jobId]
        )
      ).rows;
      const drawing = (await client.query(`SELECT d.specifications FROM erp_work_order_lines w
        JOIN erp_drawing_revisions d ON d.id=w.drawing_id WHERE w.id=$1`,[job.work_order_line_id])).rows[0];
      const processPlan = job.process_plan_id ? (await client.query(
        'SELECT id,revision,operations FROM erp_process_plans WHERE id=$1',[job.process_plan_id]
      )).rows[0] : null;
      const operationQuality = processPlan ? await readJobQuality(client,jobId) : null;
      return { job, issues, entries, inspections, drawing_specifications:drawing.specifications,
        process_plan:processPlan, operation_quality:operationQuality };
    });
    res.json(result);
  })
);

router.post(
  '/jobs',
  route(async (req, res) => {
    const body = req.body ?? {};
    const branchId = id(body.branch_id),
      lineId = id(body.work_order_line_id),
      batchId = id(body.material_batch_id);
    const machineId = id(body.machine_id),
      operatorId = id(body.operator_id);
    const planned = decimal(
      body.planned_quantity,
      'planned quantity',
      12,
      4,
      true
    );
    const start = date(body.planned_start, 'planned start date'),
      end = date(body.planned_end, 'planned end date');
    const shift = text(body.shift, 'shift', true, 80);
    const instructions = text(body.production_instructions,'production instructions',false,4000);
    const planId = body.process_plan_id ? id(body.process_plan_id) : null;
    if (end < start)
      throw fail(400, 'Planned end must be on or after the start date');
    if (!planId && (
      !Array.isArray(body.operations) ||
      !body.operations.length ||
      body.operations.length > 30
    ))
      throw fail(400, 'Enter between 1 and 30 operations');
    const customOperations = planId ? null : body.operations.map((operation) =>
      text(operation, 'operation name', true, 120)
    );

    const job = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, [...supervisors,'production_planner']);
      const line = (
        await client.query(
          `SELECT l.*,o.status,o.branch_id FROM erp_work_order_lines l JOIN erp_work_orders o ON o.id=l.work_order_id
      WHERE l.id=$1 AND o.branch_id=$2 AND o.status NOT IN ('Draft','Cancelled','Closed','Delivered') FOR UPDATE OF l`,
          [lineId, branchId]
        )
      ).rows[0];
      if (!line)
        throw fail(400, 'Choose an open work order line for this branch');
      const plan = planId ? (await client.query(`SELECT operations FROM erp_process_plans
        WHERE id=$1 AND component_id=$2 AND drawing_id=$3 AND effective_on<=$4`,[planId,line.component_id,line.drawing_id,start])).rows[0] : null;
      if (planId && !plan) throw fail(400,'Choose a process plan for the line drawing that is effective on the job start date');
      const operations = plan ? plan.operations.map((operation)=>operation.name) : customOperations;
      const enough = (
        await client.query(
          `SELECT coalesce(sum(planned_quantity),0)+$2::numeric <= $3::numeric AS fits
      FROM erp_job_cards WHERE work_order_line_id=$1`,
          [lineId, planned, line.ordered_quantity]
        )
      ).rows[0].fits;
      if (!enough)
        throw fail(
          409,
          'Planned quantity exceeds the remaining order quantity'
        );
      if (
        !(
          await client.query(
            `SELECT 1 FROM erp_material_batches b JOIN erp_material_inwards i ON i.id=b.inward_id
      WHERE b.id=$1 AND b.branch_id=$2 AND b.customer_id=$3 AND i.confirmed_at IS NOT NULL
      AND (i.work_order_id IS NULL OR i.work_order_id=$4)`,
            [batchId, branchId, line.customer_id, line.work_order_id]
          )
        ).rowCount
      ) {
        throw fail(
          400,
          'Choose a confirmed material batch for this customer, work order and branch'
        );
      }
      const machineSchema = websiteSchema(req.site.websiteId);
      const machine = (
        await client.query(
          `SELECT s.hourly_cost FROM ${machineSchema}.machinery_equipment m LEFT JOIN ${machineSchema}.erp_machine_settings s ON s.machine_id=m.id
      WHERE m.id=$1 AND coalesce(s.production_available,true) AND coalesce(s.status,'Available')='Available' FOR SHARE OF m`,
          [machineId]
        )
      ).rows[0];
      if (!machine)
        throw fail(
          400,
          'Choose an available machine from this website’s fleet'
        );
      if (
        !(
          await client.query(
            `SELECT 1 FROM admin_users u JOIN erp_branch_roles r ON r.user_id=u.id
      WHERE u.id=$1 AND u.role='employee' AND r.branch_id=$2 AND r.role='machine_operator'`,
            [operatorId, branchId]
          )
        ).rowCount
      )
        throw fail(400, 'Choose an operator assigned to this branch');
      const { rows } = await client.query(
        `WITH next_job AS (SELECT nextval(pg_get_serial_sequence('erp_job_cards','id')) AS id)
      INSERT INTO erp_job_cards(id,number,work_order_line_id,material_batch_id,branch_id,customer_id,planned_quantity,website_id,
        machine_id,operator_id,shift,operations,planned_start,planned_end,created_by,process_plan_id,production_instructions)
      OVERRIDING SYSTEM VALUE SELECT id,'JOB-' || id,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15 FROM next_job RETURNING *`,
        [
          lineId,
          batchId,
          branchId,
          line.customer_id,
          planned,
          req.site.websiteId,
          machineId,
          operatorId,
          shift,
          operations,
          start,
          end,
          req.user.id,
          planId,
          instructions
        ]
      );
      if (machine.hourly_cost != null)
        await client.query(
          'INSERT INTO erp_job_cost_rates(job_id,hourly_rate) VALUES($1,$2)',
          [rows[0].id, machine.hourly_cost]
        );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId,
        action: 'create',
        entity: 'job_card',
        reference: rows[0].id,
        updatedValues: rows[0],
        reason: 'Production planned'
      });
      return rows[0];
    });
    res.status(201).json(job);
  })
);

router.post(
  '/jobs/:id/costs',
  route(async (req, res) => {
    const jobId = id(req.params.id),
      body = req.body ?? {};
    const key = submissionId(body.request_id),
      category = body.category,
      expenseOn = date(body.expense_on, 'expense date');
    const amount = decimal(body.amount, 'processing cost', 12, 2, true),
      note = text(body.note, 'cost note', true, 4000);
    if (
      !['labour', 'tooling', 'overheads', 'other_processing'].includes(category)
    )
      throw fail(400, 'Choose a processing cost category');
    const record = await companyTransaction(req.site, async (client) => {
      const job = await getJob(
        client,
        req.user,
        jobId,
        ['accounts', 'management'],
        true
      );
      const { rows } = await client.query(
        `INSERT INTO erp_job_expenses(job_id,category,expense_on,amount,note,request_id,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(request_id) DO NOTHING RETURNING *`,
        [jobId, category, expenseOn, amount, note, key, req.user.id]
      );
      if (!rows.length) {
        const replay = (
          await client.query(
            'SELECT * FROM erp_job_expenses WHERE job_id=$1 AND request_id=$2',
            [jobId, key]
          )
        ).rows[0];
        if (!replay) throw fail(409, 'Duplicate processing cost submission');
        return replay;
      }
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId: job.branch_id,
        action: 'record_cost',
        entity: 'job_card',
        reference: jobId,
        updatedValues: rows[0],
        reason: note
      });
      return rows[0];
    });
    res.status(201).json(record);
  })
);

router.post(
  '/jobs/:id/issue',
  route(async (req, res) => {
    const jobId = id(req.params.id),
      body = req.body ?? {};
    const key = submissionId(body.request_id);
    const quantity = decimal(body.quantity, 'issue quantity', 12, 4, true);
    const weight = decimal(body.weight || '0', 'issue weight', 12, 4);
    const issueDate = body.issued_on
      ? date(body.issued_on, 'issue date')
      : null;
    const issue = await companyTransaction(req.site, async (client) => {
      const job = await getJob(
        client,
        req.user,
        jobId,
        ['stores', 'management'],
        true
      );
      const replay = (
        await client.query(
          'SELECT * FROM erp_job_material_issues WHERE job_id=$1 AND request_id=$2',
          [jobId, key]
        )
      ).rows[0];
      if (replay) return replay;
      await client.query(
        'SELECT id FROM erp_material_batches WHERE id=$1 FOR UPDATE',
        [job.material_batch_id]
      );
      const { fits } = (
        await client.query(
          `SELECT coalesce(sum(quantity_delta),0)>=$2::numeric AND coalesce(sum(weight_delta),0)>=$3::numeric AS fits
      FROM erp_stock_ledger WHERE batch_id=$1 AND account='raw'`,
          [job.material_batch_id, quantity, weight]
        )
      ).rows[0];
      if (!fits)
        throw fail(409, 'The issue exceeds available customer material stock');
      const { rows } = await client.query(
        `INSERT INTO erp_job_material_issues(job_id,request_id,quantity,weight,created_by)
      VALUES($1,$2,$3,$4,$5) RETURNING *`,
        [jobId, key, quantity, weight, req.user.id]
      );
      await client.query(
        `INSERT INTO erp_stock_ledger(branch_id,customer_id,batch_id,account,event,source_id,quantity_delta,weight_delta,posted_by,job_id,movement_on)
      VALUES($1,$2,$3,'raw','job_issue',$4,-($5::numeric),-($6::numeric),$7,$8,coalesce($9::date,CURRENT_DATE)),
            ($1,$2,$3,'wip','job_issue',$4,$5,$6,$7,$8,coalesce($9::date,CURRENT_DATE))`,
        [
          job.branch_id,
          job.customer_id,
          job.material_batch_id,
          rows[0].id,
          quantity,
          weight,
          req.user.id,
          jobId,
          issueDate
        ]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId: job.branch_id,
        action: 'issue',
        entity: 'job_card',
        reference: jobId,
        updatedValues: rows[0],
        reason: 'Customer material issued to production'
      });
      return rows[0];
    });
    res.status(201).json(issue);
  })
);

router.post(
  '/jobs/:id/entries',
  route(async (req, res) => {
    const jobId = id(req.params.id),
      body = req.body ?? {};
    const key = submissionId(body.request_id),
      operation = id(body.operation_number);
    const productionDate = date(body.production_on, 'production date');
    const input = decimal(body.input_quantity, 'input quantity', 12, 4, true);
    const produced = decimal(
      body.produced_quantity,
      'produced quantity',
      12,
      4
    );
    const times = ['running_hours', 'setup_hours', 'downtime_hours'].map(
      (field) => decimal(body[field] || '0', field.replaceAll('_', ' '), 3, 4)
    );
    const start=shopTime(body.started_at,'operation start time'),finish=shopTime(body.finished_at,'operation end time');
    if (!!start!==!!finish || (start && finish<start)) throw fail(400,'Enter both operation times and an end at or after the start');
    const accepted=body.accepted_quantity==null || body.accepted_quantity==='' ? null : decimal(body.accepted_quantity,'operation accepted quantity',12,4);
    const dispositions=['rejected_quantity','rework_quantity','scrap_quantity'].map((field)=>decimal(body[field] || '0',field.replaceAll('_',' '),12,4));
    const notes = [
      text(body.downtime_reason, 'downtime reason', false),
      text(body.remarks, 'remarks', false, 4000)
    ];
    if (times.reduce((sum, value) => sum + Number(value), 0) > 24)
      throw fail(400, 'Enter no more than 24 total hours per entry');
    const entry = await companyTransaction(req.site, async (client) => {
      const job = await getJob(
        client,
        req.user,
        jobId,
        [...supervisors, 'machine_operator'],
        true
      );
      const replay = (
        await client.query(
          'SELECT * FROM erp_production_entries WHERE job_id=$1 AND request_id=$2',
          [jobId, key]
        )
      ).rows[0];
      if (replay) return replay;
      if (operation > job.operations.length)
        throw fail(400, 'Choose an operation on this job card');
      const setting = job.process_plan_id ? (await latestSetting(client,jobId,operation)).rows[0] : null;
      if (job.process_plan_id) {
        if (!setting?.first_passed_at) throw fail(409,'Approve first-setting inspection before posting production');
        if (setting.hold_kind) throw fail(409,'Release the operation quality hold before posting production');
        if (setting.paused_at) throw fail(409,'Resume the machine setting before posting production');
        if (setting.overdue) throw fail(409,'Post the overdue in-process inspection before continuing');
      }
      if (
        !(
          await client.query(
            'SELECT 1 FROM erp_job_material_issues WHERE job_id=$1 LIMIT 1',
            [jobId]
          )
        ).rowCount
      )
        throw fail(409, 'Issue customer material before posting production');
      const { fits } = (
        await client.query(
          `SELECT $4::numeric <= $3::numeric AND
      coalesce(sum(input_quantity) FILTER (WHERE operation_number=$2),0)+$3::numeric <=
      CASE WHEN $2=1 THEN $5::numeric ELSE coalesce(sum(coalesce(e.accepted_quantity,e.produced_quantity)) FILTER (WHERE e.operation_number=$2-1
        AND (NOT $6::boolean OR (s.hold_kind IS NULL AND (s.interval_minutes=0 OR e.id<=s.cleared_entry_id)))),0) END AS fits
      FROM erp_production_entries e LEFT JOIN erp_operation_settings s ON s.id=e.setting_id WHERE e.job_id=$1`,
          [jobId, operation, input, produced, job.planned_quantity, !!job.process_plan_id]
        )
      ).rows[0];
      if (!fits)
        throw fail(
          409,
          'This entry exceeds the available or quality-cleared input for the selected operation'
        );
      const { rows } = await client.query(
        `INSERT INTO erp_production_entries(job_id,request_id,production_on,operation_number,input_quantity,
      produced_quantity,running_hours,setup_hours,downtime_hours,downtime_reason,remarks,created_by,setting_id,
      started_at,finished_at,shift,accepted_quantity,rejected_quantity,rework_quantity,scrap_quantity)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,coalesce($17::numeric,$6::numeric-$18::numeric-$19::numeric),$18,$19,$20) RETURNING *`,
        [
          jobId,
          key,
          productionDate,
          operation,
          input,
          produced,
          ...times,
          ...notes,
          req.user.id,
          setting?.id ?? null,start,finish,setting?.shift || job.shift,accepted,...dispositions
        ]
      );
      if (setting?.interval_minutes && !setting.next_due_at) await client.query(
        "UPDATE erp_operation_settings SET next_due_at=now()+interval_minutes*interval '1 minute' WHERE id=$1",[setting.id]);
      await client.query(
        `UPDATE erp_work_orders SET status='In Production' WHERE id=(SELECT work_order_id FROM erp_work_order_lines WHERE id=$1)
      AND status IN ('Confirmed','Awaiting Material','Material Received')`,
        [job.work_order_line_id]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId: job.branch_id,
        action: 'produce',
        entity: 'job_card',
        reference: jobId,
        updatedValues: rows[0],
        reason: 'Production entry posted'
      });
      return rows[0];
    }).catch((error)=>{
      if(error.code==='23514') throw fail(400,'Accepted, rejected and rework quantities must equal the operation output');
      throw error;
    });
    res.status(201).json(entry);
  })
);

router.post(
  '/jobs/:id/final-inspections',
  route(async (req, res) => {
    const jobId = id(req.params.id),
      body = req.body ?? {};
    const key = submissionId(body.request_id),
      inspected = date(body.inspected_on, 'inspection date');
    const quantities = [
      'accepted_quantity',
      'rejected_quantity',
      'rework_quantity',
      'consumed_quantity'
    ].map((field, index) =>
      decimal(
        body[field] || '0',
        field.replaceAll('_', ' '),
        12,
        4,
        index === 3
      )
    );
    const weights = [
      'accepted_weight',
      'rejected_weight',
      'rework_weight',
      'scrap_weight'
    ].map((field) =>
      decimal(body[field] || '0', field.replaceAll('_', ' '), 12, 4)
    );
    const reason = text(
      body.rejection_reason,
      'rejection reason',
      +quantities[1] > 0 || +quantities[2] > 0,
      4000
    );
    const measurements = readMeasurements(body.measurements);
    const inspectionMethod=body.inspection_method || null;
    if (inspectionMethod && !['full','sampling','visual','dimensional','customer'].includes(inspectionMethod))
      throw fail(400,'Choose a final inspection method');
    const sampleCount=inspectionMethod ? id(body.sample_quantity) : null;
    if (sampleCount>500) throw fail(400,'Use inspection lots of up to 500 recorded samples');
    const samples=inspectionMethod ? readCharacteristics(body.characteristics,sampleCount) : [];
    const exception=text(body.calibration_exception,'calibration exception',false,4000);
    const inspection = await companyTransaction(req.site, async (client) => {
      const job = await getJob(
        client,
        req.user,
        jobId,
        inspectionRoles,
        true
      );
      const replay = (
        await client.query(
          'SELECT * FROM erp_final_inspections WHERE job_id=$1 AND request_id=$2',
          [jobId, key]
        )
      ).rows[0];
      if (replay) return replay;
      if (job.operator_id===req.user.id) throw fail(403,'The assigned operator cannot approve final inspection');
      if (job.process_plan_id && (await operationHold(client,jobId)).rowCount)
        throw fail(409,'Release all operation quality holds before posting final inspection');
      const trace=(await client.query(`SELECT d.specifications,d.drawing_number,d.revision,c.customer_name,
        o.customer_reference,l.line_number,p.name AS component_name,b.batch_number
        FROM erp_work_order_lines l JOIN erp_work_orders o ON o.id=l.work_order_id
        JOIN billing_customers c ON c.id=l.customer_id JOIN erp_drawing_revisions d ON d.id=l.drawing_id
        JOIN erp_components p ON p.id=l.component_id JOIN erp_material_batches b ON b.id=$2 WHERE l.id=$1`,
        [job.work_order_line_id,job.material_batch_id])).rows[0];
      const policy=trace.specifications.final_inspection_method;
      const fullCharacteristics=(trace.specifications.full_inspection_characteristics || '').split('\n').map((label)=>label.trim().toLowerCase()).filter(Boolean);
      if ((job.process_plan_id || policy || fullCharacteristics.length) && !inspectionMethod) throw fail(400,'Record a final inspection method and sample results');
      if (policy && policy!==inspectionMethod) throw fail(400,'Use the final inspection method specified on the drawing revision');
      if (inspectionMethod) {
        const lot=quantities.slice(0,3).reduce((sum,quantity)=>sum+Number(quantity),0);
        if (sampleCount>lot || ((inspectionMethod==='full' || fullCharacteristics.length) && sampleCount!==lot))
          throw fail(400,'Record results for the required sample or every piece in the disposition lot');
        if (fullCharacteristics.some((name)=>new Set(samples.filter((row)=>row.parameter.toLowerCase()===name).map((row)=>row.sample)).size!==sampleCount))
          throw fail(400,'Record each required 100% characteristic for every piece');
        if (inspectionMethod==='visual' && samples.some((row)=>row.type!=='visual')) throw fail(400,'Use manual results for visual inspection');
        if (inspectionMethod==='dimensional' && samples.some((row)=>row.type!=='dimensional')) throw fail(400,'Record dimensional results for each sample');
        const failedPieces=new Set(samples.filter((item)=>!item.passed).map((item)=>item.sample)).size;
        if (failedPieces>Number(quantities[1])+Number(quantities[2])) throw fail(409,'Dispose every failed sample as rejected or rework');
        if (exception) await requireBranchRole(client,req.user,job.branch_id,['management','quality_manager']);
        await validateInstrumentCalibration(client,req.user,job,samples,exception,inspected);
      }
      const { fits } = (
        await client.query(
          `WITH output AS (SELECT coalesce(sum(coalesce(e.accepted_quantity,e.produced_quantity)),0) AS quantity FROM erp_production_entries e
      LEFT JOIN erp_operation_settings s ON s.id=e.setting_id WHERE e.job_id=$1 AND e.operation_number=$2
        AND (NOT $11::boolean OR s.interval_minutes=0 OR e.id<=s.cleared_entry_id)), inspected AS (SELECT coalesce(sum(accepted_quantity+rejected_quantity+rework_quantity),0) AS quantity
      FROM erp_final_inspections WHERE job_id=$1), wip AS (SELECT coalesce(sum(quantity_delta),0) AS quantity,coalesce(sum(weight_delta),0) AS weight
      FROM erp_stock_ledger WHERE job_id=$1 AND account='wip')
      SELECT $3::numeric+$4::numeric+$5::numeric>0 AND inspected.quantity+$3::numeric+$4::numeric+$5::numeric<=output.quantity
        AND wip.quantity >= $6::numeric AND wip.weight >= $7::numeric+$8::numeric+$9::numeric+$10::numeric AS fits FROM output,inspected,wip`,
          [jobId, job.operations.length, ...quantities, ...weights, !!job.process_plan_id]
        )
      ).rows[0];
      if (!fits)
        throw fail(
          409,
          'Inspection quantities or weights exceed completed production or issued stock'
        );
      const { rows } = await client.query(
        `INSERT INTO erp_final_inspections(job_id,request_id,inspected_on,accepted_quantity,rejected_quantity,
      rework_quantity,consumed_quantity,accepted_weight,rejected_weight,rework_weight,scrap_weight,rejection_reason,inspector_id,measurements,
      inspection_method,sample_quantity,sample_results,calibration_exception)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
        [
          jobId,
          key,
          inspected,
          ...quantities,
          ...weights,
          reason,
          req.user.id,
          JSON.stringify(measurements),inspectionMethod,sampleCount,JSON.stringify(samples),inspectionMethod?exception:''
        ]
      );
      const row = rows[0];
      const { drawing_number,revision,customer_name }=trace;
      const unit=trace.specifications.unit;
      await client.query(
        `INSERT INTO erp_stock_ledger(branch_id,customer_id,batch_id,account,event,source_id,quantity_delta,weight_delta,posted_by,job_id,unit,movement_on)
      SELECT $1,$2,$3,v.account,'final_inspection',i.id,v.quantity,v.weight,$5,$6,v.unit,i.inspected_on FROM erp_final_inspections i CROSS JOIN LATERAL
      (VALUES ('wip',-i.consumed_quantity,-(i.accepted_weight+i.rejected_weight+i.rework_weight+i.scrap_weight),NULL::text),
              ('finished',i.accepted_quantity,i.accepted_weight,$7::text),('rejected',i.rejected_quantity,i.rejected_weight,$7::text),
              ('rework',i.rework_quantity,i.rework_weight,$7::text),('scrap',0::numeric,i.scrap_weight,'kg')) v(account,quantity,weight,unit)
      WHERE i.id=$4 AND (v.quantity<>0 OR v.weight<>0)`,
        [
          job.branch_id,
          job.customer_id,
          job.material_batch_id,
          row.id,
          req.user.id,
          jobId,
          unit
        ]
      );
      await client.query(
        `UPDATE erp_work_orders SET status=CASE WHEN $2::numeric>0 OR status='Ready for Dispatch' THEN 'Ready for Dispatch' ELSE 'Quality Inspection' END
      WHERE id=(SELECT work_order_id FROM erp_work_order_lines WHERE id=$1) AND status IN ('In Production','Quality Inspection','Ready for Dispatch')`,
        [job.work_order_line_id, row.accepted_quantity]
      );
      const document = (
        await client.query(
          `INSERT INTO business_documents(kind,title,recipient,body,branch_id) VALUES('Inspection report',$1,$2,$3,$4) RETURNING id`,
          [
            `FINAL-QC-${row.id}`,
            customer_name,
            [
              `${job.number} · ${drawing_number} Rev ${revision} · ${inspected}`,
              `PO ${trace.customer_reference} · Line ${trace.line_number ?? job.work_order_line_id} · ${trace.component_name} · Batch ${trace.batch_number ?? job.material_batch_id}`,
              `Inspector ${req.user.full_name || req.user.username}`,
              inspectionMethod && `Method ${inspectionMethod==='full'?'100%':inspectionMethod} · ${sampleCount} samples recorded`,
              `${row.accepted_quantity} accepted · ${row.rejected_quantity} rejected · ${row.rework_quantity} rework`,
              ...measurementText(measurements),
              ...samples.map((item)=>`Sample ${item.sample} · ${item.parameter} · ${item.type==='dimensional'?`Nominal ${item.nominal} · Limits ${item.lower} to ${item.upper} · Actual ${item.actual} · ${item.instrument_number} · `:''}${item.passed?'PASS':'FAIL'}`),
              inspectionMethod && exception && `Authorized calibration exception: ${exception}`,
              reason
            ]
              .filter(Boolean)
              .join('\n\n'),
            job.branch_id
          ]
        )
      ).rows[0];
      await client.query(
        'UPDATE erp_final_inspections SET report_id=$2 WHERE id=$1',
        [row.id, document.id]
      );
      const result = { ...row, report_id: document.id };
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId: job.branch_id,
        action: 'inspect',
        entity: 'job_card',
        reference: jobId,
        updatedValues: result,
        reason: 'Final quality inspection posted'
      });
      return result;
    }).catch((error) => {
      if (error.code === '23514')
        throw fail(
          400,
          'Inspection disposition quantities and weights must agree'
        );
      throw error;
    });
    res.status(201).json(inspection);
  })
);

export default router;
