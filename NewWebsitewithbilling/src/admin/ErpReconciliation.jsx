import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import ErpDocument from './ErpDocument';

const path = 'erp/reconciliation';
const columns = {
  inward_number: 'Inward',
  challan_number: 'Customer challan',
  description: 'Material',
  grade: 'Grade',
  heat_number: 'Heat',
  batch_number: 'Batch',
  account: 'Stock status',
  measure: 'Unit',
  opening_quantity: 'Opening quantity',
  period_quantity: 'Net movement',
  closing_quantity: 'Closing quantity',
  opening_weight: 'Opening kg',
  period_weight: 'Net weight movement',
  closing_weight: 'Closing kg',
  age_days: 'Age (days)'
};

function csvCell(value) {
  const text = String(value ?? '');
  const safe =
    /^[\s]*[=+@\-]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)
      ? "'" + text
      : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export default function ErpReconciliation() {
  const [branches, setBranches] = useState([]),
    [customers, setCustomers] = useState([]);
  const [data, setData] = useState(null),
    [filters, setFilters] = useState(null),
    [statement, setStatement] = useState(null);
  const [busy, setBusy] = useState(true),
    [error, setError] = useState('');

  useEffect(() => {
    Promise.all([request('documents/branches'), request('billing/customers')])
      .then(([locations, clients]) => {
        setBranches(locations);
        setCustomers(clients.data);
      })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, []);

  async function load(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    setStatement(null);
    setData(null);
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      setData(await request(path + '?' + new URLSearchParams(values)));
      setFilters(values);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function printStatement() {
    setError('');
    setBusy(true);
    try {
      setStatement(await request(path + '/statement', 'POST', filters));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    const lines = [
      Object.values(columns),
      ...data.quantities.map((row) =>
        Object.keys(columns).map((key) => row[key])
      )
    ];
    const url = URL.createObjectURL(
      new Blob(
        [
          '\ufeff' +
            lines.map((line) => line.map(csvCell).join(',')).join('\r\n')
        ],
        { type: 'text/csv;charset=utf-8' }
      )
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `material-reconciliation-${data.start}-${data.end}.csv`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="platform-panel space-y-3">
      <h2>Customer material reconciliation</h2>
      {error && <p role="alert">{error}</p>}
      <form onSubmit={load}>
        <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
          <label>
            Branch
            <select required name="branchId">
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
            <select required name="customerId">
              <option value="">Choose a customer</option>
              {customers.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.company_name || row.customer_name}
                </option>
              ))}
            </select>
          </label>
          <label>
            From
            <input type="date" name="start" required />
          </label>
          <label>
            To
            <input type="date" name="end" required />
          </label>
          {[
            ['grade', 'Material grade'],
            ['heat', 'Heat number'],
            ['batch', 'Batch number'],
            ['challan', 'Customer inward challan']
          ].map(([key, label]) => (
            <label key={key}>
              {label}
              <input name={key} />
            </label>
          ))}
          <button type="submit">Run reconciliation</button>
        </fieldset>
      </form>
      {data && (
        <>
          <h3>
            {data.customer} · {data.start} to {data.end}
          </h3>
          <dl className="grid gap-3 sm:grid-cols-3">
            {Object.entries(data.weights).map(([key, value]) => (
              <div key={key}>
                <dt className="capitalize">{key.replaceAll('_', ' ')}</dt>
                <dd>{value} kg</dd>
              </div>
            ))}
          </dl>
          <p>Quantities are shown by stock account and unit.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  {Object.values(columns).map((label) => (
                    <th scope="col" className="p-2" key={label}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.quantities.map((row) => (
                  <tr key={`${row.batch_id}-${row.account}-${row.measure}`}>
                    {Object.keys(columns).map((key) => (
                      <td className="p-2" key={key}>
                        {key === 'account'
                          ? row[key].replaceAll('_', ' ')
                          : row[key] || '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" onClick={exportCsv}>
            Export CSV
          </button>
          <button type="button" disabled={busy} onClick={printStatement}>
            Prepare branded statement
          </button>
          {statement && (
            <ErpDocument
              id={statement.id}
              key={statement.id}
              label="Preview reconciliation statement"
            />
          )}
        </>
      )}
    </section>
  );
}
