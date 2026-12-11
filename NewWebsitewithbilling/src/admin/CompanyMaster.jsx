import React, { useEffect, useState } from 'react';
import { api } from '../services/api';
import { request } from '../services/platform';

const path = 'company/legal';
const constitutions = {
  proprietorship: 'Sole Proprietorship',
  opc: 'One Person Company (OPC)',
  private_limited: 'Private Limited Company',
  partnership: 'Partnership',
  llp: 'Limited Liability Partnership (LLP)'
};
const sections = [
  ['Identity', [
    ['brand_name', 'Brand name'], ['logo_url', 'Logo URL'], ['pan', 'PAN'], ['tan', 'TAN'],
    ['gstin', 'GSTIN'], ['cin', 'CIN or LLPIN'], ['udyam', 'Udyam number'],
    ['directors', 'Proprietor, partner or director details', 'textarea']
  ]],
  ['Addresses and contact', [
    ['registered_address', 'Registered office address', 'textarea'], ['factory_address', 'Factory address', 'textarea'],
    ['state', 'State'], ['state_code', 'GST state code'], ['phone_primary', 'Contact number', 'tel'],
    ['email_primary', 'Email', 'email'], ['website', 'Website', 'url']
  ]],
  ['Finance and signing', [
    ['bank_name', 'Bank'], ['bank_account_no', 'Account number'], ['bank_ifsc', 'IFSC'], ['bank_branch', 'Bank branch'],
    ['financial_year', 'Financial year'], ['signature_reference', 'Digital signature configuration reference']
  ]]
];
const today = () => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date());

function defaults(settings) {
  return {
    effective_on: today(),
    legal_name: settings?.legal_name || settings?.company_name || '',
    ...Object.fromEntries(sections.flatMap(([, fields]) => fields.map(([key]) => [key, settings?.[key] ?? '']))),
    brand_name: settings?.brand_name || settings?.company_name || '',
    registered_address: [settings?.address_line1, settings?.address_line2, settings?.city, settings?.state, settings?.postal_code].filter(Boolean).join(', '),
    state_code: settings?.gstin?.slice(0, 2) || ''
  };
}

