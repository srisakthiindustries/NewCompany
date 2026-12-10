import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import ErpDocument from './ErpDocument';

const path = 'erp/payments';
const currency = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR'
});
const dates = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeZone: 'UTC'
});

export default function ErpPayments() {
  const [branches, setBranches] = useState([]),
    [customers, setCustomers] = useState([]);
  const [branch, setBranch] = useState(''),
    [customer, setCustomer] = useState('');
  const [data, setData] = useState(null),
    [receipt, setReceipt] = useState(null),
    [draft, setDraft] = useState('');
  const [error, setError] = useState(''),
    [saving, setSaving] = useState(false),
    [loading, setLoading] = useState(true);
  const [reversing, setReversing] = useState(null);
  const query = '?branchId=' + branch + '&customerId=' + customer;

  useEffect(() => {
    Promise.all([request('documents/branches'), request('billing/customers')])
      .then(([locations, clients]) => {
        setBranches(locations);
        setCustomers(clients.data);
        if (locations.length === 1) setBranch(String(locations[0].id));
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    let active = true;
    setData(null);
    setDraft('');
    setReceipt(null);
    setReversing(null);
    if (branch && customer)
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
  }, [branch, customer, query]);

  async function save(event) {
    event.preventDefault();
    setError('');
    setSaving(true);
    const values = new FormData(event.currentTarget);
    const allocations = data.invoices
      .map((invoice) => ({
        invoice_id: invoice.id,
        amount: values.get(`amount.${invoice.id}`),
        tds: values.get(`tds.${invoice.id}`)
      }))
      .filter((line) => Number(line.amount) > 0 || Number(line.tds) > 0);
    try {
      setReceipt(
        await request(path, 'POST', {
          branch_id: branch,
          customer_id: customer,
          request_id: draft,
          payment_on: values.get('payment_on'),
          amount: values.get('amount'),
          payment_mode: values.get('payment_mode'),
          bank_reference: values.get('bank_reference'),
          remarks: values.get('remarks'),
          allocations
        })
      );
      setDraft('');
      setData(await request(path + query));
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function reverse(event) {
    event.preventDefault();
    setError('');
    setSaving(true);
    const values = new FormData(event.currentTarget);
    try {
      await request(`${path}/${reversing}/reverse`, 'POST', {
        reason: values.get('reason'),
        reversal_confirmed: values.get('reversal_confirmed') === 'on'
      });
      setData(await request(path + query));
      setReversing(null);
      setReceipt(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const invoices = data?.invoices || [];
  return (
    <section className="platform-panel space-y-3">
      <h2>Payments and receivables</h2>
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Loading receivables…</p>}
      <label>
        Branch
        <select
          value={branch}
          disabled={saving}
          onChange={(event) => {
            setBranch(event.target.value);
            setError('');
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
          value={customer}
          disabled={saving}
          onChange={(event) => {
            setCustomer(event.target.value);
            setError('');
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
      {data && (
        <>
          <p>
            Job work invoices outstanding{' '}
            {currency.format(
              invoices.reduce(
                (total, invoice) => total + Number(invoice.outstanding),
                0
              )
            )}
          </p>
          <p>
            Customer opening outstanding{' '}
            {currency.format(data.opening_outstanding)}
          </p>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              setDraft(crypto.randomUUID());
              setReceipt(null);
            }}
          >
            Record payment receipt
          </button>
          {receipt && (
            <p role="status">
              {receipt.receipt_number} recorded for{' '}
              {currency.format(receipt.amount)}.
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  {[
                    'Invoice',
                    'Total',
                    'Cash allocated',
                    'TDS',
                    'Outstanding',
                    'Status',
                    'Due'
                  ].map((label) => (
                    <th scope="col" key={label}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {invoices.map((row) => (
                  <tr key={row.id}>
                    <td>{row.invoice_number}</td>
                    <td>{currency.format(row.grand_total)}</td>
                    <td>{currency.format(row.received)}</td>
                    <td>{currency.format(row.tds)}</td>
                    <td>{currency.format(row.outstanding)}</td>
                    <td>{row.payment_status}</td>
                    <td>
                      {row.due_date
                        ? dates.format(new Date(row.due_date))
                        : '—'}
                      {row.overdue_days > 0 &&
                        Number(row.outstanding) > 0 &&
                        ` · ${row.overdue_days} days overdue`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!invoices.length && <p>No job work invoices for this selection.</p>}
          {draft && (
            <form onSubmit={save}>
              <fieldset disabled={saving} className="space-y-2">
                <legend>New payment receipt</legend>
                <label>
                  Payment date
                  <input name="payment_on" type="date" required />
                </label>
                <label>
                  Amount received (INR)
                  <input
                    name="amount"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                  />
                </label>
                <label>
                  Payment mode
                  <input
                    name="payment_mode"
                    required
                    placeholder="Bank transfer, cheque or cash"
                  />
                </label>
                <label>
                  Bank reference
                  <input name="bank_reference" />
                </label>
                <label>
                  Remarks
                  <textarea name="remarks" />
                </label>
                {invoices
                  .filter((row) => Number(row.outstanding) > 0)
                  .map((row) => (
                    <fieldset
                      key={row.id}
                      className="grid gap-2 sm:grid-cols-2"
                    >
                      <legend>
                        {row.invoice_number} ·{' '}
                        {currency.format(row.outstanding)} outstanding
                      </legend>
                      <label>
                        Cash allocation (INR)
                        <input
                          name={`amount.${row.id}`}
                          type="number"
                          min="0"
                          max={row.outstanding}
                          step="0.01"
                        />
                      </label>
                      <label>
                        TDS (INR)
                        <input
                          name={`tds.${row.id}`}
                          type="number"
                          min="0"
                          max={row.outstanding}
                          step="0.01"
                        />
                      </label>
                    </fieldset>
                  ))}
                <button type="submit">Post payment receipt</button>
                <button type="button" onClick={() => setDraft('')}>
                  Cancel
                </button>
              </fieldset>
            </form>
          )}
          <h3>Payment history</h3>
          <ul>
            {data.receipts.map((row) => (
              <li key={row.id}>
                {row.receipt_number} · {dates.format(new Date(row.payment_on))}{' '}
                · {currency.format(row.amount)} received
                {row.reversed_at && ' · Reversed'}
                {Number(row.advance) > 0 &&
                  ` · ${currency.format(row.advance)} unallocated`}
                <ErpDocument
                  id={row.receipt_document_id}
                  key={row.reversed_at || row.id}
                  label="Preview payment receipt"
                />
                {!row.reversed_at &&
                  (reversing === row.id ? (
                    <form onSubmit={reverse}>
                      <label>
                        Reversal reason
                        <textarea name="reason" required />
                      </label>
                      <label>
                        <input
                          name="reversal_confirmed"
                          type="checkbox"
                          required
                        />{' '}
                        Confirm the payment reversal or correction
                      </label>
                      <button type="submit" disabled={saving}>
                        Post reversal
                      </button>
                      <button type="button" onClick={() => setReversing(null)}>
                        Keep receipt
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setReversing(row.id)}
                    >
                      Reverse payment receipt
                    </button>
                  ))}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
