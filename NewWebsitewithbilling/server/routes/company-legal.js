import express from 'express';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import { authenticateUser } from '../session.js';
import { companyTransaction, recordErpAudit } from '../erp-access.js';
import { date, id, text } from '../erp-input.js';
import { fail, route } from '../platform.js';
import { engineeringFileType } from '../storage.js';
import { isGstin, isStateCode } from '../../src/services/gst-treatments.js';

const router = express.Router();
router.use(authenticateUser, (req, res, next) => {
  if (['admin', 'superadmin'].includes(req.user.role)) return next();
  if (req.user.role === 'auditor' && (
    req.method === 'GET' ||
    (req.method === 'POST' && /^\/revisions\/\d+\/review\/?$/.test(req.path))
  )) return next();
  return res.sendStatus(403);
});
const upload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fields: 1, fileSize: 10 * 1024 * 1024 + 1 } }).single('file');
const constitutions = ['proprietorship', 'opc', 'private_limited', 'partnership', 'llp'];
const panPattern = /^[A-Z]{5}\d{4}[A-Z]$/;
const fields = {
  brand_name: 255, logo_url: 2000, directors: 4000, tan: 10, cin: 30, udyam: 50,
  registered_address: 4000, factory_address: 4000, state: 100, state_code: 2,
  phone_primary: 50, email_primary: 150, website: 300,
  bank_name: 150, bank_account_no: 100, bank_ifsc: 11, bank_branch: 100,
  financial_year: 9, signature_reference: 300
};
const dates = `r.*,r.effective_on::text AS effective_on,r.registered_on::text AS registered_on`;
const indiaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });

function requireApprover(user) {
  if (user.role !== 'superadmin') throw fail(403, 'Final approval requires the company owner.');
}

function readProfile(body) {
  const effective = date(body.effective_on, 'effective date');
  const registered = body.registered_on ? date(body.registered_on, 'registration date') : null;
  if (registered && registered > effective) throw fail(400, 'The effective date must be on or after company registration.');
  if (!constitutions.includes(body.constitution)) throw fail(400, 'Select a business constitution.');
  const legalName = text(body.legal_name, 'registered legal name', true, 255);
  const pan = text(body.pan, 'PAN', false, 10).toUpperCase();
  const gstin = text(body.gstin, 'GSTIN', false, 15).toUpperCase();
  if (pan && !panPattern.test(pan)) throw fail(400, 'Enter a valid PAN format.');
  if (gstin && (!isGstin(gstin) || (pan && gstin.slice(2, 12) !== pan)))
    throw fail(400, 'Enter a valid GSTIN that belongs to this PAN.');
  const profile = {};
  for (const [key, max] of Object.entries(fields))
    profile[key] = text(body[key], key.replaceAll('_', ' '), key === 'brand_name', max);
  for (const key of ['tan', 'cin', 'udyam', 'bank_ifsc']) profile[key] = profile[key].toUpperCase();
  if (profile.state_code && !isStateCode(profile.state_code)) throw fail(400, 'Enter a GST state code.');
  if (profile.state_code && gstin && !gstin.startsWith(profile.state_code))
    throw fail(400, 'The registration state code must match the GSTIN.');
  if (profile.bank_ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(profile.bank_ifsc)) throw fail(400, 'Enter a valid IFSC format.');
  if (profile.tan && !/^[A-Z]{4}\d{5}[A-Z]$/.test(profile.tan)) throw fail(400, 'Enter a valid TAN format.');
  if (profile.financial_year) {
    const year = Number(profile.financial_year.slice(0,4));
    if (!/^\d{4}-\d{2}$/.test(profile.financial_year) || profile.financial_year.slice(-2) !== String(year + 1).slice(-2))
      throw fail(400, 'Enter a financial year such as 2026-27.');
  }
  if (profile.website && !/^https?:\/\/[^\s/]+/i.test(profile.website)) throw fail(400, 'Enter a website URL starting with https:// or http://.');
  if (profile.logo_url && !/^(\/[^/\\]|https:\/\/)/i.test(profile.logo_url)) throw fail(400, 'Use a local media path or HTTPS logo URL.');
  return [effective, registered, legalName, body.constitution, pan, gstin, profile];
}

