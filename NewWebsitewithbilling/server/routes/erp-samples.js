import express from 'express';
import { authenticateAdmin } from '../middleware/auth.js';
import { companyTransaction, recordErpAudit } from '../erp-access.js';
import { date, decimal, id, text } from '../erp-input.js';
import { fail, route } from '../platform.js';

const router = express.Router();
const statuses = [
  'Pending',
  'Under development',
  'Inspection pending',
  'Ready for submission',
  'Submitted to customer',
  'Modification required',
  'Approved',
  'Rejected'
];
export const quotableSamples = [
  'Ready for submission',
  'Submitted to customer',
  'Approved'
];
router.use(authenticateAdmin);

function readProgress(body) {
  const started = date(body.started_on, 'sample development date');
  const target = date(body.target_on, 'target completion date');
  const submitted = body.submitted_on
    ? date(body.submitted_on, 'sample submission date')
    : null;
  const status = body.status || 'Pending';
  if (!statuses.includes(status)) throw fail(400, 'Choose a sample status');
  if (target < started || (submitted && submitted < started))
    throw fail(
      400,
      'Target and submission dates cannot precede the development date'
    );
  if (
    [
      'Submitted to customer',
      'Approved',
      'Rejected',
      'Modification required'
    ].includes(status) &&
    !submitted
  )
    throw fail(400, 'Enter the sample submission date');
  const details = Object.fromEntries(
    [
      'material_used',
      'machine_used',
      'operations',
      'inspection_results',
      'customer_feedback'
    ].map((field) => [
      field,
      text(body[field], field.replaceAll('_', ' '), false, 4000)
    ])
  );
  if (quotableSamples.includes(status) && !details.inspection_results)
    throw fail(400, 'Record the sample inspection results');
  return [
    decimal(body.quantity, 'sample quantity', 12, 4, true),
    started,
    target,
    submitted,
    decimal(body.expenses || '0', 'development expenses', 12, 2),
    details,
    status
  ];
}

router.get(
  '/',
  route(async (req, res) => {
    const inquiryId = req.query.inquiryId ? id(req.query.inquiryId) : null;
    const { rows } = await companyTransaction(req.site, (client) =>
      client.query(
        `SELECT s.*,s.started_on::text AS developed_on,s.target_on::text AS completion_due,s.submitted_on::text AS submission_date,
      i.rfq_number,i.status AS rfq_status,i.customer_name,c.name AS component_name,c.customer_part_number,d.drawing_number,d.revision,
      EXISTS(SELECT 1 FROM erp_sample_attempts next WHERE next.previous_attempt_id=s.id) AS has_successor,
      EXISTS(SELECT 1 FROM erp_rfq_quotations q WHERE q.sample_id=s.id) AS quoted
     FROM erp_sample_attempts s JOIN quote_inquiries i ON i.id=s.inquiry_id
     JOIN erp_components c ON c.id=s.component_id JOIN erp_drawing_revisions d ON d.id=s.drawing_id
     WHERE ($1::int IS NULL OR s.inquiry_id=$1) ORDER BY s.id DESC`,
        [inquiryId]
      )
    );
    res.json({ statuses, quotable: quotableSamples, records: rows });
  })
);

router.post(
  '/',
  route(async (req, res) => {
    const body = req.body ?? {};
    const inquiry = id(body.inquiry_id),
      component = id(body.component_id),
      drawing = id(body.drawing_id);
    const previousId = body.previous_attempt_id
      ? id(body.previous_attempt_id)
      : null;
    const values = readProgress(body);
    const sample = await companyTransaction(req.site, async (client) => {
      const lead = (
        await client.query(
          'SELECT customer_id,status FROM quote_inquiries WHERE id=$1 FOR UPDATE',
          [inquiry]
        )
      ).rows[0];
      if (!lead?.customer_id || lead.status === 'Archived')
        throw fail(400, 'Choose an open enquiry linked to Customer Master');
      if (
        !(
          await client.query(
            `SELECT 1 FROM erp_components c JOIN erp_drawing_revisions d ON d.component_id=c.id
      WHERE c.id=$1 AND c.customer_id=$2 AND d.id=$3`,
            [component, lead.customer_id, drawing]
          )
        ).rowCount
      )
        throw fail(
          400,
          'Choose a component and drawing revision for the enquiry customer'
        );
      let attempt = 1;
      if (previousId) {
        const before = (
          await client.query(
            'SELECT * FROM erp_sample_attempts WHERE id=$1 FOR UPDATE',
            [previousId]
          )
        ).rows[0];
        if (
          !before ||
          before.inquiry_id !== inquiry ||
          before.component_id !== component
        )
          throw fail(
            400,
            'Another attempt must use the same enquiry and component'
          );
        if (
          !['Modification required', 'Rejected', 'Approved'].includes(
            before.status
          )
        )
          throw fail(
            409,
            'Record the outcome of the previous sample attempt first'
          );
        attempt = before.attempt_number + 1;
      }
      const row = (
        await client.query(
          `INSERT INTO erp_sample_attempts(inquiry_id,customer_id,component_id,drawing_id,previous_attempt_id,attempt_number,
        quantity,started_on,target_on,submitted_on,expenses,details,status,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
          [
            inquiry,
            lead.customer_id,
            component,
            drawing,
            previousId,
            attempt,
            ...values,
            req.user.id
          ]
        )
      ).rows[0];
      await recordErpAudit(client, {
        actorId: req.user.id,
        action: 'create',
        entity: 'sample_attempt',
        reference: row.id,
        updatedValues: row,
        reason: 'Sample development attempt recorded'
      });
      return row;
    }).catch((error) => {
      if (error.constraint === 'erp_sample_attempts_previous_attempt_id_key')
        throw fail(409, 'The previous attempt already has a successor');
      throw error;
    });
    res.status(201).json(sample);
  })
);

router.patch(
  '/:id',
  route(async (req, res) => {
    const attemptId = id(req.params.id);
    const values = readProgress(req.body ?? {});
    const sample = await companyTransaction(req.site, async (client) => {
      const before = (
        await client.query(
          'SELECT * FROM erp_sample_attempts WHERE id=$1 FOR UPDATE',
          [attemptId]
        )
      ).rows[0];
      if (!before) throw fail(404, 'Sample attempt not found');
      if (
        (
          await client.query(
            `SELECT 1 FROM erp_sample_attempts WHERE previous_attempt_id=$1
      UNION ALL SELECT 1 FROM erp_rfq_quotations WHERE sample_id=$1 LIMIT 1`,
            [attemptId]
          )
        ).rowCount
      )
        throw fail(
          409,
          'This sample has a successor or quotation. Record any changes in a new attempt.'
        );
      const row = (
        await client.query(
          `UPDATE erp_sample_attempts SET quantity=$2,started_on=$3,target_on=$4,
      submitted_on=$5,expenses=$6,details=$7,status=$8 WHERE id=$1 RETURNING *`,
          [attemptId, ...values]
        )
      ).rows[0];
      await recordErpAudit(client, {
        actorId: req.user.id,
        action: 'update',
        entity: 'sample_attempt',
        reference: row.id,
        previousValues: before,
        updatedValues: row,
        reason: 'Sample progress recorded'
      });
      return row;
    });
    res.json(sample);
  })
);

export default router;
