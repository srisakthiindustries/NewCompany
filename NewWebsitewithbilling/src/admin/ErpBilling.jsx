import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import ErpDocument from './ErpDocument';
import GstInvoiceFields, { GstInvoiceMetadata } from './GstInvoiceFields';
import GstDocuments from './GstDocuments';
import { gstTreatment } from '../services/gst-treatments';

const path = 'erp/billing';
const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR'
});
const dates = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeZone: 'UTC'
});
const latestDate = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
const initialPeriod = () => ({
  mode: 'first',
  month: latestDate().slice(0, 7)
});

function periodDates(period, start, end) {
  if (period.mode === 'custom') return [start, end];
  if (!period.month) return ['', ''];
  const [year, month] = period.month.split('-').map(Number);
  const last = String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(
    2,
    '0'
  );
  return [
    period.month + (period.mode === 'second' ? '-16' : '-01'),
    period.month + '-' + (period.mode === 'first' ? '15' : last)
  ];
}

export default function ErpBilling({ draft }) {
  const [branches, setBranches] = useState([]),
    [customers, setCustomers] = useState([]);
  const [branch, setBranch] = useState(draft ? String(draft.branch_id) : ''),
    [customer, setCustomer] = useState(draft ? String(draft.customer_id) : '');
  const [period, setPeriod] = useState(
      draft ? { mode: 'custom', month: '' } : initialPeriod
    ),
    [start, setStart] = useState(draft?.period_start || ''),
    [end, setEnd] = useState(draft?.period_end || '');
  const [eligible, setEligible] = useState(null),
    [selected, setSelected] = useState({}),
    [includeEarlier, setIncludeEarlier] = useState(false);
  const [preview, setPreview] = useState(null),
    [invoice, setInvoice] = useState(null),
    [busy, setBusy] = useState(true),
    [error, setError] = useState('');

  useEffect(() => {
    Promise.all([request('documents/branches'), request('billing/customers')])
      .then(([locations, clients]) => {
        setBranches(locations);
        setCustomers(clients.data);
        if (locations.length === 1 && !draft)
          setBranch(String(locations[0].id));
      })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, [draft]);

  function reset() {
    setEligible(null);
    setSelected({});
    setPreview(null);
    setIncludeEarlier(false);
    setError('');
  }

  async function load(event) {
    event.preventDefault();
    reset();
    setInvoice(null);
    setBusy(true);
    const [from, to] = periodDates(period, start, end);
    try {
      setEligible(
        await request(
          path +
            '/unbilled?' +
            new URLSearchParams({
              branchId: branch,
              customerId: customer,
              start: from,
              end: to
            })
        )
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function prepare(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const [from, to] = periodDates(period, start, end);
    const body = {
      ...fields,
      branch_id: branch,
      customer_id: customer,
      period_start: from,
      period_end: to,
      include_earlier: includeEarlier,
      invoice_date: fields.invoice_date,
      due_date: fields.due_date,
      presentation: fields.presentation,
      is_interstate: fields.treatment === 'interstate',
      place_of_supply: fields.place_of_supply,
      timing_reason: fields.timing_reason,
      request_id: crypto.randomUUID(),
      lines: Object.entries(selected).map(([id, line]) => ({ id, ...line }))
    };
    try {
      setPreview({
        body,
        result: await request(path + '/preview', 'POST', body)
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function finalize() {
    setBusy(true);
    setError('');
    try {
      setInvoice(await request(path + '/invoices', 'POST', preview.body));
      reset();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function toggle(row, checked) {
    setPreview(null);
    setSelected((current) => {
      const next = { ...current };
      if (checked) next[row.id] = { quantity: row.unbilled_quantity };
      else delete next[row.id];
      return next;
    });
  }

  function change(row, field, value) {
    setPreview(null);
    setSelected((current) => ({
      ...current,
      [row.id]: { ...current[row.id], [field]: value }
    }));
  }

  function rows(title, entries) {
    return (
      <fieldset>
        <legend>{title}</legend>
        {!entries.length && <p>No unbilled Delivery Challans.</p>}
        {entries.map((row) => (
          <fieldset className="grid gap-2 sm:grid-cols-2" key={row.id}>
            <legend>
              {row.number} · {dates.format(new Date(row.challan_on))} ·{' '}
              {row.customer_part_number} · {row.component_name}
            </legend>
            <label>
              <input
                type="checkbox"
                checked={Boolean(selected[row.id])}
                onChange={(event) => toggle(row, event.target.checked)}
              />{' '}
              Include this delivery line
            </label>
            <p>
              PO {row.customer_reference} · {row.delivered_quantity} delivered ·{' '}
              {row.billed_quantity} billed · {row.unbilled_quantity} unbilled ·{' '}
              {row.age_days} days
            </p>
            <p>
              {inr.format(row.agreed_rate)} per {row.rate_method}
              {row.unbilled_amount != null &&
                ` · ${inr.format(row.unbilled_amount)} unbilled`}
            </p>
            {selected[row.id] && (
              <>
                <label>
                  Quantity to bill
                  <input
                    type="number"
                    min="0.0001"
                    max={row.unbilled_quantity}
                    step="0.0001"
                    required
                    value={selected[row.id].quantity}
                    onChange={(event) =>
                      change(row, 'quantity', event.target.value)
                    }
                  />
                </label>
                {!['component', 'kilogram'].includes(row.rate_method) && (
                  <label>
                    Approved billing units
                    <input
                      type="number"
                      min="0.0001"
                      step="0.0001"
                      required
                      value={selected[row.id].rate_units || ''}
                      onChange={(event) =>
                        change(row, 'rate_units', event.target.value)
                      }
                    />
                  </label>
                )}
              </>
            )}
          </fieldset>
        ))}
      </fieldset>
    );
  }

  return (
    <section className="platform-panel space-y-3">
      <h2>Job work billing and unbilled challans</h2>
      {error && <p role="alert">{error}</p>}
      {invoice && (
        <article role="status">
          <p>
            Invoice {invoice.invoice_number} finalized for{' '}
            {inr.format(invoice.grand_total)}. Open Billing &amp; Invoicing to
            print it.
          </p>
          <ErpDocument
            id={invoice.annexure_id}
            key={invoice.id}
            label="Preview Delivery Challan annexure"
          />
          <GstInvoiceMetadata invoice={invoice} />
          {invoice.gst_details?.supply_type && <GstDocuments key={invoice.id} kind="invoices" id={invoice.id} />}
        </article>
      )}
      <form onSubmit={load}>
        <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy}>
          <label>
            Branch
            <select
              required
              value={branch}
              onChange={(event) => {
                setBranch(event.target.value);
                reset();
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
          <label>
            Customer
            <select
              required
              value={customer}
              onChange={(event) => {
                setCustomer(event.target.value);
                reset();
              }}
            >
              <option value="">Choose a customer</option>
              {customers.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.company_name || row.customer_name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Billing period
            <select
              value={period.mode}
              onChange={(event) => {
                setPeriod({ ...period, mode: event.target.value });
                reset();
              }}
            >
              <option value="first">First half of month</option>
              <option value="second">Second half of month</option>
              <option value="month">Full calendar month</option>
              <option value="custom">Custom date range</option>
            </select>
          </label>
          {period.mode === 'custom' ? (
            <>
              <label>
                From
                <input
                  type="date"
                  required
                  value={start}
                  onChange={(event) => {
                    setStart(event.target.value);
                    reset();
                  }}
                />
              </label>
              <label>
                To
                <input
                  type="date"
                  required
                  value={end}
                  onChange={(event) => {
                    setEnd(event.target.value);
                    reset();
                  }}
                />
              </label>
            </>
          ) : (
            <label>
              Month
              <input
                type="month"
                required
                value={period.month}
                onChange={(event) => {
                  setPeriod({ ...period, month: event.target.value });
                  reset();
                }}
              />
            </label>
          )}
          <button type="submit">Find unbilled Delivery Challans</button>
        </fieldset>
      </form>
      {eligible && (
        <form onSubmit={prepare}>
          <fieldset className="space-y-2" disabled={busy}>
            <legend>Delivery Challan selection</legend>
            {eligible.current.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setSelected((current) => ({
                    ...current,
                    ...Object.fromEntries(
                      eligible.current.map((row) => [
                        row.id,
                        { quantity: row.unbilled_quantity }
                      ])
                    )
                  }));
                }}
              >
                Select all in this period
              </button>
            )}
            {rows('During selected period', eligible.current)}
            {eligible.earlier.length > 0 && (
              <label>
                <input
                  type="checkbox"
                  checked={includeEarlier}
                  onChange={(event) => {
                    setIncludeEarlier(event.target.checked);
                    setPreview(null);
                    if (!event.target.checked)
                      setSelected((current) =>
                        Object.fromEntries(
                          Object.entries(current).filter(
                            ([id]) =>
                              !eligible.earlier.some(
                                (row) => String(row.id) === id
                              )
                          )
                        )
                      );
                  }}
                />{' '}
                Include earlier unbilled deliveries
              </label>
            )}
            {includeEarlier && rows('Earlier periods', eligible.earlier)}
            <label>
              Invoice date
              <input
                name="invoice_date"
                type="date"
                required
                defaultValue={latestDate()}
                onChange={() => setPreview(null)}
              />
            </label>
            <label>
              Payment due date
              <input
                name="due_date"
                type="date"
                onChange={() => setPreview(null)}
              />
            </label>
            <label>
              Invoice format
              <select name="presentation" onChange={() => setPreview(null)}>
                <option value="challan">Delivery Challan detail</option>
                <option value="component">Consolidated by component</option>
              </select>
            </label>
            {!gstTreatment(customers.find((row) => String(row.id) === customer)?.gst_treatment) && <label>
              GST treatment
              <select
                name="treatment"
                required
                defaultValue=""
                onChange={() => setPreview(null)}
              >
                <option value="">Choose treatment</option>
                <option value="local">CGST and SGST</option>
                <option value="interstate">IGST</option>
              </select>
            </label>}
            <GstInvoiceFields
              key={customer}
              customer={customers.find((row) => String(row.id) === customer)}
              onChange={() => setPreview(null)}
              services
            />
            <label>
              Place of supply
              <input name="place_of_supply" onChange={() => setPreview(null)} />
            </label>
            <label>
              Timing review reason, if needed
              <textarea
                name="timing_reason"
                onChange={() => setPreview(null)}
              />
            </label>
            <button type="submit" disabled={!Object.keys(selected).length}>
              Preview job work invoice
            </button>
          </fieldset>
        </form>
      )}
      {preview && (
        <article className="space-y-2">
          <h3>Invoice preview</h3>
          <GstInvoiceMetadata invoice={preview.result} />
          <p>
            Taxable {inr.format(preview.result.totals.subtotal)} · CGST{' '}
            {inr.format(preview.result.totals.totalCgst)} · SGST{' '}
            {inr.format(preview.result.totals.totalSgst)} · IGST{' '}
            {inr.format(preview.result.totals.totalIgst)}
          </p>
          <p>Total {inr.format(preview.result.totals.roundedGrandTotal)}</p>
          <h4>Annexure</h4>
          <ul>
            {preview.result.allocations.map((row) => (
              <li key={row.id}>
                {row.number} · {row.customer_part_number} ·{' '}
                {row.invoice_quantity} {row.unit} ·{' '}
                {inr.format(row.taxable_amount)}
              </li>
            ))}
          </ul>
          <button type="button" disabled={busy} onClick={finalize}>
            Finalize tax invoice
          </button>
        </article>
      )}
    </section>
  );
}
