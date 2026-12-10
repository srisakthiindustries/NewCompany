import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';

const path = 'erp/automation';
const labels = {
  material_received: 'Material received',
  awaiting_material: 'Work order awaiting material',
  production_delayed: 'Production delayed',
  quality_pending: 'Final inspection pending',
  dispatch_ready: 'Ready to dispatch',
  invoice_overdue: 'Overdue invoice',
  unbilled_challan: 'Unbilled Delivery Challan',
  material_age: 'Material return review due'
};

export default function ErpAutomation({ onBilling }) {
  const [branches, setBranches] = useState([]),
    [branch, setBranch] = useState(''),
    [data, setData] = useState(null);
  const [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const query = '?branchId=' + branch;
  useEffect(() => {
    request('documents/branches')
      .then((rows) => {
        setBranches(rows);
        if (rows.length === 1) setBranch(String(rows[0].id));
      })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, []);
  useEffect(() => {
    let active = true;
    setData(null);
    if (branch)
      request(path + query)
        .then((rows) => {
          if (active) setData(rows);
        })
        .catch((err) => {
          if (active) setError(err.message);
        });
    return () => {
      active = false;
    };
  }, [branch, query]);

  async function save(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    try {
      await request(path, 'PUT', {
        ...fields,
        branch_id: branch,
        scheduled_drafts: fields.scheduled_drafts === 'on'
      });
      setData(await request(path + query));
      setMessage('Branch settings saved.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function drafts(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const created = await request(path + '/drafts', 'POST', {
        branch_id: branch,
        as_of: new FormData(event.currentTarget).get('as_of')
      });
      setData(await request(path + query));
      setMessage(`${created.length} new billing drafts prepared.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="platform-panel space-y-3">
      <h2>ERP reminders and draft billing</h2>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <label>
        Branch
        <select
          value={branch}
          disabled={busy}
          onChange={(event) => {
            setBranch(event.target.value);
            setError('');
            setMessage('');
          }}
        >
          <option value="">Choose a branch</option>
          {branches.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </label>
      {data && (
        <>
          <form onSubmit={save} key={branch}>
            <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
              <legend>Branch settings</legend>
              <label>
                Material return review age (days)
                <input
                  type="number"
                  min="1"
                  max="3650"
                  name="material_age_days"
                  defaultValue={data.policy.material_age_days ?? ''}
                />
              </label>
              <label>
                Billing review age (days)
                <input
                  type="number"
                  min="1"
                  max="3650"
                  name="billing_age_days"
                  defaultValue={data.policy.billing_age_days ?? ''}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  name="scheduled_drafts"
                  defaultChecked={Boolean(data.policy.scheduled_drafts)}
                />{' '}
                Prepare scheduled billing drafts
              </label>
              <button type="submit">Save branch settings</button>
            </fieldset>
          </form>
          {data.policy.scheduled_drafts && (
            <form onSubmit={drafts}>
              <label>
                Run date
                <input type="date" name="as_of" required />
              </label>
              <button type="submit" disabled={busy}>
                Prepare draft billing run
              </button>
            </form>
          )}
          <h3>Billing drafts for review</h3>
          {data.drafts.length ? (
            <ul>
              {data.drafts.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => onBilling({ ...row, branch_id: branch })}
                  >
                    {row.customer_name} · {row.period_start} to {row.period_end}{' '}
                    · {row.challan_lines} lines
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>No billing drafts to review.</p>
          )}
          <h3>Open reminders</h3>
          {data.alerts.length ? (
            <ul>
              {data.alerts.map((row) => (
                <li key={`${row.kind}-${row.reference}`}>
                  {labels[row.kind]} · {row.reference} · {row.detail}
                </li>
              ))}
            </ul>
          ) : (
            <p>No open reminders.</p>
          )}
        </>
      )}
    </section>
  );
}
