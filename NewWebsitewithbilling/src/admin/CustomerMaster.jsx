import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CreditCard, FileText, MapPin, Plus, Search, ShieldCheck, UserRound } from 'lucide-react';
import { request } from '../services/platform';
import { gstTreatment, gstTreatments, isSez, requiresGstin } from '../services/gst-treatments';
import GstDocuments from './GstDocuments';

const contactFields = [
  ['contact_person', 'Contact person'],
  ['company_name', 'Company name'],
  ['customer_name', 'Display name'],
  ['email', 'Email', 'email'],
  ['phone', 'Phone', 'tel'],
  ['customer_code', 'Customer code']
];
const billingFields = [
  ['pan', 'PAN'],
  ['state', 'State'],
  ['state_code', 'State code'],
  ['credit_period_days', 'Credit period (days)', 'number'],
  ['opening_outstanding', 'Opening outstanding (INR)', 'number']
];
const paymentTerms = ['Advance Payment', 'Due on Receipt', 'Net 7', 'Net 15', 'Net 30', 'Net 45', 'Net 60', 'Net 90', 'End of Month'];
const editorTabs = [
  { id: 'billing', label: 'Tax & billing', icon: CreditCard },
  { id: 'addresses', label: 'Addresses', icon: MapPin },
  { id: 'portal', label: 'Portal & status', icon: ShieldCheck },
  { id: 'documents', label: 'GST documents', icon: FileText }
];
const domesticFields = [['place_of_supply_code', 'Default place of supply (GST code)']];
const exportFields = [['country', 'Country code'], ['currency', 'Invoice currency'], ['iec', 'IEC reference'], ['incoterms', 'Incoterms']];
const sezFields = [['sez_registration', 'SEZ registration'], ['sez_approval', 'SEZ Letter of Approval'], ['sez_operations', 'Authorised operations document']];
const lutField = ['lut_reference', 'Party LUT reference'];
const merchantField = ['merchant_registration', 'Merchant exporter registration'];
const frequencies = {
  first_half: 'First half of month',
  second_half: 'Second half of month',
  fortnightly: 'Fortnightly',
  monthly: 'Monthly',
  custom_range: 'Custom date range',
  individual_challan: 'Individual Delivery Challan billing'
};
const emptyCustomer = { active: true, shipping_addresses: [] };
const inputClass =
  'w-full rounded-lg border border-slate-600 bg-steel-950 px-3 py-2';
const pageSize = 15;
const portalFields = {
  quotations: 'Branded quotations',
  work_orders: 'Work orders',
  materials: 'Customer material',
  production: 'Production progress',
  dispatch: 'Delivery Challans',
  invoices: 'GST invoices and annexures',
  payments: 'Payment status and receipts'
};

