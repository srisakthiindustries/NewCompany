import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import ErpDocument from './ErpDocument';

const dateTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata'
});
const unique = (rows, key) =>
  [...new Set(rows.map((row) => row[key]).filter(Boolean))].join(', ');

function exportTrace(records) {
  const headings = [
    'Customer',
    'PO',
    'PO line',
    'Part',
    'Drawing revision',
    'Enquiry',
    'Sample attempts',
    'Quote revision',
    'Job card',
    'Material batch',
    'Operations',
    'Setting and in-process inspections',
    'Final inspection',
    'Delivery challans',
    'Invoices',
    'Payment receipts'
  ];
  const rows = records.flatMap((line) =>
    (line.jobs.length ? line.jobs : [null]).map((job) => [
      line.customer_name,
      line.customer_reference,
      line.line_number,
      line.customer_part_number,
      `${line.drawing_number} ${line.revision}`,
      line.rfq_number,
      line.samples.map((row) => `SR-${row.id}`).join(', '),
      line.quotation_revision,
      job?.number,
      job?.batch_number,
      job?.operations.join(', '),
      job?.checks.map((row) => `${row.kind} #${row.id}`).join(', '),
      job?.finals.map((row) => `FINAL-QC-${row.id}`).join(', '),
      unique(job?.shipments || [], 'number'),
      unique(job?.shipments || [], 'invoice_number'),
      unique(job?.shipments.flatMap((row) => row.payments) || [], 'number')
    ])
  );
  const cell = (value) => {
    const plain = String(value ?? '');
    const safe =
      /^\s*[=+\-@]/.test(plain) && !/^-?\d+(\.\d+)?$/.test(plain)
        ? `'${plain}`
        : plain;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const url = URL.createObjectURL(
    new Blob(
      [
        '\ufeff' +
          [headings, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')
      ],
      { type: 'text/csv;charset=utf-8' }
    )
  );
  const download = document.createElement('a');
  download.href = url;
  download.download = 'manufacturing-traceability.csv';
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ErpTraceability({ initialSearch = '' }) {
  const [lookups, setLookups] = useState({ branches: [], customers: [] });
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([request('documents/branches'), request('billing/customers')])
      .then(([branches, customers]) =>
        setLookups({ branches, customers: customers.data })
      )
      .catch((err) => setError(err.message));
    if (initialSearch) load({ search: initialSearch });
  }, [initialSearch]);

  async function load(filters) {
    setBusy(true);
    setError('');
    try {
      setData(
        await request('erp/traceability?' + new URLSearchParams(filters))
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="platform-panel space-y-4">
      <h2>Manufacturing traceability</h2>
      {error && <p role="alert">{error}</p>}
      <form
        className="flex flex-wrap items-end gap-2 no-print"
        onSubmit={(event) => {
          event.preventDefault();
          load(new FormData(event.currentTarget));
        }}
      >
        <label>
          PO, part, job card or batch number{' '}
          <input
            name="search"
            required
            maxLength={160}
            defaultValue={initialSearch}
          />
        </label>
        <label>
          Branch{' '}
          <select name="branchId">
            <option value="">All branches</option>
            {lookups.branches.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Customer{' '}
          <select name="customerId">
            <option value="">All customers</option>
            {lookups.customers.map((row) => (
              <option key={row.id} value={row.id}>
                {row.company_name || row.customer_name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={busy}>
          {busy ? 'Searching…' : 'Search records'}
        </button>
      </form>
      {data?.truncated && (
        <p>
          Showing the first 50 matching PO lines. Use a narrower reference for
          the rest.
        </p>
      )}
      {data && !data.records.length && <p>No matching PO lines.</p>}
      {!!data?.records.length && (
        <div className="flex gap-2 no-print">
          <button type="button" onClick={() => exportTrace(data.records)}>
            Export CSV for Excel
          </button>
          <button type="button" onClick={() => window.print()}>
            Print or save PDF
          </button>
        </div>
      )}
      {data?.records.map((line) => (
        <article className="space-y-3 border-t py-3" key={line.id}>
          <h3>
            {line.customer_reference} · {line.customer_part_number}
            {line.line_number ? ` · Line ${line.line_number}` : ''}
          </h3>
          <p>
            {line.customer_name} · {line.order_number} · {line.order_status} ·{' '}
            {line.name} · Drawing {line.drawing_number} Rev {line.revision}
          </p>
          <p>
            {line.ordered_quantity} ordered · Due {line.delivery_date}
            {line.agreement_number && ` · Agreement ${line.agreement_number}`}
          </p>
          {line.rfq_number && (
            <p>
              Enquiry {line.rfq_number} · Quotation revision{' '}
              {line.quotation_revision}
              {line.sample_id && ` · Quote sample SR-${line.sample_id}`}
            </p>
          )}
          {!!line.samples.length && (
            <p>
              Sample attempts{' '}
              {line.samples
                .map((sample) => `SR-${sample.id} (${sample.status})`)
                .join(', ')}
            </p>
          )}
          <ErpDocument id={line.quotation_document} label="View quotation" />
          {line.jobs.length === 0 && (
            <p>No production jobs recorded for this line.</p>
          )}
          {line.jobs.map((job) => (
            <section key={job.id} className="border p-3 space-y-2">
              <h4>
                {job.number} · {job.shift} shift · {job.planned_quantity}{' '}
                planned
              </h4>
              <p>
                Batch {job.batch_number || 'without reference'} ·{' '}
                {job.inward_number} ·{' '}
                {job.ownership === 'company'
                  ? 'Company material'
                  : 'Customer material'}
                {job.process_plan_revision &&
                  ` · Process plan ${job.process_plan_revision}`}
              </p>
              <ol className="list-decimal pl-5">
                {job.operations.map((name, index) => {
                  const entry = job.entries.find(
                    (row) => row.operation_number === index + 1
                  );
                  return (
                    <li key={index}>
                      {name}
                      {entry && ` · ${entry.produced} produced`}
                    </li>
                  );
                })}
              </ol>
              <ul>
                {job.checks.map((check) => (
                  <li key={check.id}>
                    {check.kind === 'first_setting'
                      ? 'First setting'
                      : 'In-process'}{' '}
                    · {job.operations[check.operation_sequence - 1]} · Setting{' '}
                    {check.setting_number} ·{' '}
                    {check.passed ? 'Passed' : 'Failed'} ·{' '}
                    {dateTime.format(new Date(check.inspected_at))}
                    <ErpDocument
                      id={check.report_id}
                      label={`View inspection ${check.id}`}
                    />
                  </li>
                ))}
              </ul>
              <ul>
                {job.finals.map((report) => (
                  <li key={report.id}>
                    FINAL-QC-{report.id} · {report.accepted_quantity} accepted ·{' '}
                    {report.rejected_quantity} rejected ·{' '}
                    {report.rework_quantity} rework
                    <ErpDocument
                      id={report.report_id}
                      label="View final inspection"
                    />
                  </li>
                ))}
              </ul>
              {!!job.cases.length && (
                <p>
                  Quality cases{' '}
                  {job.cases
                    .map((row) => `NCR-${row.id} (${row.status})`)
                    .join(', ')}
                </p>
              )}
              <ul>
                {job.shipments.map((shipment) => (
                  <li
                    key={`${shipment.id}-${shipment.invoice_id ?? 'none'}`}
                    className="border-t py-2"
                  >
                    {shipment.number} · {shipment.status} · {shipment.quantity}{' '}
                    {shipment.unit}
                    {!!shipment.approvals.length &&
                      ` · ${shipment.approvals.map((row) => `FINAL-QC-${row.inspection_id} (${row.quantity})`).join(', ')}`}
                    <ErpDocument
                      id={shipment.business_document_id}
                      label="View delivery challan"
                    />
                    {shipment.invoice_number && (
                      <p>
                        Invoice {shipment.invoice_number} ·{' '}
                        {shipment.billed_quantity} billed
                        {shipment.cancelled_at ? ' · Cancelled' : ''}
                      </p>
                    )}
                    {shipment.payments.map((payment, index) => (
                      <p key={index}>
                        {payment.number} · {payment.amount} INR
                        {payment.reversed_at ? ' · Reversed' : ''}
                      </p>
                    ))}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </article>
      ))}
    </section>
  );
}
