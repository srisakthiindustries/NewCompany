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
    const customerId =
      req.query.customerId == null ? null : id(req.query.customerId);
    const { rows } = await companyTransaction(req.site, (client) =>
      client.query(
        `SELECT a.*, a.agreement_date::text AS agreement_on,a.effective_on::text AS effective_date,
      a.expires_on::text AS expiry_date,coalesce(nullif(c.company_name,''),c.customer_name) AS customer_name,
      CASE WHEN a.expires_on < calendar.today THEN 'Expired'
           WHEN a.effective_on > calendar.today THEN 'Upcoming'
           WHEN a.expires_on <= calendar.today + 30 THEN 'Renewal due'
           ELSE 'Active' END AS renewal_status,
      a.expires_on-calendar.today AS days_to_expiry,
      (SELECT count(*)::int FROM erp_work_orders o WHERE o.agreement_id=a.id) AS linked_orders
     FROM erp_customer_agreements a
     JOIN billing_customers c ON c.id=a.customer_id
     CROSS JOIN (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today) calendar
     WHERE ($1::int IS NULL OR a.customer_id=$1)
     ORDER BY a.expires_on NULLS LAST,a.id DESC`,
        [customerId]
      )
    );
    res.json(rows);
  })
);

router.post(
  '/',
  route(async (req, res) => {
    const body = req.body ?? {};
    const customerId = id(body.customer_id);
    const number = text(body.agreement_number, 'agreement number', true, 160);
    const agreementOn = date(body.agreement_date, 'agreement date');
    const effectiveOn = date(body.effective_on, 'effective date');
    const expiresOn = body.expires_on
      ? date(body.expires_on, 'expiry date')
      : null;
    if (expiresOn && expiresOn < effectiveOn)
      throw fail(400, 'Expiry date must be on or after the effective date');
    const terms = [
      'commercial_terms',
      'quality_requirements',
      'delivery_commitments',
      'confidentiality_requirements'
    ].map((key) => text(body[key], key.replaceAll('_', ' '), false, 4000));
    const result = await companyTransaction(req.site, async (client) => {
      if (
        !(
          await client.query(
            'SELECT 1 FROM billing_customers WHERE id=$1 AND active',
            [customerId]
          )
        ).rowCount
      )
        throw fail(400, 'Choose an active customer');
      const agreement = (
        await client.query(
          `INSERT INTO erp_customer_agreements(customer_id,agreement_number,agreement_date,effective_on,expires_on,
        commercial_terms,quality_requirements,delivery_commitments,confidentiality_requirements,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          [
            customerId,
            number,
            agreementOn,
            effectiveOn,
            expiresOn,
            ...terms,
            req.user.id
          ]
        )
      ).rows[0];
      await recordErpAudit(client, {
        actorId: req.user.id,
        action: 'create',
        entity: 'customer_agreement',
        reference: agreement.id,
        updatedValues: agreement,
        reason: 'Customer agreement recorded'
      });
      return agreement;
    }).catch((error) => {
      if (error.constraint === 'erp_customer_agreement_number_idx')
        throw fail(
          409,
          'That agreement number already exists for this customer'
        );
      throw error;
    });
    res.status(201).json(result);
  })
);

export default router;