router.get('/', route(async (req, res) => {
  const data = await companyTransaction(req.site, async (client) => {
    const { rows: entities } = await client.query(`
      SELECT e.*,CASE WHEN e.kind='operating' AND EXISTS (
        SELECT 1 FROM company_legal_revisions r WHERE r.entity_id=e.id AND r.approved_at IS NOT NULL AND r.effective_on<=$1
      ) THEN 'Active' ELSE 'Inactive' END AS status
      FROM company_legal_entities e ORDER BY e.id`, [indiaToday.format(new Date())]);
    const { rows: revisions } = await client.query(`
      SELECT ${dates},u.username AS approved_by_name,a.username AS reviewed_by_name FROM company_legal_revisions r
      LEFT JOIN admin_users u ON r.approved_by=u.id
      LEFT JOIN admin_users a ON r.reviewed_by=a.id ORDER BY r.effective_on DESC,r.id DESC`);
    const { rows: documents } = await client.query(
      'SELECT id,revision_id,label,filename,uploaded_at FROM company_registration_documents ORDER BY id DESC'
    );
    if (req.user.role === 'auditor') return { entities, revisions, documents, transitions: [], branches: [] };
    const { rows: transitions } = await client.query(
      'SELECT p.*,p.cutover_on::text AS cutover_on FROM company_transition_plans p ORDER BY p.cutover_on DESC,p.id DESC'
    );
    const { rows: branches } = await client.query('SELECT id,name,address,gstin FROM company_branches ORDER BY name');
    const { rows: [settings] } = await client.query(`
      SELECT c.*,cb.settings->>'display_name' AS brand_name,cb.settings->>'legal_name' AS legal_name,
        cb.settings->>'factory_address' AS factory_address,cb.settings->>'jurisdiction' AS jurisdiction
      FROM company_settings c LEFT JOIN public."CompanyBranding" cb ON cb."companyId"=$1 ORDER BY c.id LIMIT 1`, [req.site.companyId]);
    const auditors = req.user.role === 'superadmin' ? (await client.query(
      "SELECT id,username FROM admin_users WHERE role='auditor' ORDER BY username"
    )).rows : [];
    return { entities, revisions, documents, transitions, branches, settings, auditors };
  });
  res.json(data);
}));

router.post('/auditors', route(async (req, res) => {
  requireApprover(req.user);
  const email = text(req.body?.email, 'auditor email', true, 100).toLowerCase();
  const password = req.body?.password;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' ||
      password.length < 12 || Buffer.byteLength(password) > 72)
    throw fail(400, 'Enter an email and a password of at least 12 characters and up to 72 bytes.');
  const hash = await bcrypt.hash(password, 12);
  try {
    const auditor = await companyTransaction(req.site, async (client) => {
      const { rows: [account] } = await client.query(
        "INSERT INTO admin_users(username,email,password_hash,role,full_name) VALUES($1,$1,$2,'auditor',$1) RETURNING id,username",
        [email, hash]
      );
      await recordErpAudit(client, { actorId: req.user.id, action: 'create', entity: 'company_auditor',
        reference: account.id, updatedValues: account, reason: 'Create Company Master auditor account' });
      return account;
    });
    res.status(201).json(auditor);
  } catch (error) {
    if (error.code === '23505') throw fail(409, 'An account already exists with this email.');
    throw error;
  }
}));

router.post('/entities', route(async (req, res) => {
  const label = text(req.body?.label, 'entity label', true, 255);
  const entity = await companyTransaction(req.site, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(59210328,$1)', [req.site.companyId]);
    const operating = (await client.query("SELECT 1 FROM company_legal_entities WHERE kind='operating'")).rowCount;
    const { rows: [record] } = await client.query(
      'INSERT INTO company_legal_entities(label,kind,created_by) VALUES($1,$2,$3) RETURNING *',
      [label, operating ? 'successor' : 'operating', req.user.id]
    );
    await recordErpAudit(client, {
      actorId: req.user.id, action: 'create', entity: 'company_legal_entity', reference: record.id,
      updatedValues: { label, kind: record.kind }, reason: 'Open company legal identity record'
    });
    return record;
  });
  res.status(201).json(entity);
}));

