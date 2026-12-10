import express from 'express';
import { authenticateAdmin } from '../middleware/auth.js';
import { companyTransaction, recordErpAudit } from '../erp-access.js';
import { date, id, text } from '../erp-input.js';
import { fail, route } from '../platform.js';

const router = express.Router();
router.use(authenticateAdmin);

router.get(
  '/',
  route(async (req, res) => {
    const { rows } = await companyTransaction(req.site, (client) =>
      client.query(`SELECT i.*,c.id AS current_calibration_id,c.due_on::text AS due_date,
    CASE WHEN NOT i.active THEN 'Inactive' WHEN c.id IS NULL THEN 'Calibration required' WHEN NOT c.passed THEN 'Failed'
      WHEN c.due_on<today THEN 'Expired' WHEN c.due_on<=today+30 THEN 'Calibration due' ELSE 'Current' END AS calibration_status
    FROM erp_instruments i CROSS JOIN (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today) calendar
    LEFT JOIN LATERAL (SELECT * FROM erp_calibrations c WHERE c.instrument_id=i.id AND c.calibrated_on<=today
      ORDER BY c.calibrated_on DESC LIMIT 1) c ON true ORDER BY i.instrument_number`)
    );
    res.json(rows);
  })
);

router.post(
  '/',
  route(async (req, res) => {
    const fields = [
      ['instrument_number', true],
      ['name', true],
      ['instrument_type', true],
      ['measuring_range', false],
      ['least_count', false],
      ['location', false]
    ];
    const values = fields.map(([key, required]) =>
      text(req.body?.[key], key.replaceAll('_', ' '), required, 150)
    );
    const item = await companyTransaction(req.site, async (client) => {
      const { rows } = await client.query(
        `INSERT INTO erp_instruments(instrument_number,name,instrument_type,measuring_range,least_count,location,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [...values, req.user.id]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        action: 'create',
        entity: 'instrument',
        reference: rows[0].id,
        updatedValues: rows[0],
        reason: 'Measuring instrument registered'
      });
      return rows[0];
    }).catch((error) => {
      if (error.constraint === 'erp_instrument_number_idx')
        throw fail(409, 'That instrument number already exists');
      throw error;
    });
    res.status(201).json(item);
  })
);

router.patch(
  '/:id',
  route(async (req, res) => {
    const instrument = id(req.params.id),
      active = req.body?.active;
    if (typeof active !== 'boolean')
      throw fail(400, 'Choose an instrument status');
    const reason = text(req.body?.reason, 'status reason', true, 4000);
    const row = await companyTransaction(req.site, async (client) => {
      const before = (
        await client.query(
          'SELECT * FROM erp_instruments WHERE id=$1 FOR UPDATE',
          [instrument]
        )
      ).rows[0];
      if (!before) throw fail(404, 'Measuring instrument not found');
      if (before.active === active) return before;
      const updated = (
        await client.query(
          'UPDATE erp_instruments SET active=$2 WHERE id=$1 RETURNING *',
          [instrument, active]
        )
      ).rows[0];
      await recordErpAudit(client, {
        actorId: req.user.id,
        action: 'set_active',
        entity: 'instrument',
        reference: instrument,
        previousValues: before,
        updatedValues: updated,
        reason
      });
      return updated;
    });
    res.json(row);
  })
);

router.get(
  '/:id/calibrations',
  route(async (req, res) => {
    const instrument = id(req.params.id);
    const { rows } = await companyTransaction(req.site, (client) =>
      client.query(
        `SELECT *,calibrated_on::text AS calibration_date,due_on::text AS due_date
    FROM erp_calibrations WHERE instrument_id=$1 ORDER BY calibrated_on DESC`,
        [instrument]
      )
    );
    res.json(rows);
  })
);

router.post(
  '/:id/calibrations',
  route(async (req, res) => {
    const instrument = id(req.params.id),
      body = req.body ?? {};
    const calibrated = date(body.calibrated_on, 'calibration date'),
      due = date(body.due_on, 'calibration due date');
    if (due < calibrated || typeof body.passed !== 'boolean')
      throw fail(400, 'Enter the calibration result and a valid next due date');
    const reference = text(
        body.certificate_reference,
        'certificate reference',
        false,
        160
      ),
      remarks = text(body.remarks, 'remarks', !body.passed, 4000);
    const row = await companyTransaction(req.site, async (client) => {
      if (
        !(
          await client.query(
            'SELECT 1 FROM erp_instruments WHERE id=$1 FOR UPDATE',
            [instrument]
          )
        ).rowCount
      )
        throw fail(404, 'Measuring instrument not found');
      const { rows } = await client.query(
        `INSERT INTO erp_calibrations(instrument_id,calibrated_on,due_on,certificate_reference,passed,remarks,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [
          instrument,
          calibrated,
          due,
          reference,
          body.passed,
          remarks,
          req.user.id
        ]
      );
      await recordErpAudit(client, {
        actorId: req.user.id,
        action: 'calibrate',
        entity: 'instrument',
        reference: instrument,
        updatedValues: rows[0],
        reason: 'Instrument calibration recorded'
      });
      return rows[0];
    }).catch((error) => {
      if (
        error.constraint === 'erp_calibrations_instrument_id_calibrated_on_key'
      )
        throw fail(409, 'A calibration already exists for that date');
      throw error;
    });
    res.status(201).json(row);
  })
);

export default router;
