import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import ErpCommercialFiles from './ErpCommercialFiles';

const endpoint = 'erp/customer-agreements';
const terms = {
  commercial_terms: 'Commercial terms',
  quality_requirements: 'Quality requirements',
  delivery_commitments: 'Delivery commitments',
  confidentiality_requirements: 'Confidentiality requirements'
};
const dateFields = {
  agreement_date: 'Agreement date',
  effective_on: 'Effective date',
  expires_on: 'Expiry date (optional)'
};
const india = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeZone: 'UTC'
});
const printDate = (value) =>
  value ? india.format(new Date(`${value}T00:00:00Z`)) : 'No expiry';

export default function ErpAgreements() {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    Promise.all([request(endpoint), request('billing/customers')])
      .then(([agreements, customers]) =>
        setData({
          agreements,
          customers: customers.data.filter((row) => row.active)
        })
      )
      .catch((err) => setError(err.message));
  }, []);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await request(
        endpoint,
        'POST',
        Object.fromEntries(new FormData(event.currentTarget))
      );
      setCreating(false);
      setStatus('');
      const agreements = await request(endpoint);
      setData((current) => ({ ...current, agreements }));
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="platform-panel space-y-4">
      <h2>Customer agreements</h2>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading agreements…</p>}
      <p>
        Record agreements and review those expiring within 30 days. Link an
        applicable agreement when entering a customer PO.
      </p>
      <button
        type="button"
        disabled={!data?.customers.length || creating}
        onClick={() => setCreating(true)}
      >
        Add agreement
      </button>
      {creating && (
        <form onSubmit={save}>
          <fieldset className="grid gap-2 sm:grid-cols-2" disabled={saving}>
            <legend>New customer agreement</legend>
            <label>
              Customer{' '}
              <select name="customer_id" defaultValue="" required>
                <option value="">Choose a customer</option>
                {data.customers.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.company_name || row.customer_name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Agreement number{' '}
              <input name="agreement_number" required maxLength={160} />
            </label>
            {Object.entries(dateFields).map(([name, label]) => (
              <label key={name}>
                {label}{' '}
                <input
                  name={name}
                  type="date"
                  required={name !== 'expires_on'}
                />
              </label>
            ))}
            {Object.entries(terms).map(([name, label]) => (
              <label key={name}>
                {label} <textarea name={name} maxLength={4000} />
              </label>
            ))}
            <div className="flex gap-2">
              <button type="submit">
                {saving ? 'Saving…' : 'Save agreement'}
              </button>
              <button type="button" onClick={() => setCreating(false)}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {data && (
        <label>
          Renewal status{' '}
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">All statuses</option>
            {['Active', 'Renewal due', 'Upcoming', 'Expired'].map((label) => (
              <option key={label}>{label}</option>
            ))}
          </select>
        </label>
      )}
      {data?.agreements
        .filter((row) => !status || row.renewal_status === status)
        .map((row) => (
          <details key={row.id} className="border-t py-2">
            <summary>
              {row.agreement_number} · {row.customer_name} ·{' '}
              {row.renewal_status}
            </summary>
            <p>
              Agreement date {printDate(row.agreement_on)}. Effective{' '}
              {printDate(row.effective_date)}.{' '}
              {row.expiry_date
                ? `Expires ${printDate(row.expiry_date)}.`
                : 'No expiry date.'}
            </p>
            <p>{row.linked_orders} linked purchase orders</p>
            <dl>
              {Object.entries(terms)
                .filter(([name]) => row[name])
                .map(([name, label]) => (
                  <div key={name}>
                    <dt>{label}</dt>
                    <dd className="whitespace-pre-wrap">{row[name]}</dd>
                  </div>
                ))}
            </dl>
            <ErpCommercialFiles kind="agreements" recordId={row.id} />
          </details>
        ))}
      {data &&
        !data.agreements.some(
          (row) => !status || row.renewal_status === status
        ) && <p>No agreements match this view.</p>}
    </section>
  );
}
