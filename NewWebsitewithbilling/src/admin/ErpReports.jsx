import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import ErpDocument from './ErpDocument';

const reports = {
  materials: 'Materials and inward registers',
  production: 'Production summary',
  machines: 'Machine and operator activity',
  dispatch: 'Delivery Challan register',
  financial: 'Job work billing and GST',
  payments: 'Payment register',
  profitability: 'Job work profitability',
  enquiries: 'Customer enquiries', samples: 'Sample development', quotations: 'Quotation status',
  orders: 'Pending purchase orders and line balances', operations: 'Operation-wise production',
  first_setting: 'First-setting inspections', hourly: 'In-process inspections', final_quality: 'Final inspections',
  nonconformance: 'Rejection and rework cases', pending_dispatch: 'Pending deliveries',
  customer_sales: 'Customer sales', receivables: 'Outstanding payments'
};
const componentReports=new Set(['samples','orders','operations','first_setting','hourly','final_quality','nonconformance','pending_dispatch']);
const money = new Set([
  'taxable',
  'total_cgst',
  'total_sgst',
  'total_igst',
  'grand_total',
  'amount',
  'cash_allocated',
  'tds',
  'advance',
  'revenue',
  'hourly_rate',
  'processing_expenses',
  'allocated_processing_cost',
  'estimated_job_profit'
]);
const currency = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR'
});
const date = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeZone: 'UTC'
});
const label = (key) => key.replaceAll('_', ' ');
const format = (key, value) =>
  value == null
    ? '—'
    : money.has(key)
      ? currency.format(value)
      : /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? date.format(new Date(value))
        : value;
const xml = (value) =>
  String(value ?? '').replace(
    /[&<>\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char] || ''
  );
const csv = (value) => {
  const text = String(value ?? '');
  return (
    '"' +
    (/^\s*[=+@-]/.test(text) && !/^[-+]?\d+(\.\d+)?$/.test(text)
      ? "'" + text
      : text
    ).replaceAll('"', '""') +
    '"'
  );
};

export default function ErpReports() {
  const [branches, setBranches] = useState([]),
    [customers, setCustomers] = useState([]),
    [parts, setParts] = useState([]),
    [report, setReport] = useState('production');
  const [data, setData] = useState(null),
    [filters, setFilters] = useState(null),
    [doc, setDoc] = useState(null),
    [page, setPage] = useState(0);
  const [busy, setBusy] = useState(true),
    [error, setError] = useState('');
  const keys = Object.keys(data?.rows[0] || {});
  const size = 25;

  useEffect(() => {
    Promise.all([request('documents/branches'), request('billing/customers'),request('erp/components')])
      .then(([locations, clients,components]) => {
        setBranches(locations);
        setCustomers(clients.data);
        setParts(components);
      })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, []);

  async function load(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setData(null);
    setDoc(null);
    setPage(0);
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    try {
      setData(
        await request(`erp/reports/${report}?` + new URLSearchParams(fields))
      );
      setFilters(fields);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function preparePrint() {
    setBusy(true);
    setError('');
    try {
      setDoc(await request(`erp/reports/${report}/print`, 'POST', filters));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function download(asSpreadsheet) {
    const list = [
      keys.map(label),
      ...data.rows.map((row) => keys.map((key) => row[key]))
    ];
    const file = asSpreadsheet
      ? [
          '<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>',
          '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="ERP report"><Table>',
          ...list.map(
            (row) =>
              '<Row>' +
              row
                .map(
                  (value) =>
                    '<Cell><Data ss:Type="String">' +
                    xml(value) +
                    '</Data></Cell>'
                )
                .join('') +
              '</Row>'
          ),
          '</Table></Worksheet></Workbook>'
        ]
      : ['\ufeff' + list.map((row) => row.map(csv).join(',')).join('\r\n')];
    const url = URL.createObjectURL(
      new Blob(file, {
        type: asSpreadsheet
          ? 'application/vnd.ms-excel'
          : 'text/csv;charset=utf-8'
      })
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${report}-${data.start}-${data.end}.${asSpreadsheet ? 'xml' : 'csv'}`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="platform-panel space-y-3">
      <h2>ERP reports</h2>
      {error && <p role="alert">{error}</p>}
      <form onSubmit={load}>
        <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
          <label>
            Report
            <select
              value={report}
              onChange={(event) => {
                setReport(event.target.value);
                setData(null);
                setDoc(null);
              }}
            >
              {Object.entries(reports).map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Branch
            <select required name="branchId" defaultValue="">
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
            <select name="customerId">
              <option value="">All customers</option>
              {customers.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.company_name || row.customer_name}
                </option>
              ))}
            </select>
          </label>
          {componentReports.has(report) && <label>Component <select name="componentId">
            <option value="">All components</option>
            {parts.map((row)=><option key={row.id} value={row.id}>{row.customer_part_number} · {row.name}</option>)}
          </select></label>}
          <label>
            From
            <input type="date" name="start" required />
          </label>
          <label>
            To
            <input type="date" name="end" required />
          </label>
          {report === 'production' && (
            <label>
              Group by
              <select name="group">
                <option value="day">Day</option>
                <option value="week">Week</option>
                <option value="month">Month</option>
              </select>
            </label>
          )}
          <button type="submit">{busy ? 'Loading…' : 'Run report'}</button>
        </fieldset>
      </form>
      {data && (
        <>
          <h3>{data.title}</h3>
          {report === 'profitability' && (
            <p>
              Estimates allocate recorded processing costs to the billed share
              of accepted components. A missing machine rate leaves the estimate
              blank.
            </p>
          )}
          {data.rows.length ? (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr>
                      {keys.map((key) => (
                        <th className="p-2 capitalize" key={key} scope="col">
                          {label(key)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows
                      .slice(page * size, (page + 1) * size)
                      .map((row, index) => (
                        <tr key={index}>
                          {keys.map((key) => (
                            <td className="p-2" key={key}>
                              {format(key, row[key])}
                            </td>
                          ))}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              {data.rows.length > size && (
                <div className="flex gap-3">
                  <button
                    type="button"
                    disabled={page === 0}
                    onClick={() => setPage(page - 1)}
                  >
                    Previous
                  </button>
                  <span>
                    Page {page + 1} of {Math.ceil(data.rows.length / size)}
                  </span>
                  <button
                    type="button"
                    disabled={(page + 1) * size >= data.rows.length}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </button>
                </div>
              )}
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={() => download(false)}>
                  Export CSV
                </button>
                <button type="button" onClick={() => download(true)}>
                  Export Excel XML
                </button>
                <button type="button" disabled={busy} onClick={preparePrint}>
                  Prepare printable report
                </button>
              </div>
            </>
          ) : (
            <p>No records for this selection.</p>
          )}
          {doc && (
            <ErpDocument id={doc.id} key={doc.id} label="Preview report" />
          )}
        </>
      )}
    </section>
  );
}