export default function CustomerMaster({ viewRequest, setViewRequest, vendor = false }) {
  const entity = vendor ? 'vendor' : 'customer';
  const entityTitle = vendor ? 'Vendor' : 'Customer';
  const path = vendor ? 'billing/vendors' : 'billing/customers';
  const normalize = (row) => vendor ? { ...row, customer_name: row.vendor_name, customer_code: row.vendor_code } : row;
  const [customers, setCustomers] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [draft, setDraft] = useState(null);
  const [editorTab, setEditorTab] = useState(editorTabs[0].id);
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [gstLookup, setGstLookup] = useState(null);
  const [lookingUpGst, setLookingUpGst] = useState(false);
  const [notice, setNotice] = useState('');
  const editorRef = useRef(null);
  const headingRef = useRef(null);
  const gstRequest = useRef(0);
  const editorOpen = draft !== null;

  useEffect(() => {
    Promise.all([request(path), vendor ? Promise.resolve([]) : request('upload/accounts')])
      .then(([result, users]) => {
        setCustomers(result.data.map(normalize));
        setAccounts(users.filter((user) => user.role === 'customer'));
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [path, vendor]);

  const resetGstLookup = useCallback(() => {
    gstRequest.current++;
    setGstLookup(null);
    setLookingUpGst(false);
  }, []);

  const edit = useCallback((customer) => {
    setNotice('');
    setFormError('');
    resetGstLookup();
    setEditorTab(editorTabs[0].id);
    setDraft({
      ...customer,
      gst_treatment: gstTreatment(customer.gst_treatment) || customer.gst_treatment,
      shipping_addresses: customer.shipping_addresses.length
        ? customer.shipping_addresses
        : customer.shipping_address
          ? [customer.shipping_address]
          : []
    });
  }, [resetGstLookup]);

  const closeEditor = useCallback(() => {
    setDraft(null);
    setFormError('');
    resetGstLookup();
  }, [resetGstLookup]);

  useEffect(() => {
    if (!viewRequest || saving) return;
    if (viewRequest === 'add') edit(emptyCustomer);
    else closeEditor();
    setViewRequest(null);
  }, [viewRequest, saving, edit, closeEditor, setViewRequest]);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.scrollIntoView({ block: 'start' });
  }, [editorOpen]);

  function change(key, value) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function changeGstin(value) {
    const gstin = value.toUpperCase();
    if (gstLookup?.fields?.gstin === gstin.trim()) {
      change('gstin', gstin);
      return;
    }
    setDraft((current) => {
      const next = { ...current, gstin };
      for (const [key, imported] of Object.entries(gstLookup?.fields ?? {})) {
        if (key !== 'gstin' && current[key] === imported) next[key] = '';
      }
      return next;
    });
    setGstLookup(null);
  }

  async function prefillGst() {
    const requestId = ++gstRequest.current;
    setLookingUpGst(true);
    setFormError('');
    try {
      const result = await request('billing/customers/gst-lookup', 'POST', { gstin: draft.gstin });
      if (requestId !== gstRequest.current) return;
      result.fields.gst_treatment = gstTreatment(result.fields.gst_treatment);
      const fields = Object.fromEntries(Object.entries(result.fields).filter(
        ([key, value]) => value && (key === 'gstin' || !String(draft[key] ?? '').trim())
      ));
      setDraft((current) => ({ ...current, ...fields }));
      setGstLookup({ ...result, fields: { ...gstLookup?.fields, ...fields } });
    } catch (error) {
      if (requestId === gstRequest.current)
        setGstLookup((previous) => ({ ...previous, error: error.message }));
    } finally {
      if (requestId === gstRequest.current) setLookingUpGst(false);
    }
  }

  function renderField([key, label, type = 'text']) {
    const required = key === 'customer_name';
    return (
      <label key={key} className="customer-editor-field">
        <span>{vendor && key === 'customer_code' ? 'Vendor code' : label}{required && <span className="text-[var(--office-danger)]"> *</span>}</span>
        <input
          type={type}
          required={required}
          placeholder={key === 'customer_code' && !draft.id ? 'Generated on save if left blank' : undefined}
          min={key === 'credit_period_days' ? 0 : undefined}
          step={key === 'opening_outstanding' ? '0.01' : undefined}
          value={draft[key] ?? ''}
          onChange={(event) => change(key, event.target.value)}
        />
      </label>
    );
  }

  function renderProfileField([key, label]) {
    return (
      <label key={key} className="customer-editor-field">
        <span>{label}</span>
        <input value={draft.gst_profile?.[key] ?? ''} onChange={(event) =>
          change('gst_profile', { ...draft.gst_profile, [key]: event.target.value })
        } />
      </label>
    );
  }

  function handleTabKey(event, index) {
    const last = editorTabs.length - 1;
    const positions = {
      ArrowRight: (index + 1) % editorTabs.length,
      ArrowLeft: (index + last) % editorTabs.length,
      Home: 0,
      End: last
    };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    const next = editorTabs[positions[event.key]];
    setEditorTab(next.id);
    editorRef.current.querySelector(`#customer-tab-${next.id}`).focus();
  }

  async function save(event) {
    event.preventDefault();
    if (lookingUpGst) return;
    setSaving(true);
    setFormError('');
    try {
      const { id, ...details } = draft;
      const result = await request(
        path + (id ? '/' + id : ''),
        id ? 'PATCH' : 'POST',
        vendor ? { ...details, vendor_name: details.customer_name, vendor_code: details.customer_code } : details
      );
      setCustomers((current) => [
        ...current.filter((customer) => customer.id !== result.data.id),
        normalize(result.data)
      ]);
      setNotice(result.message);
      closeEditor();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (draft) {
    const savedPaymentTerm = customers.find((row) => row.id === draft.id)?.payment_terms;
    return (
      <section ref={editorRef} className="customer-editor" aria-labelledby="customer-editor-title">
        <form onSubmit={save}>
          <header className="customer-editor-header">
            <span className="customer-editor-mark">
              <UserRound size={20} aria-hidden="true" />
            </span>
            <h2 id="customer-editor-title" ref={headingRef} tabIndex={-1} className="scroll-mt-20">
                {draft.id ? 'Edit ' + entity : 'New ' + entity}
            </h2>
            <button
              type="button"
              className="customer-editor-back"
              aria-label={`Back to ${entity}s`}
              disabled={saving}
              onClick={closeEditor}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              <span>Back<span className="customer-editor-back-detail"> to {entity}s</span></span>
            </button>
          </header>
          <div className="customer-editor-body">
            <div className="customer-editor-gst">
              <div className="customer-editor-gst-controls">
                <label className="customer-editor-field">
                  <span>GSTIN{requiresGstin(draft.gst_treatment) && ' *'}</span>
                  <input
                    value={draft.gstin ?? ''}
                    onChange={(event) => changeGstin(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return;
                      event.preventDefault();
                      if (draft.gstin?.trim() && !saving && !lookingUpGst) prefillGst();
                    }}
                    maxLength={15}
                    spellCheck={false}
                    required={requiresGstin(draft.gst_treatment)}
                    disabled={saving || lookingUpGst}
                  />
                </label>
                <button
                  type="button"
                  onClick={prefillGst}
                  disabled={!draft.gstin?.trim() || saving || lookingUpGst}
                >
                  <Search size={15} aria-hidden="true" />
                  {lookingUpGst ? 'Looking up…' : 'Prefill from GSTIN'}
                </button>
              </div>
              {gstLookup?.error ? <p role="alert">{gstLookup.error}</p> : gstLookup && (
                <p role="status">
                  {gstLookup.mode === 'sandbox' ? 'Sandbox result' : 'GST registry result'}
                  {gstLookup.registration_status && ` · Registration status: ${gstLookup.registration_status}`}
                  . Review the customer details before saving.
                </p>
              )}
            </div>
            <fieldset className="customer-editor-section" disabled={saving || lookingUpGst}>
              <legend>Contact details</legend>
              {!vendor && draft.customer_type && (
                <p className="mb-3 capitalize">Customer type · {draft.customer_type}</p>
              )}
              <div className="customer-editor-fields">
                {contactFields.filter(([key]) => draft.customer_type !== 'individual' || key !== 'company_name').map(renderField)}
              </div>
            </fieldset>

                <div className="customer-editor-tabs" role="tablist" aria-label={entityTitle + ' details'}>
              {editorTabs.map(({ id, label, icon: Icon }, index) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  id={`customer-tab-${id}`}
                  aria-selected={editorTab === id}
                  aria-controls={`customer-panel-${id}`}
                  tabIndex={editorTab === id ? 0 : -1}
                  onClick={() => setEditorTab(id)}
                  onKeyDown={(event) => handleTabKey(event, index)}
                >
                  <Icon size={16} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>

            {editorTabs.map(({ id }) => (
              <div
                key={id}
                role="tabpanel"
                id={`customer-panel-${id}`}
                aria-labelledby={`customer-tab-${id}`}
                hidden={editorTab !== id}
                className="customer-editor-panel"
              >
                {editorTab === id && (
                  <fieldset className="customer-editor-fields" disabled={saving || lookingUpGst}>
                    {id === 'billing' && (
                      <>
                          <label className="customer-editor-field">
                            <span>GST treatment</span>
                            <select value={draft.gst_treatment ?? ''} onChange={(event) => change('gst_treatment', event.target.value)}>
                              <option value="">Select GST treatment</option>
                              {draft.gst_treatment && !Object.hasOwn(gstTreatments, draft.gst_treatment) && (
                                <option value={draft.gst_treatment}>{draft.gst_treatment}</option>
                              )}
                              {Object.entries(gstTreatments).map(([key, label]) => (
                                <option key={key} value={key}>{vendor && key === 'overseas' ? 'Overseas / Import Vendor' : label}</option>
                              ))}
                            </select>
                          </label>
                        <label className="customer-editor-field">
                          <span>Payment terms</span>
                          <select
                            value={draft.payment_terms ?? ''}
                            onChange={(event) => change('payment_terms', event.target.value)}
                          >
                            <option value="">Select payment terms</option>
                            {savedPaymentTerm && !paymentTerms.includes(savedPaymentTerm) && (
                              <option value={savedPaymentTerm}>{savedPaymentTerm}</option>
                            )}
                            {paymentTerms.map((term) => <option key={term} value={term}>{term}</option>)}
                          </select>
                        </label>
                        {billingFields.map(renderField)}
                          {(draft.gst_treatment === 'overseas' ? exportFields : domesticFields).map(renderProfileField)}
                          {isSez(draft.gst_treatment) && [...sezFields, lutField].map(renderProfileField)}
                          {draft.gst_treatment === 'overseas' && !vendor && renderProfileField(lutField)}
                          {draft.gst_treatment === 'merchant_exporter' && renderProfileField(merchantField)}
                          {!vendor && <label className="customer-editor-field">
                          <span>Billing frequency</span>
                          <select
                            value={draft.billing_frequency ?? ''}
                            onChange={(event) => change('billing_frequency', event.target.value)}
                          >
                            <option value="">Select frequency</option>
                            {Object.entries(frequencies).map(([key, label]) => (
                              <option key={key} value={key}>{label}</option>
                            ))}
                          </select>
                          </label>}
                      </>
                    )}
                    {id === 'addresses' && (
                      <>
                        <label className="customer-editor-field">
                          <span>Billing address</span>
                          <textarea
                            rows={3}
                            value={draft.billing_address ?? ''}
                            onChange={(event) => change('billing_address', event.target.value)}
                          />
                        </label>
                        <fieldset className="customer-editor-shipping">
                          <legend>Shipping addresses</legend>
                          {draft.shipping_addresses.map((address, index) => (
                            <div className="flex items-start gap-3" key={index}>
                              <textarea
                                aria-label={`Shipping address ${index + 1}`}
                                rows={2}
                                value={address}
                                onChange={(event) =>
                                  change('shipping_addresses', draft.shipping_addresses.map(
                                    (current, i) => i === index ? event.target.value : current
                                  ))
                                }
                              />
                              <button
                                type="button"
                                aria-label={`Remove shipping address ${index + 1}`}
                                className="underline"
                                onClick={() =>
                                  change('shipping_addresses', draft.shipping_addresses.filter((_, i) => i !== index))
                                }
                              >
                                Remove
                              </button>
                            </div>
                          ))}
                          <button
                            type="button"
                            className="customer-editor-add-address"
                            onClick={() => change('shipping_addresses', [...draft.shipping_addresses, ''])}
                          >
                            <Plus size={15} aria-hidden="true" />
                            Add address
                          </button>
                        </fieldset>
                      </>
                    )}
                    {id === 'portal' && (
                      <>
                        {!vendor && <label className="customer-editor-field">
                          <span>Customer portal account</span>
                          <select
                            value={draft.portal_user_id ?? ''}
                            onChange={(event) => change('portal_user_id', event.target.value)}
                          >
                            <option value="">Choose an account</option>
                            {accounts.map((account) => (
                              <option key={account.id} value={account.id}>{account.username}</option>
                            ))}
                          </select>
                        </label>}
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={draft.active}
                            onChange={(event) => change('active', event.target.checked)}
                          />
                            Active {entity}
                        </label>
                          {!vendor && draft.portal_user_id && (
                          <fieldset className="grid gap-2 sm:grid-cols-2">
                            <legend className="mb-2 font-semibold">Show in the customer portal</legend>
                            {Object.entries(portalFields).map(([key, label]) => (
                              <label className="flex items-center gap-2" key={key}>
                                <input
                                  type="checkbox"
                                  checked={draft.erp_portal_visibility?.[key] === true}
                                  onChange={(event) =>
                                    change('erp_portal_visibility', {
                                      ...draft.erp_portal_visibility,
                                      [key]: event.target.checked
                                    })
                                  }
                                />
                                {label}
                              </label>
                            ))}
                          </fieldset>
                        )}
                      {id === 'documents' && (draft.id
                        ? <GstDocuments key={draft.id} kind={entity + 's'} id={draft.id} />
                        : <p>Save this {entity} before adding GST documents.</p>)}
                      </>
                    )}
                  </fieldset>
                )}
              </div>
            ))}
          </div>
          <footer className="customer-editor-footer">
            {formError && <p role="alert">{formError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={saving} onClick={closeEditor}>Cancel</button>
              <button type="submit" disabled={saving || lookingUpGst}>
                  {saving ? 'Saving…' : (draft.id ? 'Update ' : 'Save ') + entity}
              </button>
            </div>
          </footer>
        </form>
      </section>
    );
  }

  const search = filter.trim().toLowerCase();
  const matches = customers
    .filter((customer) =>
      [
        customer.customer_code,
        customer.company_name,
        customer.customer_name,
        customer.customer_type,
        customer.gstin,
        customer.email
      ].some((value) => value?.toLowerCase().includes(search))
    )
    .sort((a, b) => a.customer_name.localeCompare(b.customer_name));

  return (
    <section className="platform-panel office-record-view" aria-labelledby="customer-master-heading">
      <div className="office-section-heading">
        <h2 id="customer-master-heading" ref={headingRef} tabIndex={-1} className="scroll-mt-24">
          {entityTitle} Master
        </h2>
        <button
          type="button"
          className="office-button office-primary"
          onClick={() => edit(emptyCustomer)}
          disabled={loading || saving}
        >
          <Plus size={17} aria-hidden="true" />
          Add {entity}
        </button>
      </div>
      {error && (
        <p role="alert" className="font-medium">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <label className="block max-w-md">
        Search {entity}s
        <input
          className={inputClass}
          type="search"
          placeholder={`Search ${entity}s by name, code, or GSTIN`}
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
            setPage(0);
          }}
        />
      </label>
      {loading ? (
        <p role="status">Loading {entity}s…</p>
      ) : matches.length ? (
        <>
          <div className="office-table-scroll" role="region" aria-label={`${entityTitle} records`} tabIndex={0}>
            <table className="office-record-table">
              <thead>
                <tr>
                  {[
                    'Code',
                    entityTitle,
                    'GSTIN',
                    'GST treatment',
                    'Status',
                    'Actions'
                  ].map((label) => (
                    <th scope="col" className="px-3 py-2" key={label}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matches
                  .slice(page * pageSize, (page + 1) * pageSize)
                  .map((customer) => (
                    <tr key={customer.id}>
                      <td className="px-3 py-2">
                        {customer.customer_code || '—'}
                      </td>
                      <td className="px-3 py-2">
                        {customer.company_name || customer.customer_name}
                        {!vendor && customer.customer_type && (
                          <span className="block text-xs capitalize text-[var(--office-muted)]">{customer.customer_type}</span>
                        )}
                      </td>
                      <td className="px-3 py-2">{customer.gstin || '—'}</td>
                      <td className="px-3 py-2">
                        {gstTreatments[gstTreatment(customer.gst_treatment)] || customer.gst_treatment || '—'}
                      </td>
                      <td className="px-3 py-2">
                        <span className="office-record-status" data-state={customer.active ? 'Active' : 'Inactive'}>
                          {customer.active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          className="office-record-link"
                          aria-label={'Edit ' + customer.customer_name}
                          onClick={() => edit(customer)}
                          disabled={saving}
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {matches.length > pageSize && (
            <div className="flex items-center gap-4">
              <button
                type="button"
                disabled={page === 0}
                className="underline disabled:opacity-50"
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              <span>
                Page {page + 1} of {Math.ceil(matches.length / pageSize)}
              </span>
              <button
                type="button"
                disabled={(page + 1) * pageSize >= matches.length}
                className="underline disabled:opacity-50"
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          )}
        </>
      ) : (
        !error && <p>No {entity}s found.</p>
      )}
    </section>
  );
}
