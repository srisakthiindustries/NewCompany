import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import ErpDocument from './ErpDocument';
import ErpOperationQuality, { FinalInspectionFields, finalInspectionPayload } from './ErpOperationQuality';

const sections = {
  quotations: [
    'Quotations',
    { rfq_number: 'RFQ', revision: 'Revision', valid_until: 'Valid until' }
  ],
  work_orders: [
    'Work orders',
    {
      order_number: 'Work order',
      customer_reference: 'Your reference',
      reference_date: 'Reference date',
      status: 'Status'
    }
  ],
  inwards: [
    'Material inward',
    {
      inward_number: 'Inward',
      challan_number: 'Your challan',
      inward_on: 'Received',
      description: 'Material',
      unit: 'Unit',
      received_quantity: 'Received',
      accepted_quantity: 'Accepted',
      accepted_weight: 'Accepted kg'
    }
  ],
  stock: [
    'Material stock',
    {
      description: 'Material',
      batch_number: 'Batch',
      account: 'Status',
      unit: 'Unit',
      quantity: 'Quantity',
      weight: 'Weight kg'
    }
  ],
  production: [
    'Production progress',
    {
      order_number: 'Work order',
      customer_part_number: 'Part',
      name: 'Component',
      ordered_quantity: 'Ordered',
      produced_quantity: 'Produced',
      accepted_quantity: 'Accepted'
    }
  ],
  dispatch: [
    'Delivered components',
    {
      number: 'Delivery Challan',
      challan_on: 'Date',
      delivery_address: 'Address',
      status: 'Status'
    }
  ],
  invoices: [
    'GST invoices',
    {
      invoice_number: 'Invoice',
      invoice_date: 'Issued',
      due_date: 'Due',
      subtotal: 'Taxable total',
      total_cgst: 'CGST',
      total_sgst: 'SGST',
      total_igst: 'IGST',
      grand_total: 'Invoice total'
    }
  ],
  payments: [
    'Outstanding invoices',
    {
      invoice_number: 'Invoice',
      payment_status: 'Status',
      grand_total: 'Total',
      settled: 'Settled',
      outstanding: 'Outstanding'
    }
  ],
  receipts: [
    'Payment receipts',
    {
      receipt_number: 'Receipt',
      payment_on: 'Payment date',
      amount: 'Amount',
      status: 'Status'
    }
  ]
};
const money = new Set([
  'subtotal',
  'total_cgst',
  'total_sgst',
  'total_igst',
  'grand_total',
  'settled',
  'outstanding',
  'amount'
]);
const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR'
});
const date = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeZone: 'UTC'
});
const format = (key, value) =>
  value == null
    ? '—'
    : money.has(key)
      ? inr.format(value)
      : /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? date.format(new Date(value))
        : key === 'account'
          ? value.replaceAll('_', ' ')
          : value;