const saveRevision = route(async (req, res) => {
  const entityId = id(req.params.entityId);
  const revisionId = req.params.revisionId ? id(req.params.revisionId) : null;
  const input = readProfile(req.body ?? {});
  const record = await companyTransaction(req.site, async (client) => {
    if (!(await client.query('SELECT 1 FROM company_legal_entities WHERE id=$1', [entityId])).rowCount)
      throw fail(404, 'Legal entity not found.');
    const { rows: [saved] } = revisionId
      ? await client.query(`UPDATE company_legal_revisions r SET effective_on=$2,registered_on=$3,legal_name=$4,
          constitution=$5,pan=$6,gstin=$7,profile=$8,updated_by=$9,reviewed_by=NULL,reviewed_at=NULL,review_version=r.review_version+1
          WHERE r.entity_id=$1 AND r.id=$10 AND r.approved_at IS NULL RETURNING ${dates}`,
        [entityId, ...input, req.user.id, revisionId])
      : await client.query(`INSERT INTO company_legal_revisions AS r
          (entity_id,effective_on,registered_on,legal_name,constitution,pan,gstin,profile,created_by,updated_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING ${dates}`, [entityId, ...input, req.user.id]);
    if (!saved) throw fail(409, 'Only draft profiles can be edited. Add a new effective-dated revision.');
    await recordErpAudit(client, {
      actorId: req.user.id, action: revisionId ? 'update' : 'create', entity: 'company_legal_revision',
      reference: saved.id, updatedValues: { legal_name: saved.legal_name, effective_on: saved.effective_on },
      reason: 'Record draft legal profile'
    });
    return saved;
  });
  res.status(revisionId ? 200 : 201).json(record);
});
router.post('/entities/:entityId/revisions', saveRevision);
router.patch('/entities/:entityId/revisions/:revisionId', saveRevision);

router.delete('/revisions/:id', route(async (req, res) => {
  const revisionId = id(req.params.id);
  await companyTransaction(req.site, async (client) => {
    const { rows: [revision] } = await client.query(
      'SELECT entity_id,legal_name,effective_on::text,approved_at FROM company_legal_revisions WHERE id=$1 FOR UPDATE',
      [revisionId]
    );
    if (!revision) throw fail(404, 'Legal profile not found.');
    if (revision.approved_at) throw fail(409, 'Approved legal profiles are retained in Company Master.');
    const documents = await client.query('DELETE FROM company_registration_documents WHERE revision_id=$1', [revisionId]);
    await client.query('DELETE FROM company_legal_revisions WHERE id=$1', [revisionId]);
    await recordErpAudit(client, {
      actorId: req.user.id, action: 'delete', entity: 'company_legal_revision', reference: revisionId,
      previousValues: { entity_id: revision.entity_id, legal_name: revision.legal_name, effective_on: revision.effective_on, documents: documents.rowCount },
      reason: 'Delete unapproved legal profile'
    });
  });
  res.json({ success: true });
}));

router.post('/revisions/:id/review', route(async (req, res) => {
  if (req.user.role !== 'auditor') throw fail(403, 'An auditor account is required to review company profiles.');
  const revisionId = id(req.params.id);
  const result = await companyTransaction(req.site, async (client) => {
    const { rows: [revision] } = await client.query(`
      SELECT ${dates},e.kind FROM company_legal_revisions r JOIN company_legal_entities e ON e.id=r.entity_id
      WHERE r.id=$1 FOR UPDATE OF r`, [revisionId]);
    if (!revision) throw fail(404, 'Legal profile not found.');
    if (revision.approved_at || revision.kind !== 'operating') throw fail(409, 'Choose an operating profile pending owner approval.');
    if (req.body?.version !== revision.review_version) throw fail(409, 'The draft changed. Refresh and review the current version.');
    if (!panPattern.test(revision.pan) || !revision.profile.registered_address)
      throw fail(400, 'A PAN and registered office address are required before review.');
    if (revision.reviewed_at) return revision;
    const { rows: [reviewed] } = await client.query(
      `UPDATE company_legal_revisions r SET reviewed_at=now(),reviewed_by=$2 WHERE id=$1 RETURNING ${dates}`,
      [revisionId, req.user.id]
    );
    await recordErpAudit(client, { actorId: req.user.id, action: 'review', entity: 'company_legal_revision',
      reference: revisionId, reason: 'Auditor reviewed operating legal profile' });
    return reviewed;
  });
  res.json(result);
}));

