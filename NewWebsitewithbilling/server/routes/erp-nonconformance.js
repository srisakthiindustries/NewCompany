import express from 'express';
import { authenticateUser } from '../session.js';
import {
  companyTransaction,
  requireBranchRole,
  recordErpAudit
} from '../erp-access.js';
import { decimal, id, text } from '../erp-input.js';
import { fail, route } from '../platform.js';

const router = express.Router();
const origins = [
  'Internal rejection',
  'Customer rejection',
  'Rework',
  'Scrap',
  'Customer return'
];
const statuses = ['Open', 'In review', 'Closed'];
const roles = ['quality_inspector', 'quality_manager', 'management'];
const detailFields = [
  'root_cause',
  'corrective_action',
  'preventive_action',
  'rework_instructions',
  'reinspection_results',
  'final_disposition'
];
router.use(authenticateUser);

router.get(
  '/',
  route(async (req, res) => {
    const branch = id(req.query.branchId);
    const status = req.query.status || '';
    if (status && !statuses.includes(status))
      throw fail(400, 'Choose a valid case status');
    const data = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branch, roles);
      const { rows } = await client.query(
        `SELECT n.*,j.number AS job_number,j.machine_id,j.operations[n.operation_sequence] AS operation,
      c.name AS component_name,b.customer_name,u.full_name AS responsible_name
      FROM erp_nonconformances n JOIN erp_job_cards j ON j.id=n.job_id
      JOIN erp_work_order_lines l ON l.id=j.work_order_line_id JOIN erp_components c ON c.id=l.component_id
      JOIN billing_customers b ON b.id=j.customer_id LEFT JOIN admin_users u ON u.id=n.responsible_id
      WHERE j.branch_id=$1 AND ($2='' OR n.status=$2) ORDER BY n.id DESC`,
        [branch, status]
      );
      return { records: rows, origins, statuses };
    });
    res.json(data);
  })
);

router.post(
  '/',
  route(async (req, res) => {
    const body = req.body ?? {},
      jobId = id(body.job_id);
    const operation = body.operation_sequence
      ? id(body.operation_sequence)
      : null;
    const inspection = body.final_inspection_id
      ? id(body.final_inspection_id)
      : null;
    const origin = body.origin;
    if (!origins.includes(origin))
      throw fail(400, 'Choose a rejection or rework origin');
    const quantity = decimal(
      body.rejected_quantity,
      'affected quantity',
      12,
      4,
      true
    );
    const defect = text(body.defect, 'defect description', true, 4000),
      reason = text(body.reason, 'rejection reason', true, 4000);
    const row = await companyTransaction(req.site, async (client) => {
      const job = (
        await client.query(
          'SELECT * FROM erp_job_cards WHERE id=$1 FOR UPDATE',
          [jobId]
        )
      ).rows[0];
      if (!job) throw fail(404, 'Job card not found');
      await requireBranchRole(client, req.user, job.branch_id, roles);
      if (operation && operation > job.operations.length)
        throw fail(400, 'Choose an operation on this job');
      if (
        inspection &&
        !(
          await client.query(
            `SELECT 1 FROM erp_final_inspections f WHERE f.id=$1 AND f.job_id=$2
      AND f.rejected_quantity+f.rework_quantity>=$3::numeric+coalesce((SELECT sum(n.rejected_quantity)
        FROM erp_nonconformances n WHERE n.final_inspection_id=f.id),0)`,
            [inspection, jobId, quantity]
          )
        ).rowCount
      )
        throw fail(
          409,
          'The case exceeds the rejected or rework quantity on this final inspection'
        );
      const { rows } = await client.query(
        `INSERT INTO erp_nonconformances(job_id,operation_sequence,final_inspection_id,origin,rejected_quantity,defect,reason,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [
          jobId,
          operation,
          inspection,
          origin,
          quantity,
          defect,
          reason,
          req.user.id
        ]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId: job.branch_id,
        action: 'create',
        entity: 'nonconformance',
        reference: rows[0].id,
        updatedValues: rows[0],
        reason
      });
      return rows[0];
    });
    res.status(201).json(row);
  })
);

router.patch(
  '/:id',
  route(async (req, res) => {
    const recordId = id(req.params.id),
      body = req.body ?? {},
      status = body.status;
    if (!statuses.includes(status)) throw fail(400, 'Choose a case status');
    const responsible = body.responsible_id ? id(body.responsible_id) : null;
    const values = detailFields.map((key) =>
      text(
        body[key],
        key.replaceAll('_', ' '),
        status === 'Closed' && key !== 'rework_instructions',
        4000
      )
    );
    const row = await companyTransaction(req.site, async (client) => {
      const before = (
        await client.query(
          `SELECT n.*,j.branch_id FROM erp_nonconformances n JOIN erp_job_cards j ON j.id=n.job_id
      WHERE n.id=$1 FOR UPDATE OF n`,
          [recordId]
        )
      ).rows[0];
      if (!before) throw fail(404, 'Non-conformance case not found');
      await requireBranchRole(
        client,
        req.user,
        before.branch_id,
        status === 'Closed' ? ['quality_manager', 'management'] : roles
      );
      if (before.status === 'Closed')
        throw fail(409, 'Closed cases are retained as history');
      if (status === 'Closed' && !responsible)
        throw fail(400, 'Assign a responsible person before closing');
      if (
        responsible &&
        !(
          await client.query(
            `SELECT 1 FROM admin_users WHERE id=$1 AND role IN ('admin','superadmin','employee')`,
            [responsible]
          )
        ).rowCount
      )
        throw fail(400, 'Choose a company staff account');
      const { rows } = await client.query(
        `UPDATE erp_nonconformances SET root_cause=$2,corrective_action=$3,preventive_action=$4,
      rework_instructions=$5,reinspection_results=$6,final_disposition=$7,responsible_id=$8,status=$9,
      closed_at=CASE WHEN $9='Closed' THEN now() ELSE NULL END,closed_by=CASE WHEN $9='Closed' THEN $10::int ELSE NULL END
      WHERE id=$1 RETURNING *`,
        [recordId, ...values, responsible, status, req.user.id]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        branchId: before.branch_id,
        action: status === 'Closed' ? 'close' : 'update',
        entity: 'nonconformance',
        reference: recordId,
        previousValues: before,
        updatedValues: rows[0],
        reason: 'Quality disposition recorded'
      });
      return rows[0];
    });
    res.json(row);
  })
);

export default router;
