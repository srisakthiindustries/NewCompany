import express from 'express';
import { authenticateAdmin } from '../middleware/auth.js';
import { companyTransaction, recordErpAudit } from '../erp-access.js';
import { date, id, text } from '../erp-input.js';
import { fail, route } from '../platform.js';
import { saveCustomer } from './customers.js';

const router = express.Router();
const stages = [
  'New lead',
  'Customer contacted',
  'Awaiting drawing',
  'Drawing received',
  'Sample under development',
  'Sample submitted',
  'Quotation submitted',
  'Negotiation',
  'Order received',
  'On hold',
  'Lost opportunity'
];
const activityKinds = ['Visit', 'Call', 'Email', 'Meeting', 'Other'];
router.use(authenticateAdmin);

function readLead(body, customerType) {
  const stage = body.pipeline_stage || 'New lead';
  if (!stages.includes(stage)) throw fail(400, 'Choose a lead stage');
  const email = text(body.email, 'contact email', false, 150);
  const phone = text(body.phone, 'contact phone', false, 50);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    throw fail(400, 'Enter a valid contact email');
  if (!email && !phone) throw fail(400, 'Enter a contact email or phone');
  return [
    text(body.customer_name, 'contact person', true, 150),
    customerType === 'individual'
      ? null
      : text(body.company_name, 'company name', !customerType, 150) || null,
    email,
    phone,
    text(body.customer_address, 'customer address', false, 4000),
    text(body.specifications_notes, 'customer requirements', false, 4000),
    stage,
    body.follow_up_on ? date(body.follow_up_on, 'follow-up date') : null,
    text(body.next_action, 'next action', false, 4000),
    body.assigned_to ? id(body.assigned_to) : null
  ];
}

async function findLead(client, leadId, lock = false) {
  const result = await client.query(
    'SELECT *,follow_up_on::text AS follow_up_date FROM quote_inquiries WHERE id=$1' +
      (lock ? ' FOR UPDATE' : ''),
    [leadId]
  );
  if (!result.rowCount) throw fail(404, 'Customer enquiry not found');
  return result.rows[0];
}

async function audit(
  client,
  user,
  action,
  record,
  previousValues,
  updatedValues,
  reason
) {
  await recordErpAudit(client, {
    actorId: user.id,
    action,
    entity: 'customer_enquiry',
    reference: record.id,
    previousValues,
    updatedValues,
    reason
  });
}

router.get(
  '/',
  route(async (req, res) => {
    const stage = req.query.stage ? text(req.query.stage, 'stage') : '';
    const search = text(req.query.search, 'search', false, 150);
    const page = req.query.page == null ? 1 : id(req.query.page);
    if (stage && !stages.includes(stage))
      throw fail(400, 'Choose a lead stage');
    const data = await companyTransaction(req.site, async (client) => {
      const records = (
        await client.query(
          `SELECT i.id,i.rfq_number,i.customer_name,i.company_name,i.pipeline_stage,i.customer_id,i.lead_source,
         i.follow_up_on::text AS follow_up_date,i.next_action,u.full_name AS assignee, count(*) OVER()::int AS total
       FROM quote_inquiries i LEFT JOIN admin_users u ON u.id=i.assigned_to
       WHERE ($1='' OR i.pipeline_stage=$1)
         AND ($2='' OR concat_ws(' ',i.rfq_number,i.company_name,i.customer_name,i.email,i.phone) ILIKE '%'||$2||'%')
       ORDER BY i.follow_up_on NULLS LAST,i.id DESC LIMIT 25 OFFSET $3`,
          [stage, search, (page - 1) * 25]
        )
      ).rows;
      const staff = (
        await client.query(
          `SELECT id,coalesce(nullif(full_name,''),username) AS name FROM admin_users
       WHERE role IN ('admin','superadmin','employee') ORDER BY name,id`
        )
      ).rows;
      return {
        records,
        staff,
        stages,
        activityKinds,
        total: records[0]?.total ?? 0,
        page
      };
    });
    res.json(data);
  })
);

router.get(
  '/:id',
  route(async (req, res) => {
    const leadId = id(req.params.id);
    res.json(
      await companyTransaction(req.site, async (client) => ({
        lead: await findLead(client, leadId),
        activities: (
          await client.query(
            `SELECT a.*,a.occurred_on::text AS activity_date,u.full_name AS staff_name
      FROM erp_crm_activities a LEFT JOIN admin_users u ON u.id=a.created_by
      WHERE a.inquiry_id=$1 ORDER BY a.occurred_on DESC,a.id DESC`,
            [leadId]
          )
        ).rows
      }))
    );
  })
);