router.post('/revisions/:id/approve', route(async (req, res) => {
  requireApprover(req.user);
  const revisionId = id(req.params.id);
  const result = await companyTransaction(req.site, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(59210328,$1)', [req.site.companyId]);
    const { rows: [revision] } = await client.query(`
      SELECT ${dates},e.kind FROM company_legal_revisions r JOIN company_legal_entities e ON e.id=r.entity_id
      WHERE r.id=$1 FOR UPDATE OF r`, [revisionId]);
    if (!revision) throw fail(404, 'Legal profile not found.');
    if (revision.approved_at) return revision;
    if (revision.kind !== 'operating')
      throw fail(409, 'Approve the successor profile in its own company workspace after statutory onboarding.');
    if (!revision.reviewed_at || revision.reviewed_by === req.user.id || !(await client.query(
      "SELECT 1 FROM admin_users WHERE id=$1 AND role='auditor'", [revision.reviewed_by]
    )).rowCount) throw fail(409, 'An independent auditor must review the current draft before the owner can approve it.');
    if (req.body?.version !== revision.review_version) throw fail(409, 'The draft changed. Refresh before approving the current version.');
    if (!panPattern.test(revision.pan) || !revision.profile.registered_address)
      throw fail(400, 'A PAN and registered office address are required before approval.');
    const { rows: [legacy] } = await client.query('SELECT upper(trim(pan)) AS pan FROM company_settings ORDER BY id LIMIT 1');
    const { rows: [prior] } = await client.query(
      'SELECT pan FROM company_legal_revisions WHERE entity_id=$1 AND approved_at IS NOT NULL ORDER BY effective_on DESC LIMIT 1', [revision.entity_id]
    );
    const establishedPan = prior?.pan || legacy?.pan;
    if (panPattern.test(establishedPan || '') && establishedPan !== revision.pan)
      throw fail(409, 'This PAN belongs to a different legal entity. Record a successor and use a separate statutory workspace.');
    if ((await client.query(
      'SELECT 1 FROM company_legal_revisions WHERE entity_id=$1 AND effective_on=$2 AND approved_at IS NOT NULL',
      [revision.entity_id, revision.effective_on]
    )).rowCount) throw fail(409, 'An approved profile already exists for this effective date.');
    const { rows: [approved] } = await client.query(
      `UPDATE company_legal_revisions r SET approved_at=now(),approved_by=$2 WHERE id=$1 RETURNING ${dates}`,
      [revisionId, req.user.id]
    );
    await recordErpAudit(client, {
      actorId: req.user.id, action: 'approve', entity: 'company_legal_revision', reference: revisionId,
      updatedValues: { legal_name: revision.legal_name, effective_on: revision.effective_on }, reason: 'Approved operating legal profile'
    });
    return approved;
  });
  res.json(result);
}));

router.post('/revisions/:id/documents', upload, route(async (req, res) => {
  const revisionId = id(req.params.id);
  const label = text(req.body.label, 'document label', true, 150);
  if (!req.file || engineeringFileType(req.file, false) !== 'application/pdf')
    throw fail(400, 'Upload a valid registration PDF.');
  const filename = req.file.originalname.replace(/[\x00-\x1f\x7f/\\]/g, '').slice(0, 255);
  const row = await companyTransaction(req.site, async (client) => {
    if (!(await client.query('SELECT 1 FROM company_legal_revisions WHERE id=$1 FOR UPDATE', [revisionId])).rowCount)
      throw fail(404, 'Legal profile not found.');
    const { rows: [file] } = await client.query(`
      INSERT INTO company_registration_documents(revision_id,label,filename,contents,uploaded_by)
      VALUES($1,$2,$3,$4,$5) RETURNING id,filename,label`, [revisionId, label, filename, req.file.buffer, req.user.id]);
    await client.query(
      'UPDATE company_legal_revisions SET reviewed_at=NULL,reviewed_by=NULL,review_version=review_version+1 WHERE id=$1 AND approved_at IS NULL',
      [revisionId]
    );
    await recordErpAudit(client, {
      actorId: req.user.id, action: 'create', entity: 'company_registration_document', reference: file.id,
      updatedValues: { revisionId, label, filename }, reason: 'Upload company registration document'
    });
    return file;
  });
  res.status(201).json(row);
}));

