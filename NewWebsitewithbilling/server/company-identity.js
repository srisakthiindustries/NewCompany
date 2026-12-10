// The existing CMS remains the brand source until an operating legal profile is approved.
const legacyFields = `jsonb_build_object(
  'brand_name',coalesce(nullif(cb.settings->>'display_name',''), c.company_name),
  'legal_name',coalesce(nullif(cb.settings->>'legal_name',''), c.company_name),
  'logo_url',c.logo_url,'tagline',c.tagline,'phone_primary',c.phone_primary,
  'email_primary',c.email_primary,'pan',c.pan,'state',c.state,'gstin',c.gstin,
  'registered_address',concat_ws(', ',nullif(c.address_line1,''),nullif(c.address_line2,''),nullif(c.city,''),nullif(c.state,''),nullif(c.postal_code,'')),
  'factory_address',cb.settings->>'factory_address','jurisdiction',cb.settings->>'jurisdiction',
  'bank_name',c.bank_name,'bank_account_no',c.bank_account_no,'bank_ifsc',c.bank_ifsc,'bank_branch',c.bank_branch
)`;

export async function freezeLegacyInvoiceIssuers(client, companyId) {
  await client.query(`
    WITH company AS (
      SELECT ${legacyFields} AS profile FROM company_settings c
      LEFT JOIN public."CompanyBranding" cb ON cb."companyId"=$1 ORDER BY c.id LIMIT 1
    ), invoices AS (
      SELECT i.id,company.profile || jsonb_build_object(
        'source','legacy_baseline',
        'gstin',coalesce(nullif(i.gst_details->>'supplier_gstin',''),company.profile->>'gstin'),
        'supplier_address',coalesce(nullif(i.gst_details->>'supplier_address',''),b.address,company.profile->>'registered_address'),
        'branch_name',b.name
      ) AS profile
      FROM billing_invoices i CROSS JOIN company
      LEFT JOIN erp_job_work_invoices e ON e.invoice_id=i.id
      LEFT JOIN company_branches b ON b.id=e.branch_id
      WHERE i.issuer_snapshot IS NULL
    )
    UPDATE billing_invoices i SET issuer_snapshot=invoices.profile
    FROM invoices WHERE i.id=invoices.id AND i.issuer_snapshot IS NULL`, [companyId]);
}

export async function invoiceIssuer(client, companyId, issuedOn, branchId) {
  await client.query('SELECT pg_advisory_xact_lock_shared(59210328,$1)', [companyId]);
  const { rows: [row] } = await client.query(`
    SELECT ${legacyFields} AS legacy,
      r.id AS revision_id,r.entity_id,r.legal_name,r.constitution,r.pan,r.gstin,r.profile,
      b.name AS branch_name,b.address AS branch_address,b.gstin AS branch_gstin
    FROM company_settings c
    LEFT JOIN public."CompanyBranding" cb ON cb."companyId"=$1
    LEFT JOIN company_branches b ON b.id=$3
    LEFT JOIN LATERAL (
      SELECT p.* FROM company_legal_revisions p JOIN company_legal_entities e ON e.id=p.entity_id
      WHERE e.kind='operating' AND p.approved_at IS NOT NULL AND p.effective_on<=$2
      ORDER BY p.effective_on DESC,p.id DESC LIMIT 1
    ) r ON true
    ORDER BY c.id LIMIT 1`, [companyId, issuedOn, branchId]);
  if (!row) return {};
  const profile = row.revision_id ? {
    ...row.legacy,
    ...Object.fromEntries(Object.entries(row.profile).filter(([field]) => !['directors', 'signature_reference'].includes(field))),
    source: 'approved_profile',
    entity_id: row.entity_id,
    revision_id: row.revision_id,
    legal_name: row.legal_name,
    constitution: row.constitution,
    pan: row.pan,
    gstin: row.gstin
  } : { ...row.legacy, source: 'company_settings' };
  return {
    ...profile,
    gstin: row.branch_gstin || profile.gstin || '',
    supplier_address: row.branch_address || profile.registered_address || '',
    branch_name: row.branch_name || '',
    branch_gstin: row.branch_gstin || ''
  };
}
