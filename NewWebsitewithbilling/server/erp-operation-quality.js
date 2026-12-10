import { recordErpAudit, requireBranchRole } from './erp-access.js';
import { id, submissionId, text } from './erp-input.js';
import { fail, route, websiteSchema } from './platform.js';
import { renderBusinessDocument } from './routes/documents.js';

export function latestSetting(client, jobId, sequence) {
  return client.query(
    `SELECT *,next_due_at<=now() AS overdue FROM erp_operation_settings
    WHERE job_id=$1 AND operation_sequence=$2 ORDER BY setting_number DESC LIMIT 1`,
    [jobId, sequence]
  );
}

export function operationHold(client, jobId) {
  return client.query(
    `SELECT 1 FROM (SELECT DISTINCT ON (operation_sequence) hold_kind
    FROM erp_operation_settings WHERE job_id=$1 ORDER BY operation_sequence,setting_number DESC) latest
    WHERE hold_kind IS NOT NULL LIMIT 1`,
    [jobId]
  );
}

export async function readJobQuality(client, jobId) {
  const { rows: settings } = await client.query(
    `SELECT s.*,s.next_due_at<=now() AS overdue
    FROM erp_operation_settings s WHERE job_id=$1 ORDER BY operation_sequence,setting_number DESC`,
    [jobId]
  );
  const { rows: inspections } = await client.query(
    `SELECT i.* FROM erp_operation_inspections i
    JOIN erp_operation_settings s ON s.id=i.setting_id WHERE s.job_id=$1 ORDER BY i.id DESC`,
    [jobId]
  );
  return { settings, inspections };
}

export function readCharacteristics(input, sampleCount) {
  if (!Array.isArray(input) || !input.length || input.length > 500)
    throw fail(400, 'Enter between 1 and 500 sample characteristics');
  const characteristics = input.map((row) => {
    const sample = id(row?.sample);
    if (sample > sampleCount)
      throw fail(400, 'Sample number exceeds the inspection sample quantity');
    const parameter = text(
      row.parameter,
      'inspection characteristic',
      true,
      150
    );
    const instrument = text(row.instrument, 'measuring instrument', false, 150);
    const instrument_number = text(
      row.instrument_number,
      'instrument number',
      false,
      150
    );
    if (row.type === 'visual') {
      if (!['pass', 'fail'].includes(row.result))
        throw fail(400, 'Choose a result for the visual inspection');
      return {
        sample,
        parameter,
        type: 'visual',
        instrument,
        instrument_number,
        passed: row.result === 'pass'
      };
    }
    const values = [
      'nominal',
      'lower_tolerance',
      'upper_tolerance',
      'actual'
    ].map((key) => {
      const value = String(row[key] ?? '');
      if (!/^-?\d{1,10}(?:\.\d{1,6})?$/.test(value))
        throw fail(400, `Enter a valid ${key.replaceAll('_', ' ')}`);
      return value;
    });
    const [nominal, lower, upper, actual] = values;
    if (+lower > +upper)
      throw fail(400, 'Lower limit must be at or below upper limit');
    if (!instrument || !instrument_number)
      throw fail(
        400,
        'Enter the instrument and identification number for dimensional results'
      );
    return {
      sample,
      parameter,
      type: 'dimensional',
      instrument,
      instrument_number,
      nominal,
      lower,
      upper,
      actual,
      passed: +actual >= +lower && +actual <= +upper
    };
  });
  if (new Set(characteristics.map((row) => row.sample)).size !== sampleCount)
    throw fail(400, 'Record at least one characteristic for each sample');
  return characteristics;
}

export async function validateInstrumentCalibration(
  client,
  user,
  job,
  measurements,
  exception,
  onDate = null
) {
  const numbers = [
    ...new Set(
      measurements
        .filter((row) => row.type === 'dimensional')
        .map((row) => row.instrument_number.toUpperCase())
    )
  ].sort();
  if (!numbers.length) return;
  const { rows } = await client.query(
    `SELECT upper(instrument_number) AS number,active,
      EXISTS(SELECT 1 FROM (SELECT c.passed,c.due_on FROM erp_calibrations c
        WHERE c.instrument_id=i.id AND c.calibrated_on<=coalesce($2::date,(now() AT TIME ZONE 'Asia/Kolkata')::date)
        ORDER BY c.calibrated_on DESC LIMIT 1) latest
        WHERE latest.passed AND latest.due_on>=coalesce($2::date,(now() AT TIME ZONE 'Asia/Kolkata')::date)) AS current_calibration
    FROM erp_instruments i WHERE upper(instrument_number)=ANY($1::text[]) ORDER BY i.id FOR SHARE OF i`,
    [numbers, onDate]
  );
  const invalid = numbers.filter(
    (number) =>
      !rows.some(
        (row) => row.number === number && row.active && row.current_calibration
      )
  );
  if (!invalid.length) return;
  if (!exception)
    throw fail(
      409,
      `Current calibration is required for instrument ${invalid.join(', ')}`
    );
  await requireBranchRole(client, user, job.branch_id, [
    'management',
    'quality_manager'
  ]);
}