export default function CompanyMaster({ canApprove, auditor = false, onBrandRefresh }) {
  const [data, setData] = useState(null);
  const [entityId, setEntityId] = useState(null);
  const [revisionId, setRevisionId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [creatingEntity, setCreatingEntity] = useState(false);
  const [editingTransition, setEditingTransition] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    request(path).then(setData).catch((err) => setError(err.message));
  }, []);

  const entity = data?.entities.find((row) => row.id === entityId) || data?.entities[0];
  const revisions = data?.revisions.filter((row) => row.entity_id === entity?.id) ?? [];
  const revision = revisions.find((row) => row.id === revisionId) || revisions[0];
  const documents = data?.documents.filter((file) => file.revision_id === revision?.id) ?? [];
  const transition = data?.transitions.find((plan) => plan.successor_id === entity?.id);

  async function run(operation, message) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const messageOverride = await operation();
      setData(await request(path));
      setNotice(typeof messageOverride === 'string' ? messageOverride : message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function startRevision() {
    const startingValues = revision ? {
      ...revision.profile, legal_name: revision.legal_name, constitution: revision.constitution,
      pan: revision.pan, gstin: revision.gstin, registered_on: revision.registered_on
    } : entity.kind === 'operating' ? defaults(data.settings) : {
      brand_name: defaults(data.settings).brand_name
    };
    setDraft({ ...startingValues, effective_on: today() });
  }

  function editRevision() {
    setDraft({ ...revision.profile, ...revision });
  }

  function inviteAuditor(email, form) {
    return run(async () => {
      const result = await request(path + '/auditors', 'POST', { email });
      form?.reset();
      return result.invitation_status === 'Delivery failed'
        ? 'The invitation email could not be sent. You can resend it from this list.'
        : 'Auditor invitation emailed.';
    });
  }

  function deleteDraft() {
    const warning = documents.length ? ' Its attached registration documents will also be deleted.' : '';
    if (!window.confirm(`Delete the draft legal profile for ${revision.legal_name} (${revision.effective_on})?${warning}`)) return;
    return run(async () => {
      await request(`${path}/revisions/${revision.id}`, 'DELETE');
      setRevisionId(null);
    }, 'Draft legal profile deleted.');
  }

  async function download(file) {
    try {
      const response = await fetch(`/api/v1/${path}/documents/${file.id}/download`, { headers: api.authHeaders() });
      if (!response.ok) throw new Error('Could not download the registration document.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = file.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="platform-panel space-y-4">
      <h2>Company Master</h2>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!data && !error && <p role="status">Loading legal entities…</p>}
      {data && (
        <>
          {canApprove && <details>
            <summary>Auditor accounts</summary>
            {data.auditors?.length > 0 && <ul className="space-y-2">{data.auditors.map((account) => <li key={account.id} className="flex flex-wrap items-center gap-2">
              <span>{account.email} · {account.invitation_status}</span>
              {account.portal_password_pending && <button type="button" disabled={busy} onClick={() => inviteAuditor(account.email)}>Resend invitation</button>}
            </li>)}</ul>}
            <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              inviteAuditor(new FormData(form).get('email'), form);
            }}>
              <label>Auditor email <input name="email" type="email" required maxLength={100} autoComplete="off" /></label>
              <button disabled={busy}>Send auditor invitation</button>
            </form>
          </details>}
          <div className="flex flex-wrap items-end gap-3">
            {entity && (
              <label>Legal entity <select value={entity.id} onChange={(event) => {
                setEntityId(Number(event.target.value));
                setRevisionId(null);
                setDraft(null);
                setEditingTransition(false);
              }} disabled={busy}>
                {data.entities.map((row) => (
                  <option key={row.id} value={row.id}>{row.label} · {row.status}</option>
                ))}
              </select></label>
            )}
            {!auditor && !creatingEntity && <button type="button" onClick={() => setCreatingEntity(true)} disabled={busy}>
              {entity ? 'Add successor entity' : 'Set up operating entity'}
            </button>}
          </div>
          {creatingEntity && <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
            event.preventDefault();
            const fields = Object.fromEntries(new FormData(event.currentTarget));
            run(async () => {
              const record = await request(path + '/entities', 'POST', fields);
              setEntityId(record.id);
              setRevisionId(null);
              setDraft(null);
              setEditingTransition(false);
              setCreatingEntity(false);
            }, 'Legal entity added.');
          }}>
            <label>Entity label <input name="label" required maxLength={255} defaultValue={entity ? '' : data.settings?.company_name || ''} /></label>
            <button disabled={busy}>Save entity</button>
            <button type="button" onClick={() => setCreatingEntity(false)}>Cancel</button>
          </form>}
          {entity && (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <h3>Legal profiles · {entity.label}</h3>
                {!auditor && <button type="button" onClick={startRevision} disabled={busy}>Add profile revision</button>}
              </div>
              {!!revisions.length && <div className="overflow-x-auto"><table>
                <thead><tr>{['Effective date', 'Registered name', 'Constitution', 'GSTIN', 'Status', 'Action'].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
                <tbody>{revisions.map((row) => (
                  <tr key={row.id}>
                    <td>{row.effective_on}</td><td>{row.legal_name}</td><td>{constitutions[row.constitution]}</td><td>{row.gstin || '—'}</td>
                    <td>{row.approved_at ? `Approved · ${row.approved_by_name || 'Owner'}` : row.reviewed_at ? 'Pending owner approval' : 'Draft'}</td>
                    <td><button type="button" onClick={() => { setRevisionId(row.id); setDraft(null); }} disabled={busy}>Details</button></td>
                  </tr>
                ))}</tbody>
              </table></div>}
              {draft && <form key={draft.id || 'new-profile'} className="office-record-form" onSubmit={(event) => {
                event.preventDefault();
                const body = Object.fromEntries(new FormData(event.currentTarget));
                const target = `${path}/entities/${entity.id}/revisions`;
                run(async () => {
                  const saved = await request(draft.id ? `${target}/${draft.id}` : target, draft.id ? 'PATCH' : 'POST', body);
                  setRevisionId(saved.id);
                  setDraft(null);
                }, 'Draft legal profile saved.');
              }}>
                <fieldset className="office-form-section" disabled={busy}>
                  <legend>Registration</legend>
                  <label>Registered legal name <input name="legal_name" required defaultValue={draft.legal_name ?? ''} /></label>
                  <label>Business constitution <select name="constitution" required defaultValue={draft.constitution ?? ''}>
                    <option value="">Select constitution</option>
                    {Object.entries(constitutions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select></label>
                  <label>Registration date <input name="registered_on" type="date" defaultValue={draft.registered_on ?? ''} /></label>
                  <label>Effective date <input name="effective_on" type="date" required defaultValue={draft.effective_on} /></label>
                </fieldset>
                {sections.map(([label, fields]) => <fieldset key={label} className="office-form-section" disabled={busy}>
                  <legend>{label}</legend>
                  {fields.map(([key, name, type]) => (
                    <label key={key}>{name}{' '}
                      {type === 'textarea'
                        ? <textarea name={key} defaultValue={draft[key] ?? ''} rows={2} />
                        : <input name={key} type={type || 'text'} required={key === 'brand_name'} defaultValue={draft[key] ?? ''} />}
                    </label>
                  ))}
                </fieldset>)}
                <div className="office-form-actions">
                  <button disabled={busy}>Save draft</button>
                  <button type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
                </div>
              </form>}
              {revision && !draft && <div className="space-y-3">
                <h4>{revision.legal_name} · {revision.effective_on}</h4>
                <dl className="grid gap-2 sm:grid-cols-2">
                  {sections.flatMap(([, fields]) => fields.map(([key, label]) => (
                    revision.profile[key] && <div key={key}><dt className="font-semibold">{label}</dt><dd>{revision.profile[key]}</dd></div>
                  )))}
                  <div><dt className="font-semibold">PAN</dt><dd>{revision.pan || '—'}</dd></div>
                  <div><dt className="font-semibold">GSTIN</dt><dd>{revision.gstin || '—'}</dd></div>
                  <div><dt className="font-semibold">Registration date</dt><dd>{revision.registered_on || '—'}</dd></div>
                </dl>
                {revision.reviewed_at && <p>Reviewed by {revision.reviewed_by_name || 'auditor'}</p>}
                {!revision.approved_at && <div className="flex flex-wrap gap-3">
                  {!auditor && <button type="button" onClick={editRevision} disabled={busy}>Edit draft</button>}
                  {!auditor && <button type="button" onClick={deleteDraft} disabled={busy}>Delete draft</button>}
                  {auditor && !revision.reviewed_at && entity.kind === 'operating' && <button type="button" disabled={busy} onClick={() => run(() =>
                    request(`${path}/revisions/${revision.id}/review`, 'POST', { version: revision.review_version })
                  , 'Auditor review recorded.')}>Confirm auditor review</button>}
                  {canApprove && revision.reviewed_at && entity.kind === 'operating' && <button type="button" disabled={busy} onClick={() => run(async () => {
                    await request(`${path}/revisions/${revision.id}/approve`, 'POST', { version: revision.review_version });
                    await onBrandRefresh?.();
                  }, 'Legal profile approved.')}>Approve as owner</button>}
                </div>}
                <h4>Registration documents</h4>
                {documents.map((file) => (
                  <button type="button" key={file.id} onClick={() => download(file)}>Download {file.label} · {file.filename}</button>
                ))}
                {!auditor && <form key={revision.id} className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const body = new FormData(form);
                  run(async () => {
                    await request(`${path}/revisions/${revision.id}/documents`, 'POST', body);
                    form.reset();
                  }, 'Registration document uploaded.');
                }}>
                  <label>Document label <input name="label" required maxLength={150} /></label>
                  <label>Registration PDF <input name="file" type="file" accept=".pdf" required /></label>
                  <button disabled={busy}>Attach PDF</button>
                </form>}
              </div>}
              {!auditor && entity.kind === 'successor' && (
                <div className="space-y-3">
                  <h3>Legal entity transition plan</h3>
                  {transition && <p>{transition.cutover_on} · {transition.reviewed_at ? 'Reviewed' : 'Draft'} · {transition.review_reference}</p>}
                  {!editingTransition && <button type="button" disabled={busy} onClick={() => setEditingTransition(true)}>
                    {transition ? 'Edit transition plan' : 'Add transition plan'}
                  </button>}
                  {editingTransition && <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
                    event.preventDefault();
                    const body = Object.fromEntries(new FormData(event.currentTarget));
                    run(async () => {
                      await request(`${path}/entities/${entity.id}/transition`, 'PUT', body);
                      setEditingTransition(false);
                    }, 'Transition plan saved.');
                  }}>
                    <label>Planned cutover <input name="cutover_on" type="date" required defaultValue={transition?.cutover_on ?? ''} /></label>
                    <label>Approval reference <input name="review_reference" defaultValue={transition?.review_reference ?? ''} /></label>
                    <label>Stock transfer plan <textarea name="stock_plan" defaultValue={transition?.stock_plan ?? ''} /></label>
                    <label>Asset transfer plan <textarea name="asset_plan" defaultValue={transition?.asset_plan ?? ''} /></label>
                    <label>Opening balance plan <textarea name="opening_balance_plan" defaultValue={transition?.opening_balance_plan ?? ''} /></label>
                    <button disabled={busy}>Save transition plan</button>
                  </form>}
                  {canApprove && transition && !transition.reviewed_at && !editingTransition &&
                    <button type="button" disabled={busy} onClick={() => run(() =>
                      request(`${path}/entities/${entity.id}/transition/review`, 'POST', {}), 'Transition plan reviewed.'
                    )}>Mark plan reviewed</button>}
                </div>
              )}
            </>
          )}
          {!auditor && <h3>Operating branches</h3>}
          {!auditor && (data.branches.length > 0 ? <ul>
            {data.branches.map((branch) => <li key={branch.id}>{branch.name} · {branch.address}{branch.gstin && ` · ${branch.gstin}`}</li>)}
          </ul> : <p>No branches configured.</p>)}
        </>
      )}
    </section>
  );
}