const save = route(async (req, res) => {
  const leadId = req.params.id ? id(req.params.id) : null;
  const saved = await companyTransaction(req.site, async (client) => {
    const previous = leadId ? await findLead(client, leadId, true) : null;
    const fields = readLead(req.body ?? {}, previous?.customer_type);
    const staffId = fields[9];
    if (
      staffId &&
      !(
        await client.query(
          `SELECT 1 FROM admin_users WHERE id=$1 AND role IN ('admin','superadmin','employee')`,
          [staffId]
        )
      ).rowCount
    )
      throw fail(400, 'Choose a staff account');
    const sql = leadId
      ? `UPDATE quote_inquiries SET customer_name=$1,company_name=$2,email=$3,phone=$4,customer_address=$5,
         specifications_notes=$6,pipeline_stage=$7,follow_up_on=$8,next_action=$9,assigned_to=$10,updated_at=now()
         WHERE id=$11 RETURNING *`
      : `WITH seq AS (SELECT nextval(pg_get_serial_sequence('quote_inquiries','id')) AS id)
         INSERT INTO quote_inquiries(id,rfq_number,customer_name,company_name,email,phone,customer_address,
          specifications_notes,pipeline_stage,follow_up_on,next_action,assigned_to,lead_source)
         SELECT id,'LEAD-'||id,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Staff entry' FROM seq RETURNING *`;
    const row = (await client.query(sql, leadId ? [...fields, leadId] : fields))
      .rows[0];
    await audit(
      client,
      req.user,
      leadId ? 'update' : 'create',
      row,
      previous,
      row,
      'Customer enquiry recorded'
    );
    return row;
  });
  res.status(leadId ? 200 : 201).json(saved);
});
router.post('/', save);
router.patch('/:id', save);

router.post(
  '/:id/activities',
  route(async (req, res) => {
    const leadId = id(req.params.id);
    const body = req.body ?? {};
    const kind = body.kind;
    if (!activityKinds.includes(kind))
      throw fail(400, 'Choose an activity type');
    const occurred = date(body.occurred_on, 'activity date');
    const notes = text(body.details, 'activity notes', true, 4000);
    const result = await companyTransaction(req.site, async (client) => {
      const lead = await findLead(client, leadId);
      const activity = (
        await client.query(
          `INSERT INTO erp_crm_activities(inquiry_id,kind,occurred_on,details,created_by)
      VALUES($1,$2,$3,$4,$5) RETURNING *`,
          [leadId, kind, occurred, notes, req.user.id]
        )
      ).rows[0];
      await audit(
        client,
        req.user,
        'add_activity',
        lead,
        null,
        activity,
        'Customer communication recorded'
      );
      return activity;
    });
    res.status(201).json(result);
  })
);

router.post(
  '/:id/customer',
  route(async (req, res) => {
    const leadId = id(req.params.id);
    const customerId = req.body?.customer_id ? id(req.body.customer_id) : null;
    const result = await companyTransaction(req.site, async (client) => {
      const lead = await findLead(client, leadId, true);
      const existingId = lead.customer_id ?? customerId;
      if (lead.customer_id && customerId && lead.customer_id !== customerId)
        throw fail(409, 'This enquiry is already linked to another customer');
      if (lead.customer_id) return { customer_id: lead.customer_id };
      const customer = existingId
        ? (
            await client.query(
              'SELECT id FROM billing_customers WHERE id=$1 AND active',
              [existingId]
            )
          ).rows[0]
        : await saveCustomer(
            req.site.companyId,
            {
              customer_name: lead.company_name || lead.customer_name,
              company_name: lead.company_name,
              customer_type: lead.customer_type,
              contact_person: lead.customer_name,
              email: lead.email,
              phone: lead.phone,
              billing_address: lead.customer_address
            },
            null,
            client
          );
      if (!customer) throw fail(400, 'Choose an active customer');
      await client.query(
        'UPDATE quote_inquiries SET customer_id=$2, updated_at=now() WHERE id=$1',
        [leadId, customer.id]
      );
      await audit(
        client,
        req.user,
        'link_customer',
        lead,
        null,
        { customer_id: customer.id },
        'Enquiry linked to Customer Master'
      );
      return { customer_id: customer.id };
    });
    res.json(result);
  })
);

export default router;