export function mountOperationQuality(
  router,
  { getJob, supervisors, inspectors, readers, companyTransaction }
) {
  const productionRoles = [...supervisors, 'machine_operator'];
  const base = '/jobs/:id/operation-settings/:operation';

  router.get(
    '/jobs/:id/operation-inspection-reports/:inspection',
    route(async (req, res) => {
      const jobId = id(req.params.id),
        inspectionId = id(req.params.inspection);
      const reportId = await companyTransaction(req.site, async (client) => {
        await getJob(client, req.user, jobId, readers);
        const row = (
          await client.query(
            `SELECT i.report_id FROM erp_operation_inspections i
        JOIN erp_operation_settings s ON s.id=i.setting_id WHERE i.id=$1 AND s.job_id=$2`,
            [inspectionId, jobId]
          )
        ).rows[0];
        if (!row) throw fail(404, 'Inspection report not found for this job');
        return row.report_id;
      });
      res.json({ html: await renderBusinessDocument(req.site, reportId) });
    })
  );

  router.post(
    base,
    route(async (req, res) => {
      const jobId = id(req.params.id),
        sequence = id(req.params.operation),
        key = submissionId(req.body?.request_id);
      const notes = text(req.body?.notes, 'setup notes', false, 4000);
      const requestedShift = text(req.body?.shift, 'shift', false, 80);
      const setting = await companyTransaction(req.site, async (client) => {
        const job = await getJob(
          client,
          req.user,
          jobId,
          productionRoles,
          true
        );
        const replay = (
          await client.query(
            'SELECT * FROM erp_operation_settings WHERE job_id=$1 AND request_id=$2',
            [jobId, key]
          )
        ).rows[0];
        if (replay) {
          if (replay.operation_sequence !== sequence)
            throw fail(
              409,
              'The setup submission already belongs to another operation'
            );
          return replay;
        }
        if (!job.process_plan_id || sequence > job.operations.length)
          throw fail(400, 'Choose an operation on a job with a process plan');
        const operations = (
          await client.query(
            'SELECT operations FROM erp_process_plans WHERE id=$1',
            [job.process_plan_id]
          )
        ).rows[0].operations;
        const previous = (await latestSetting(client, jobId, sequence)).rows[0];
        if (previous?.hold_kind === 'in_process')
          throw fail(
            409,
            'Release the in-process quality hold before another setting'
          );
        if (
          previous?.interval_minutes > 0 &&
          (
            await client.query(
              'SELECT 1 FROM erp_production_entries WHERE setting_id=$1 AND id>coalesce($2,0) LIMIT 1',
              [previous.id, previous.cleared_entry_id]
            )
          ).rowCount
        )
          throw fail(
            409,
            'Inspect the remaining output before starting another setting'
          );
        const operation = operations[sequence - 1];
        const { rows } = await client.query(
          `INSERT INTO erp_operation_settings(job_id,operation_sequence,setting_number,request_id,
        interval_minutes,sampling_quantity,shift,notes,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [
            jobId,
            sequence,
            (previous?.setting_number ?? 0) + 1,
            key,
            operation.inspection_interval_minutes,
            operation.sampling_quantity,
            requestedShift || job.shift,
            notes,
            req.user.id
          ]
        );
        await recordErpAudit(client, {
          actorId: req.user.id,
          branchId: job.branch_id,
          action: 'new_setting',
          entity: 'job_card',
          reference: jobId,
          updatedValues: rows[0],
          reason: 'New machine setting requires first inspection'
        });
        return rows[0];
      });
      res.status(201).json(setting);
    })
  );

  router.post(
    `${base}/inspections`,
    route(async (req, res) => {
      const jobId = id(req.params.id),
        sequence = id(req.params.operation);
      const body = req.body ?? {},
        settingId = id(body.setting_id),
        key = submissionId(body.request_id);
      const kind = body.kind,
        sampleCount = id(body.sample_quantity);
      if (!['first_setting', 'in_process'].includes(kind) || sampleCount > 500)
        throw fail(400, 'Choose a valid inspection and sample quantity');
      const measurements = readCharacteristics(
        body.characteristics,
        sampleCount
      );
      const passed = measurements.every((row) => row.passed);
      const notes = text(body.notes, 'inspection remarks', !passed, 4000);
      const exception = text(
        body.calibration_exception,
        'calibration exception',
        false,
        4000
      );
      const result = await companyTransaction(req.site, async (client) => {
        const job = await getJob(client, req.user, jobId, inspectors, true);
        if (job.operator_id === req.user.id)
          throw fail(
            403,
            'The assigned operator cannot approve this inspection'
          );
        const replay = (
          await client.query(
            'SELECT * FROM erp_operation_inspections WHERE request_id=$1',
            [key]
          )
        ).rows[0];
        const setting = (await latestSetting(client, jobId, sequence)).rows[0];
        if (replay) {
          if (
            replay.setting_id !== settingId ||
            setting?.id !== settingId ||
            replay.kind !== kind
          )
            throw fail(409, 'Duplicate inspection submission');
          return replay;
        }
        if (!setting || setting.id !== settingId)
          throw fail(409, 'The operation has a different active setting');
        if (passed) {
          if (exception)
            await requireBranchRole(client, req.user, job.branch_id, [
              'management',
              'quality_manager'
            ]);
          await validateInstrumentCalibration(
            client,
            req.user,
            job,
            measurements,
            exception
          );
        }
        if (kind === 'first_setting' && setting.first_passed_at)
          throw fail(409, 'This setting already passed first inspection');
        if (
          kind === 'in_process' &&
          (!setting.first_passed_at ||
            !setting.interval_minutes ||
            sampleCount < setting.sampling_quantity)
        )
          throw fail(
            400,
            'Approve the first setting and inspect the required sample quantity'
          );
        const before = (
          await client.query(
            `SELECT max(id) AS last_entry,coalesce(sum(produced_quantity) FILTER (WHERE id>coalesce($2,0)),0) AS affected
        FROM erp_production_entries WHERE setting_id=$1`,
            [settingId, setting.cleared_entry_id]
          )
        ).rows[0];
        if (kind === 'in_process' && !before.last_entry)
          throw fail(409, 'Record production before an in-process inspection');
        const trace = (
          await client.query(
            `SELECT o.customer_reference,l.line_number,c.customer_name,p.name,d.drawing_number,d.revision,
        r.operations->($5::int-1)->>'number' AS operation_code,
        operator.full_name AS operator_name,m.machine_name
        FROM erp_work_order_lines l JOIN erp_work_orders o ON o.id=l.work_order_id
        JOIN billing_customers c ON c.id=l.customer_id JOIN erp_components p ON p.id=l.component_id
        JOIN erp_drawing_revisions d ON d.id=l.drawing_id JOIN admin_users operator ON operator.id=$2
        JOIN erp_process_plans r ON r.id=$4
        LEFT JOIN ${websiteSchema(job.website_id)}.machinery_equipment m ON m.id=$3
        WHERE l.id=$1`,
            [
              job.work_order_line_id,
              job.operator_id,
              job.machine_id,
              job.process_plan_id,
              sequence
            ]
          )
        ).rows[0];
        const title = `${kind === 'first_setting' ? 'First setting' : 'In-process'} inspection · ${job.number} · Setting ${setting.setting_number}`;
        const report = (
          await client.query(
            `INSERT INTO business_documents(kind,title,recipient,body,branch_id)
        VALUES('Inspection report',$1,$2,$3,$4) RETURNING id`,
            [
              title,
              trace.customer_name,
              [
                `PO ${trace.customer_reference} · Line ${trace.line_number ?? job.work_order_line_id}`,
                `${trace.name} · Drawing ${trace.drawing_number} Rev ${trace.revision}`,
                `Operation ${trace.operation_code} ${job.operations[sequence - 1]} · Machine ${trace.machine_name || job.machine_id} · Operator ${trace.operator_name || job.operator_id}`,
                `Shift ${setting.shift} · Inspector ${req.user.full_name || req.user.username} · ${new Date().toISOString()}`,
                `Result ${passed ? 'PASS' : 'FAIL'} · Samples ${sampleCount}`,
                ...measurements.map(
                  (row) =>
                    `Sample ${row.sample} · ${row.parameter} · ${row.type === 'dimensional' ? `Nominal ${row.nominal} · Limits ${row.lower} to ${row.upper} · Actual ${row.actual} · ${row.instrument} ${row.instrument_number} · ` : ''}${row.passed ? 'PASS' : 'FAIL'}`
                ),
                passed &&
                  exception &&
                  `Authorized calibration exception: ${exception}`,
                notes
              ]
                .filter(Boolean)
                .join('\n'),
              job.branch_id
            ]
          )
        ).rows[0];
        const { rows } = await client.query(
          `INSERT INTO erp_operation_inspections(setting_id,request_id,kind,sample_quantity,
        characteristics,passed,affected_quantity,notes,report_id,inspected_by,calibration_exception)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
          [
            settingId,
            key,
            kind,
            sampleCount,
            JSON.stringify(measurements),
            passed,
            passed ? 0 : before.affected,
            notes,
            report.id,
            req.user.id,
            passed ? exception : ''
          ]
        );
        if (!passed)
          await client.query(
            'UPDATE erp_operation_settings SET hold_kind=$2,hold_at=now() WHERE id=$1',
            [settingId, kind]
          );
        else if (kind === 'first_setting')
          await client.query(
            'UPDATE erp_operation_settings SET first_passed_at=now(),hold_kind=NULL,hold_at=NULL WHERE id=$1',
            [settingId]
          );
        else
          await client.query(
            `UPDATE erp_operation_settings SET cleared_entry_id=$2,
        next_due_at=now()+interval_minutes*interval '1 minute',paused_at=CASE WHEN paused_at IS NULL THEN NULL ELSE now() END WHERE id=$1`,
            [settingId, before.last_entry]
          );
        await recordErpAudit(client, {
          actorId: req.user.id,
          branchId: job.branch_id,
          action: passed ? 'approve' : 'reject',
          entity: 'operation_inspection',
          reference: rows[0].id,
          updatedValues: rows[0],
          reason: notes || 'Operation inspection passed'
        });
        return rows[0];
      });
      res.status(201).json(result);
    })
  );

  router.post(
    `${base}/state`,
    route(async (req, res) => {
      const jobId = id(req.params.id),
        sequence = id(req.params.operation),
        settingId = id(req.body?.setting_id);
      const action = req.body?.action;
      if (!['pause', 'resume', 'release'].includes(action))
        throw fail(400, 'Choose a supported setting action');
      const notes = text(req.body?.notes, 'action reason', true, 4000);
      const result = await companyTransaction(req.site, async (client) => {
        const job = await getJob(
          client,
          req.user,
          jobId,
          action === 'release' ? inspectors : productionRoles,
          true
        );
        const setting = (await latestSetting(client, jobId, sequence)).rows[0];
        if (!setting || setting.id !== settingId)
          throw fail(409, 'The operation has a different active setting');
        let sql;
        if (action === 'pause' && !setting.paused_at) sql = 'paused_at=now()';
        if (action === 'resume' && setting.paused_at)
          sql = 'next_due_at=next_due_at+(now()-paused_at),paused_at=NULL';
        if (action === 'release' && setting.hold_kind === 'in_process') {
          if (job.operator_id === req.user.id)
            throw fail(403, 'The assigned operator cannot release this hold');
          if (
            !(
              await client.query(
                `SELECT 1 FROM erp_operation_inspections i JOIN erp_operation_settings s ON s.id=i.setting_id
          WHERE i.setting_id=$1 AND i.kind='in_process' AND i.passed AND i.inspected_at>s.hold_at`,
                [settingId]
              )
            ).rowCount
          )
            throw fail(
              409,
              'Record a passing reinspection before releasing the quality hold'
            );
          sql = 'hold_kind=NULL,hold_at=NULL';
        }
        if (!sql)
          throw fail(409, 'The current setting does not allow this action');
        const { rows } = await client.query(
          `UPDATE erp_operation_settings SET ${sql} WHERE id=$1 RETURNING *`,
          [settingId]
        );
        await recordErpAudit(client, {
          actorId: req.user.id,
          branchId: job.branch_id,
          action,
          entity: 'operation_setting',
          reference: settingId,
          previousValues: setting,
          updatedValues: rows[0],
          reason: notes
        });
        return rows[0];
      });
      res.json(result);
    })
  );
}
