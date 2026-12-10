import express from 'express';
import { authenticateAdmin } from '../middleware/auth.js';
import { companyTransaction, recordErpAudit } from '../erp-access.js';
import { date, decimal, id, text } from '../erp-input.js';
import { fail, route } from '../platform.js';

const router = express.Router();
const textFields = [
  'machine_type',
  'work_instructions',
  'required_tools',
  'inspection_parameters',
  'operator_requirements',
  'special_instructions'
];
router.use(authenticateAdmin);

router.get(
  '/',
  route(async (req, res) => {
    const component = req.query.componentId ? id(req.query.componentId) : null;
    const drawing = req.query.drawingId ? id(req.query.drawingId) : null;
    const { rows } = await companyTransaction(req.site, (client) =>
      client.query(
        `SELECT p.*,p.effective_on::text AS effective_date,
    c.name AS component_name,c.customer_part_number,d.drawing_number,d.revision AS drawing_revision
    FROM erp_process_plans p JOIN erp_components c ON c.id=p.component_id JOIN erp_drawing_revisions d ON d.id=p.drawing_id
    WHERE ($1::int IS NULL OR p.component_id=$1) AND ($2::int IS NULL OR p.drawing_id=$2)
    ORDER BY p.effective_on DESC,p.id DESC`,
        [component, drawing]
      )
    );
    res.json(rows);
  })
);

router.post(
  '/',
  route(async (req, res) => {
    const body = req.body ?? {};
    const component = id(body.component_id),
      drawing = id(body.drawing_id);
    const revision = text(body.revision, 'process plan revision', true, 100);
    const effective = date(body.effective_on, 'process plan effective date');
    if (
      !Array.isArray(body.operations) ||
      !body.operations.length ||
      body.operations.length > 30
    )
      throw fail(400, 'Enter between 1 and 30 operations');
    const operations = body.operations.map((row, index) => {
      const recorded = Object.fromEntries(
        textFields.map((key) => [
          key,
          text(row?.[key], key.replaceAll('_', ' '), false, 4000)
        ])
      );
      const interval =
        row?.inspection_interval_minutes === '' ||
        row?.inspection_interval_minutes == null
          ? 60
          : Number(row.inspection_interval_minutes);
      if (!Number.isInteger(interval) || interval < 0 || interval > 1440)
        throw fail(400, 'Enter an inspection interval from 0 to 1440 minutes');
      return {
        ...recorded,
        sequence: index + 1,
        number: id(row?.number),
        name: text(row?.name, 'operation name', true, 120),
        setup_minutes: decimal(
          row?.setup_minutes || '0',
          'setup minutes',
          5,
          2
        ),
        cycle_minutes: decimal(
          row?.cycle_minutes || '0',
          'cycle minutes',
          5,
          2
        ),
        inspection_interval_minutes: interval,
        sampling_quantity: id(row?.sampling_quantity || 1)
      };
    });
    if (
      new Set(operations.map((operation) => operation.number)).size !==
      operations.length
    )
      throw fail(400, 'Use a different operation number for each step');
    const plan = await companyTransaction(req.site, async (client) => {
      if (
        !(
          await client.query(
            'SELECT 1 FROM erp_drawing_revisions WHERE id=$1 AND component_id=$2',
            [drawing, component]
          )
        ).rowCount
      )
        throw fail(400, 'Choose a drawing revision for this component');
      const { rows } = await client.query(
        `INSERT INTO erp_process_plans(component_id,drawing_id,revision,effective_on,operations,created_by)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
        [
          component,
          drawing,
          revision,
          effective,
          JSON.stringify(operations),
          req.user.id
        ]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        action: 'create',
        entity: 'process_plan',
        reference: rows[0].id,
        updatedValues: rows[0],
        reason: 'Manufacturing process plan revision added'
      });
      return rows[0];
    }).catch((error) => {
      if (error.constraint === 'erp_process_plan_revision_idx')
        throw fail(
          409,
          'That process plan revision already exists for the drawing'
        );
      throw error;
    });
    res.status(201).json(plan);
  })
);

export default router;