export function CustomerErpPortal() {
  const [data, setData] = useState(null),
    [error, setError] = useState('');
  useEffect(() => {
    request('erp/portal/customer')
      .then(setData)
      .catch((err) => setError(err.message));
  }, []);
  return (
    <section className="space-y-4">
      {error && <p role="alert">{error}</p>}
      {data &&
        Object.entries(sections)
          .filter(([key]) => Array.isArray(data[key]))
          .map(([key, [title, fields]]) => (
            <details className="rounded border p-3" key={key}>
              <summary className="font-semibold">
                {title} ({data[key].length})
              </summary>
              {data[key].length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr>
                        {Object.values(fields).map((label) => (
                          <th className="p-2" scope="col" key={label}>
                            {label}
                          </th>
                        ))}
                        {data[key].some((row) => row.document_id) && (
                          <th scope="col">Document</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {data[key].map((row, index) => (
                        <tr key={row.document_id || index}>
                          {Object.keys(fields).map((field) => (
                            <td key={field} className="p-2">
                              {format(field, row[field])}
                            </td>
                          ))}
                          {row.document_id && (
                            <td>
                              <ErpDocument
                                id={row.document_id}
                                path="erp/portal/customer/documents/"
                                label={
                                  key === 'invoices'
                                    ? 'View annexure'
                                    : 'View document'
                                }
                              />
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p>No records available.</p>
              )}
            </details>
          ))}
    </section>
  );
}

const productionFields = [
  ['input_quantity', 'Input quantity'],
  ['produced_quantity', 'Produced quantity'],
  ['accepted_quantity', 'Accepted output (optional)'],
  ['rejected_quantity', 'Rejected output'],
  ['rework_quantity', 'Output for rework'],
  ['scrap_quantity', 'Scrap quantity'],
  ['running_hours', 'Running hours'],
  ['setup_hours', 'Setup hours'],
  ['downtime_hours', 'Downtime hours']
];
const qualityFields = [
  ['consumed_quantity', 'Consumed raw material quantity'],
  ['accepted_quantity', 'Accepted quantity'],
  ['rejected_quantity', 'Rejected quantity'],
  ['rework_quantity', 'Rework quantity'],
  ['accepted_weight', 'Accepted kg'],
  ['rejected_weight', 'Rejected kg'],
  ['rework_weight', 'Rework kg'],
  ['scrap_weight', 'Scrap kg']
];

export function EmployeeErpPortal() {
  const [jobs, setJobs] = useState([]),
    [selected, setSelected] = useState(null),
    [mode, setMode] = useState(''),
    [submission, setSubmission] = useState('');
  const [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [saving, setSaving] = useState(false);
  const [jobDetail,setJobDetail] = useState(null);
  useEffect(() => {
    request('erp/portal/employee')
      .then(setJobs)
      .catch((err) => setError(err.message));
  }, []);
  async function readJob(id) {
    try { setJobDetail(await request(`erp/production/jobs/${id}`)); }
    catch (err) { setError(err.message); }
  }

  async function save(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    setSaving(true);
    try {
      const values=new FormData(event.currentTarget);
      await request(`erp/production/jobs/${selected.id}/${mode}`, 'POST', {
        ...Object.fromEntries(values),
        ...finalInspectionPayload(values),
        request_id: submission
      });
      setMode('');
      setMessage('Entry posted.');
      if (selected.process_plan_id) await readJob(selected.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const production = mode === 'entries';
  return (
    <section className="platform-panel space-y-3">
      <h2>Assigned production work</h2>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <p>
        {jobs.length
          ? 'Select a job card to view its work instructions.'
          : 'No job cards currently available.'}
      </p>
      <ul>
        {jobs.map((job) => (
          <li key={job.id}>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setSelected(job);
                setMode('');
                setError('');
                setMessage('');
                setJobDetail(null);
                if (job.process_plan_id) readJob(job.id);
              }}
            >
              {job.number} · {job.component_name} · {job.shift} shift
              {job.quality_alert && ' · Quality action required'}
            </button>
          </li>
        ))}
      </ul>
      {selected && (
        <article className="space-y-2">
          <h3>
            {selected.number} · {selected.component_name}
          </h3>
          <p>
            {selected.drawing_number} · Revision {selected.revision} ·{' '}
            {selected.planned_quantity} planned
          </p>
          <p>
            {date.format(new Date(selected.planned_start))} to{' '}
            {date.format(new Date(selected.planned_end))}
          </p>
          <ol className="list-decimal pl-5">
            {selected.operations.map((operation, index) => (
              <li key={index}>{operation}</li>
            ))}
          </ol>
          {selected.specifications.inspection_requirements && (
            <p>{selected.specifications.inspection_requirements}</p>
          )}
          {selected.specifications.packing_instructions && (
            <p>{selected.specifications.packing_instructions}</p>
          )}
          {jobDetail?.job.id===selected.id && <ErpOperationQuality key={selected.id} detail={jobDetail}
            onChange={readJob} mayProduce={selected.may_produce} mayInspect={selected.may_inspect && !selected.assigned_operator} mayApproveException={selected.may_approve_exception} />}
          {selected.may_produce && (
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setMode('entries');
                setSubmission(crypto.randomUUID());
              }}
            >
              Record production
            </button>
          )}
          {selected.may_inspect && !selected.assigned_operator && (
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setMode('final-inspections');
                setSubmission(crypto.randomUUID());
              }}
            >
              Record final inspection
            </button>
          )}
          {mode && (
            <form onSubmit={save} key={submission}>
              <fieldset disabled={saving} className="grid gap-2 sm:grid-cols-2">
                <label>
                  {production ? 'Production date' : 'Inspection date'}
                  <input
                    name={production ? 'production_on' : 'inspected_on'}
                    type="date"
                    required
                  />
                </label>
                {production && (
                  <label>
                    Operation
                    <select required name="operation_number" defaultValue="">
                      <option value="">Choose an operation</option>
                      {selected.operations.map((operation, index) => (
                        <option key={index} value={index + 1}>
                          {operation}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {production && <>
                  <label>Started at (India time) <input name="started_at" type="datetime-local" /></label>
                  <label>Finished at (India time) <input name="finished_at" type="datetime-local" /></label>
                </>}
                {(production ? productionFields : qualityFields).map(
                  ([key, label]) => (
                    <label key={key}>
                      {label}
                      <input
                        name={key}
                        type="number"
                        min="0"
                        step="0.0001"
                        required={[
                          'input_quantity',
                          'produced_quantity',
                          'consumed_quantity'
                        ].includes(key)}
                      />
                    </label>
                  )
                )}
                <label>
                  {production
                    ? 'Downtime reason'
                    : 'Rejection or rework reason'}
                  <textarea
                    name={production ? 'downtime_reason' : 'rejection_reason'}
                  />
                </label>
                {production && (
                  <label>
                    Remarks
                    <textarea name="remarks" />
                  </label>
                )}
                {!production && <FinalInspectionFields specifications={selected.specifications} required={!!selected.process_plan_id} mayApproveException={selected.may_approve_exception} />}
                <button type="submit">Post entry</button>
                <button type="button" onClick={() => setMode('')}>
                  Cancel
                </button>
              </fieldset>
            </form>
          )}
        </article>
      )}
    </section>
  );
}