router.get('/documents/:id/download', route(async (req, res) => {
  const { rows: [file] } = await companyTransaction(req.site, (client) =>
    client.query('SELECT filename,contents FROM company_registration_documents WHERE id=$1', [id(req.params.id)])
  );
  if (!file) throw fail(404, 'Registration document not found.');
  res.attachment(file.filename).type('application/octet-stream').set('X-Content-Type-Options', 'nosniff').send(file.contents);
}));

router.put('/entities/:id/transition', route(async (req, res) => {
  const entityId = id(req.params.id);
  const cutover = date(req.body.cutover_on, 'planned cutover date');
  const stock = text(req.body.stock_plan, 'inventory transfer plan', false, 4000);
  const assets = text(req.body.asset_plan, 'asset transfer plan', false, 4000);
  const balances = text(req.body.opening_balance_plan, 'opening balance plan', false, 4000);
  const reference = text(req.body.review_reference, 'review reference', false, 300);
  const draft = await companyTransaction(req.site, async (client) => {
    if (!(await client.query("SELECT 1 FROM company_legal_entities WHERE id=$1 AND kind='successor'", [entityId])).rowCount)
      throw fail(400, 'Choose a planned successor entity.');
    const { rows: [plan] } = await client.query(`
      INSERT INTO company_transition_plans(successor_id,cutover_on,stock_plan,asset_plan,opening_balance_plan,review_reference,recorded_by)
      VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(successor_id) DO UPDATE SET cutover_on=excluded.cutover_on,stock_plan=excluded.stock_plan,
        asset_plan=excluded.asset_plan,opening_balance_plan=excluded.opening_balance_plan,review_reference=excluded.review_reference,
        recorded_by=excluded.recorded_by,reviewed_by=NULL,reviewed_at=NULL,updated_at=now()
      RETURNING *,cutover_on::text AS cutover_on`, [entityId, cutover, stock, assets, balances, reference, req.user.id]);
    await recordErpAudit(client, {
      actorId: req.user.id, action: 'update', entity: 'company_transition_plan', reference: plan.id,
      updatedValues: { cutover_on: cutover, stock_plan: stock, asset_plan: assets, opening_balance_plan: balances, review_reference: reference },
      reason: 'Record proposed legal entity transition'
    });
    return plan;
  });
  res.json(draft);
}));

router.post('/entities/:id/transition/review', route(async (req, res) => {
  requireApprover(req.user);
  const plan = await companyTransaction(req.site, async (client) => {
    const { rows: [record] } = await client.query(`
      UPDATE company_transition_plans SET reviewed_by=$2,reviewed_at=now(),updated_at=now()
      WHERE successor_id=$1 AND btrim(review_reference)<>'' AND btrim(stock_plan)<>''
        AND btrim(asset_plan)<>'' AND btrim(opening_balance_plan)<>''
      RETURNING *,cutover_on::text AS cutover_on`, [id(req.params.id), req.user.id]);
    if (!record) throw fail(409, 'Record the stock, asset and opening balance plans and a review reference first.');
    await recordErpAudit(client, {
      actorId: req.user.id, action: 'review', entity: 'company_transition_plan', reference: record.id,
      updatedValues: { reviewed_at: record.reviewed_at }, reason: 'Review legal entity transition plan'
    });
    return record;
  });
  res.json(plan);
}));

router.use((error, req, res, next) => next(error instanceof multer.MulterError ? fail(400, 'Upload one PDF up to 10 MB.') : error));
export default router;
