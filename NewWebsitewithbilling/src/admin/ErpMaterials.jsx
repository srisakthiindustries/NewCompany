import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';

const itemFields = [
  ['description', 'Material description', true],
  ['grade', 'Material grade'],
  ['heat_number', 'Heat number'],
  ['batch_number', 'Batch number'],
  ['dimensions', 'Dimensions'],
  ['unit', 'Unit', true],
  ['location', 'Storage location', true],
  ['received_quantity', 'Received quantity', true, 'number'],
  ['accepted_quantity', 'Accepted quantity', true, 'number'],
  ['received_weight', 'Received weight (kg)', false, 'number'],
  ['accepted_weight', 'Accepted weight (kg)', false, 'number']
];
const stockStatus = {
  raw: 'Raw material available',
  incoming_rejected: 'Incoming material rejected',
  wip: 'Work in progress',
  finished: 'Quality-approved components',
  rejected: 'Rejected components',
  rework: 'Rework',
  scrap: 'Scrap'
};
const path = 'erp/materials';

export default function ErpMaterials() {
  const [branches, setBranches] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [branch, setBranch] = useState('');
  const [customer, setCustomer] = useState('');
  const [ownership,setOwnership] = useState('customer');
  const [receipts, setReceipts] = useState([]);
  const [stock, setStock] = useState([]);
  const [orders, setOrders] = useState([]);
  const [view, setView] = useState('receipts');
  const [detail, setDetail] = useState(null);
  const [creating, setCreating] = useState(false);
  const [lines, setLines] = useState([1]);
  const [busy, setBusy] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const branchQuery = '?branchId=' + branch;

  useEffect(() => {
    request('billing/vendors').then((result) => setVendors(result.data)).catch(() => setVendors([]));
    Promise.all([request('documents/branches'), request('billing/customers')])
      .then(([locations, clients]) => {
        setBranches(locations);
        setCustomers(clients.data);
        if (locations.length === 1) setBranch(String(locations[0].id));
      })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    let active = true;
    setReceipts([]);
    setStock([]);
    setOrders([]);
    if (branch)
      Promise.all([
        request(path + '/inwards' + branchQuery),
        request(path + '/stock' + branchQuery),
        request('erp/work-orders' + branchQuery)
      ])
        .then(([inwards, balances, workOrders]) => {
          if (active) {
            setReceipts(inwards);
            setStock(balances);
            setOrders(workOrders);
          }
        })
        .catch((err) => {
          if (active) setError(err.message);
        });
    return () => {
      active = false;
    };
  }, [branch, branchQuery]);

  async function open(id) {
    setCreating(false);
    setError('');
    setConfirming(false);
    setBusy(true);
    try {
      setDetail(await request(path + '/inwards/' + id));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function receive(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const body = {
      branch_id: branch,
      customer_id: customer,
      ownership,
      vendor_id: values.vendor_id || null,
      work_order_id: values.work_order_id || null,
      inward_on: values.inward_on,
      challan_on: values.challan_on,
      challan_number: values.challan_number,
      remarks: values.remarks,
      items: lines.map((line) =>
        Object.fromEntries(
          itemFields.map(([key]) => [key, values[`${line}.${key}`]])
        )
      )
    };
    try {
      const receipt = await request(path + '/inwards', 'POST', body);
      setReceipts(await request(path + '/inwards' + branchQuery));
      await open(receipt.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setError('');
    setBusy(true);
    try {
      const receipt = await request(
        path + `/inwards/${detail.receipt.id}/confirm`,
        'POST'
      );
      setDetail((current) => ({ ...current, receipt }));
      const [inwards, balances] = await Promise.all([
        request(path + '/inwards' + branchQuery),
        request(path + '/stock' + branchQuery)
      ]);
      setReceipts(inwards);
      setStock(balances);
      setConfirming(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="platform-panel space-y-3">
      <h2>Material inward and stock</h2>
      {error && <p role="alert">{error}</p>}
      <label>
        Branch
        <select
          value={branch}
          disabled={busy}
          onChange={(event) => {
            setBranch(event.target.value);
            setDetail(null);
            setCreating(false);
            setCustomer('');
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
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={view === 'receipts'}
          onClick={() => {
            setView('receipts');
            setCustomer('');
          }}
        >
          Material inward
        </button>
        <button
          type="button"
          aria-pressed={view === 'stock'}
          onClick={() => {
            setView('stock');
            setCreating(false);
            setDetail(null);
            setCustomer('');
          }}
        >
          Stock balances
        </button>
      </div>
      {!busy && !branches.length && <p>Add a branch in Company documents.</p>}
      {view === 'receipts' && branch && (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDetail(null);
              setCustomer('');
              setLines([1]);
              setCreating(true);
            }}
          >
            New inward
          </button>
          <ul>
            {receipts.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => open(row.id)}
                >
                  {row.inward_number} · {row.customer_name} · {row.ownership==='company'?'Company stock':'Customer stock'} ·{' '}
                  {row.challan_number} ·{' '}
                  {row.confirmed_at ? 'Confirmed' : 'Draft'}
                </button>
              </li>
            ))}
          </ul>
          {creating && (
            <form onSubmit={receive}>
              <fieldset className="space-y-3" disabled={busy}>
                <legend>New inward receipt</legend>
                <label>
                  Customer
                  <select
                    value={customer}
                    onChange={(event) => setCustomer(event.target.value)}
                    required
                  >
                    <option value="">Choose a customer</option>
                    {customers
                      .filter((row) => row.active)
                      .map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.company_name || row.customer_name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Work order
                  <select name="work_order_id" key={customer} required={ownership==='company'}>
                    <option value="">Choose a work order</option>
                    {orders
                      .filter(
                        (row) =>
                          String(row.customer_id) === customer &&
                          !['Draft', 'Closed', 'Cancelled'].includes(row.status)
                      )
                      .map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.order_number} · {row.customer_reference}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Inward date
                  <input type="date" name="inward_on" required />
                </label>
                <label>
                  {ownership==='company'?'Internal receipt date':'Customer Delivery Challan date'}
                  <input type="date" name="challan_on" required />
                </label>
                <label>
                  {ownership==='company'?'Internal receipt reference':'Customer Delivery Challan number'}
                  <input name="challan_number" required />
                </label>
                <label>Material owner <select value={ownership} onChange={(event)=>setOwnership(event.target.value)}>
                  <option value="customer">Customer-supplied material</option><option value="company">Company-owned material for this work order</option>
                </select></label>
                {ownership === 'company' && <label>Vendor <select name="vendor_id">
                  <option value="">Select vendor (optional)</option>
                  {vendors.filter((vendor) => vendor.active).map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.vendor_code} · {vendor.company_name || vendor.vendor_name}</option>)}
                </select></label>}
                <label>
                  Remarks
                  <textarea name="remarks" />
                </label>
                {lines.map((line, index) => (
                  <fieldset className="grid gap-2 sm:grid-cols-2" key={line}>
                    <legend>Material item {index + 1}</legend>
                    {itemFields.map(([key, label, required, type = 'text']) => (
                      <label key={key}>
                        {label}
                        <input
                          type={type}
                          name={`${line}.${key}`}
                          required={required}
                          min={type === 'number' ? '0' : undefined}
                          step={type === 'number' ? '0.0001' : undefined}
                        />
                      </label>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setLines(lines.filter((id) => id !== line))
                      }
                    >
                      Remove item
                    </button>
                  </fieldset>
                ))}
                <button
                  type="button"
                  disabled={lines.length >= 100}
                  onClick={() =>
                    setLines([...lines, Math.max(0, ...lines) + 1])
                  }
                >
                  Add material item
                </button>
                <button type="submit" disabled={!lines.length}>
                  Save draft
                </button>
                <button type="button" onClick={() => setCreating(false)}>
                  Cancel
                </button>
              </fieldset>
            </form>
          )}
          {detail && (
            <article className="space-y-2">
              <h3>
                {detail.receipt.inward_number} ·{' '}
                {detail.receipt.confirmed_at ? 'Confirmed' : 'Draft'}
              </h3>
              <p>Customer challan {detail.receipt.challan_number}</p>
              {detail.receipt.vendor_id && <p>Vendor {vendors.find((vendor) => vendor.id === detail.receipt.vendor_id)?.vendor_name || detail.receipt.vendor_id}</p>}
              <ul>
                {detail.items.map((row) => (
                  <li key={row.id}>
                    {row.description} · {row.location} · {row.accepted_quantity}{' '}
                    {row.unit} accepted · {row.rejected_quantity} {row.unit}{' '}
                    rejected
                  </li>
                ))}
              </ul>
              {!detail.receipt.confirmed_at &&
                (confirming ? (
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} onClick={confirm}>
                      Confirm and post stock
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirming(false)}
                    >
                      Keep draft
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirming(true)}>
                    Review confirmation
                  </button>
                ))}
            </article>
          )}
        </>
      )}
      {view === 'stock' && branch && (
        <>
          <label>
            Customer
            <select
              value={customer}
              onChange={(event) => setCustomer(event.target.value)}
            >
              <option value="">All customers</option>
              {customers.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.company_name || row.customer_name}
                </option>
              ))}
            </select>
          </label>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  {[
                    'Customer',
                    'Inward / challan',
                    'Material',
                    'Batch / heat',
                    'Stock',
                    'Quantity',
                    'Weight (kg)'
                  ].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {stock
                  .filter(
                    (row) => !customer || String(row.customer_id) === customer
                  )
                  .map((row) => (
                    <tr key={`${row.batch_id}-${row.account}`}>
                      <td>{row.customer_name}</td>
                      <td>
                        {row.inward_number} · {row.challan_number} · {row.ownership==='company'?'Company stock':'Customer stock'}
                      </td>
                      <td>
                        {row.description} · {row.location}
                      </td>
                      <td>
                        {[row.batch_number, row.heat_number]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </td>
                      <td>{stockStatus[row.account] || row.account}</td>
                      <td>
                        {row.quantity} {row.unit}
                      </td>
                      <td>{row.weight}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {!stock.some(
            (row) => !customer || String(row.customer_id) === customer
          ) && <p>No posted stock for this selection.</p>}
        </>
      )}
    </section>
  );
}
