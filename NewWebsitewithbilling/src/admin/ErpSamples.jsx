import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import { RfqQuotations } from './ErpOrders';
import ErpCommercialFiles from './ErpCommercialFiles';

const endpoint = 'erp/samples';
const textFields = {
  material_used: 'Material used',
  machine_used: 'Machine used',
  operations: 'Manufacturing operations',
  inspection_results: 'Inspection results',
  customer_feedback: 'Customer feedback'
};
const dates = [
  ['started_on', 'Development date', 'developed_on'],
  ['target_on', 'Target completion date', 'completion_due'],
  ['submitted_on', 'Customer submission date', 'submission_date']
];

function SampleForm({ model, start, onSave, busy, cancel }) {
  const prior = start.previous;
  const edit = start.edit;
  const [inquiry, setInquiry] = useState(String(prior?.inquiry_id ?? ''));
  const [component, setComponent] = useState(String(prior?.component_id ?? ''));
  const [drawingData, setDrawingData] = useState(null);
  const [error, setError] = useState('');
  const customer = model.enquiries.find(
    (row) => String(row.id) === inquiry
  )?.customer_id;
  useEffect(() => {
    if (!component || edit) return;
    let active = true;
    request(`erp/components/${component}`)
      .then((data) => {
        if (active) setDrawingData(data);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [component, edit]);
  const drawings =
    drawingData?.component.id === Number(component) ? drawingData.drawings : [];

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(event.currentTarget));
        onSave(edit?.id, {
          ...values,
          inquiry_id: inquiry,
          component_id: component,
          previous_attempt_id: prior?.id
        });
      }}
    >
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <legend>
          {edit
            ? `Update SR-${edit.id}`
            : prior
              ? `New attempt after SR-${prior.id}`
              : 'New sample request'}
        </legend>
        {error && <p role="alert">{error}</p>}
        {!edit && (
          <>
            <label>
              Enquiry{' '}
              <select
                value={inquiry}
                disabled={!!prior}
                required
                onChange={(event) => {
                  setInquiry(event.target.value);
                  setComponent('');
                  setError('');
                }}
              >
                <option value="">Choose a linked enquiry</option>
                {model.enquiries.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.rfq_number} · {row.company_name || row.customer_name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Component{' '}
              <select
                value={component}
                required
                disabled={!!prior}
                onChange={(event) => {
                  setComponent(event.target.value);
                  setError('');
                }}
              >
                <option value="">Choose a component</option>
                {model.parts
                  .filter((row) => row.customer_id === customer)
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.customer_part_number} · {row.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Drawing revision{' '}
              <select
                name="drawing_id"
                required
                key={drawingData?.component.id}
                defaultValue={
                  prior?.drawing_id ||
                  (drawings.length === 1 ? drawings[0].id : '')
                }
              >
                <option value="">Choose drawing revision</option>
                {drawings.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.drawing_number} Rev {row.revision}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <label>
          Status{' '}
          <select name="status" defaultValue={edit?.status || 'Pending'}>
            {model.statuses.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          Sample quantity{' '}
          <input
            name="quantity"
            type="number"
            required
            min="0.0001"
            step="0.0001"
            defaultValue={edit?.quantity || prior?.quantity}
          />
        </label>
        {dates.map(([name, label, view]) => (
          <label key={name}>
            {label}{' '}
            <input
              type="date"
              name={name}
              required={name !== 'submitted_on'}
              defaultValue={edit?.[view]}
            />
          </label>
        ))}
        <label>
          Development expenses (INR){' '}
          <input
            name="expenses"
            type="number"
            min="0"
            step="0.01"
            defaultValue={edit?.expenses || ''}
          />
        </label>
        {Object.entries(textFields).map(([name, label]) => (
          <label key={name}>
            {label}{' '}
            <textarea
              name={name}
              maxLength={4000}
              defaultValue={edit?.details[name]}
            />
          </label>
        ))}
        <div className="flex gap-2">
          <button type="submit">Save sample</button>
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export default function ErpSamples() {
  const [model, setModel] = useState(null);
  const [start, setStart] = useState(null);
  const [open, setOpen] = useState(null);
  const [quote, setQuote] = useState(null);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([
      request(endpoint),
      request('inquiries'),
      request('erp/components')
    ])
      .then(([samples, enquiries, parts]) =>
        setModel({
          ...samples,
          enquiries: enquiries.data.filter(
            (row) => row.customer_id && row.status !== 'Archived'
          ),
          parts
        })
      )
      .catch((err) => setError(err.message));
  }, []);

  async function save(id, values) {
    setBusy(true);
    setError('');
    try {
      const saved = await request(
        id ? `${endpoint}/${id}` : endpoint,
        id ? 'PATCH' : 'POST',
        values
      );
      setStart(null);
      setOpen(saved.id);
      setFilter('');
      const samples = await request(endpoint);
      setModel((current) => ({ ...current, ...samples }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const active = model?.records.find((row) => row.id === open);
  return (
    <section className="platform-panel space-y-4">
      <h2>Sample development</h2>
      {error && <p role="alert">{error}</p>}
      {!model && !error && <p role="status">Loading samples…</p>}
      {model && (
        <>
          <button
            type="button"
            disabled={!model.enquiries.length || !!start || busy}
            onClick={() => {
              setStart({});
              setQuote(null);
            }}
          >
            New sample request
          </button>
          {!model.enquiries.length && (
            <p>
              Link an open enquiry to Customer Master in the customer pipeline
              first.
            </p>
          )}
          <label>
            Sample status{' '}
            <select
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            >
              <option value="">All statuses</option>
              {model.statuses.map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </label>
          {start && (
            <SampleForm
              key={start.edit?.id || start.previous?.id || 'new'}
              model={model}
              start={start}
              onSave={save}
              busy={busy}
              cancel={() => setStart(null)}
            />
          )}
          <ul>
            {model.records
              .filter((row) => !filter || row.status === filter)
              .map((row) => (
                <li className="border-t py-2" key={row.id}>
                  <button
                    type="button"
                    disabled={!!start}
                    onClick={() => {
                      setOpen(row.id);
                      setQuote(null);
                    }}
                  >
                    SR-{row.id} · {row.rfq_number} · {row.customer_part_number}{' '}
                    · {row.status}
                  </button>
                </li>
              ))}
          </ul>
          {active && !start && (
            <article className="space-y-2" key={active.id}>
              <h3>
                SR-{active.id} · Attempt {active.attempt_number}
              </h3>
              <p>
                {active.component_name} · {active.drawing_number} Rev{' '}
                {active.revision} · {active.quantity} samples
              </p>
              <p>
                Developed {active.developed_on} · Target {active.completion_due}
                {active.submission_date &&
                  ` · Submitted ${active.submission_date}`}
              </p>
              {active.previous_attempt_id && (
                <p>Previous attempt SR-{active.previous_attempt_id}</p>
              )}
              <dl>
                {Object.entries(textFields)
                  .filter(([key]) => active.details[key])
                  .map(([key, label]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd className="whitespace-pre-wrap">
                        {active.details[key]}
                      </dd>
                    </div>
                  ))}
              </dl>
              {!active.quoted && !active.has_successor && (
                <button
                  type="button"
                  onClick={() => {
                    setStart({ edit: active });
                    setQuote(null);
                  }}
                >
                  Update sample progress
                </button>
              )}
              {!active.has_successor &&
                ['Modification required', 'Rejected', 'Approved'].includes(
                  active.status
                ) && (
                  <button
                    type="button"
                    onClick={() => {
                      setStart({ previous: active });
                      setQuote(null);
                    }}
                  >
                    Record another attempt
                  </button>
                )}
              <ErpCommercialFiles kind="samples" recordId={active.id} />
              {model.quotable.includes(active.status) &&
                active.rfq_status !== 'Archived' && (
                  <button
                    type="button"
                    onClick={() =>
                      setQuote(quote === active.id ? null : active.id)
                    }
                  >
                    {quote === active.id
                      ? 'Hide quotation'
                      : 'Open quotation from sample'}
                  </button>
                )}
              {quote === active.id && (
                <RfqQuotations
                  key={active.id}
                  inquiry={{
                    id: active.inquiry_id,
                    rfq_number: active.rfq_number,
                    status: active.rfq_status
                  }}
                  sample={active}
                />
              )}
            </article>
          )}
        </>
      )}
    </section>
  );
}
