import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import { RfqQuotations } from './ErpOrders';

const endpoint = 'erp/crm';
const dateFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeZone: 'UTC'
});
const displayDate = (value) =>
  value ? dateFormat.format(new Date(`${value}T00:00:00Z`)) : '';

export default function ErpCrm() {
  const [filters, setFilters] = useState({ stage: '', search: '', page: 1 });
  const [data, setData] = useState(null);
  const [detail, setDetail] = useState(null);
  const [editor, setEditor] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [showQuotes, setShowQuotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const listPath = `${endpoint}?${new URLSearchParams(filters)}`;

  useEffect(() => {
    let active = true;
    request(listPath)
      .then((body) => {
        if (active) setData(body);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [listPath]);

  async function run(action) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function open(id) {
    setShowQuotes(false);
    await run(async () => {
      const [lead, customerList] = await Promise.all([
        request(`${endpoint}/${id}`),
        request('billing/customers')
      ]);
      setEditor(null);
      setDetail(lead);
      setCustomers(customerList.data.filter((row) => row.active));
    });
  }

  async function save(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    await run(async () => {
      const updated = await request(
        editor.id ? `${endpoint}/${editor.id}` : endpoint,
        editor.id ? 'PATCH' : 'POST',
        values
      );
      setEditor(null);
      setDetail(await request(`${endpoint}/${updated.id}`));
      setCustomers(
        (await request('billing/customers')).data.filter((row) => row.active)
      );
      setData(await request(listPath));
    });
  }

  async function addActivity(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    await run(async () => {
      await request(`${endpoint}/${detail.lead.id}/activities`, 'POST', values);
      form.reset();
      setDetail(await request(`${endpoint}/${detail.lead.id}`));
    });
  }

  async function linkCustomer(event) {
    event.preventDefault();
    const customerId = new FormData(event.currentTarget).get('customer_id');
    await run(async () => {
      await request(`${endpoint}/${detail.lead.id}/customer`, 'POST', {
        customer_id: customerId
      });
      setDetail(await request(`${endpoint}/${detail.lead.id}`));
      setData(await request(listPath));
    });
  }

  return (
    <section className="platform-panel space-y-4">
      <h2>Customer pipeline</h2>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading customer enquiries…</p>}
      {data && (
        <>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const values = Object.fromEntries(
                new FormData(event.currentTarget)
              );
              setFilters({ ...values, page: 1 });
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <label>
              Search enquiries{' '}
              <input name="search" type="search" maxLength={150} />
            </label>
            <label>
              Lead stage{' '}
              <select name="stage">
                <option value="">All stages</option>
                {data.stages.map((stage) => (
                  <option key={stage}>{stage}</option>
                ))}
              </select>
            </label>
            <button type="submit">Apply filters</button>
            <button
              type="button"
              disabled={busy || !!editor}
              onClick={() => {
                setDetail(null);
                setEditor({});
                setShowQuotes(false);
              }}
            >
              Add prospect
            </button>
          </form>
          <ul>
            {data.records.map((row) => (
              <li key={row.id} className="border-t py-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => open(row.id)}
                >
                  {row.rfq_number} · {row.company_name || row.customer_name}
                </button>
                <p>
                  {row.pipeline_stage}
                  {row.follow_up_date
                    ? ` · Follow up ${displayDate(row.follow_up_date)}`
                    : ''}
                  {row.assignee ? ` · ${row.assignee}` : ''}
                </p>
                {row.next_action && <p>{row.next_action}</p>}
              </li>
            ))}
          </ul>
          {!data.records.length && <p>No enquiries on this page.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={filters.page === 1}
              onClick={() => setFilters({ ...filters, page: filters.page - 1 })}
            >
              Previous
            </button>
            <span>Page {filters.page}</span>
            <button
              type="button"
              disabled={filters.page * 25 >= data.total}
              onClick={() => setFilters({ ...filters, page: filters.page + 1 })}
            >
              Next
            </button>
          </div>
        </>
      )}
      {editor && (
        <form onSubmit={save} key={editor.id ?? 'new'}>
          <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy}>
            <legend>{editor.id ? 'Edit enquiry' : 'Add prospect'}</legend>
            {editor.customer_type !== 'individual' && <label>
              Company name{' '}
              <input
                name="company_name"
                required={!editor.customer_type}
                maxLength={150}
                defaultValue={editor.company_name ?? ''}
              />
            </label>}
            <label>
              Contact person{' '}
              <input
                name="customer_name"
                required
                maxLength={150}
                defaultValue={editor.customer_name}
              />
            </label>
            <label>
              Email{' '}
              <input
                name="email"
                type="email"
                maxLength={150}
                defaultValue={editor.email}
              />
            </label>
            <label>
              Phone{' '}
              <input
                name="phone"
                type="tel"
                maxLength={50}
                defaultValue={editor.phone}
              />
            </label>
            <label>
              Customer address{' '}
              <textarea
                name="customer_address"
                maxLength={4000}
                defaultValue={editor.customer_address}
              />
            </label>
            <label>
              Customer requirements{' '}
              <textarea
                name="specifications_notes"
                maxLength={4000}
                defaultValue={editor.specifications_notes}
              />
            </label>
            <label>
              Stage{' '}
              <select
                name="pipeline_stage"
                defaultValue={editor.pipeline_stage || 'New lead'}
              >
                {data.stages.map((stage) => (
                  <option key={stage}>{stage}</option>
                ))}
              </select>
            </label>
            <label>
              Assigned staff{' '}
              <select
                name="assigned_to"
                defaultValue={editor.assigned_to ?? ''}
              >
                <option value="">Unassigned</option>
                {data.staff.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Follow-up on{' '}
              <input
                name="follow_up_on"
                type="date"
                defaultValue={editor.follow_up_date || ''}
              />
            </label>
            <label>
              Next action{' '}
              <textarea
                name="next_action"
                maxLength={4000}
                defaultValue={editor.next_action}
              />
            </label>
            <div className="flex gap-2">
              <button type="submit">Save enquiry</button>
              <button type="button" onClick={() => setEditor(null)}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {detail && !editor && (
        <article className="space-y-3 border-t pt-3">
          <h3>
            {detail.lead.rfq_number} ·{' '}
            {detail.lead.company_name || detail.lead.customer_name}
          </h3>
          <p>
            {detail.lead.pipeline_stage} · {detail.lead.lead_source}
            {detail.lead.customer_type && <span className="capitalize"> · {detail.lead.customer_type}</span>}
          </p>
          <p>
            {[detail.lead.customer_name, detail.lead.phone, detail.lead.email]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {detail.lead.specifications_notes && (
            <p className="whitespace-pre-wrap">
              {detail.lead.specifications_notes}
            </p>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => setEditor(detail.lead)}
          >
            Edit enquiry
          </button>
          {detail.lead.customer_id ? (
            <p>Customer Master record #{detail.lead.customer_id}</p>
          ) : (
            <form
              onSubmit={linkCustomer}
              key={`customer-${detail.lead.id}`}
              className="flex flex-wrap items-end gap-2"
            >
              <label>
                Customer Master{' '}
                <select name="customer_id" defaultValue="">
                  <option value="">Create customer from this enquiry</option>
                  {customers.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.company_name || row.customer_name}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" disabled={busy}>
                Save customer link
              </button>
            </form>
          )}
          <h4>Visits and communication</h4>
          <form onSubmit={addActivity} key={`activity-${detail.lead.id}`}>
            <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
              <label>
                Activity{' '}
                <select name="kind">
                  {data.activityKinds.map((kind) => (
                    <option key={kind}>{kind}</option>
                  ))}
                </select>
              </label>
              <label>
                Activity date <input type="date" name="occurred_on" required />
              </label>
              <label>
                Activity notes{' '}
                <textarea name="details" required maxLength={4000} />
              </label>
              <button type="submit">Record activity</button>
            </fieldset>
          </form>
          <ul>
            {detail.activities.map((row) => (
              <li className="border-t py-2" key={row.id}>
                <strong>
                  {row.kind} · {displayDate(row.activity_date)}
                </strong>{' '}
                {row.staff_name && `· ${row.staff_name}`}
                <p className="whitespace-pre-wrap">{row.details}</p>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setShowQuotes(!showQuotes)}>
            {showQuotes ? 'Hide quotations' : 'Open enquiry quotations'}
          </button>
          {showQuotes && (
            <RfqQuotations key={detail.lead.id} inquiry={detail.lead} />
          )}
        </article>
      )}
    </section>
  );
}
