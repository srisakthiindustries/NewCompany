import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';

const indianNumber = new Intl.NumberFormat('en-IN', {
  maximumFractionDigits: 4
});
const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR'
});
const stockLabels = {
  raw: 'Raw material',
  wip: 'Work in progress',
  finished: 'Ready for dispatch',
  incoming_rejected: 'Incoming rejection',
  rejected: 'Production rejection',
  rework: 'Rework',
  scrap: 'Scrap pending return'
};
const metrics = {
  sales: {
    quotations_pending: 'Quoted RFQs',
    quotations_approved: 'Approved RFQs',
    active_orders: 'Active work orders',
    pending_order_quantity: 'Pending order quantity'
  },
  production: {
    planned_today: 'Planned today',
    actual_today: 'Produced today',
    active_jobs: 'Active job cards',
    inspected_jobs: 'Fully inspected job cards',
    machine_running_hours: 'Machine running hours',
    accepted: 'Accepted',
    rejected: 'Rejected',
    rework: 'Rework'
  },
  finance: {
    posted_challans: 'Dispatched challans',
    pending_deliveries: 'Pending deliveries',
    unbilled_challans: 'Unbilled challans',
    known_unbilled_value: 'Unbilled per-component and per-kg value',
    taxable_job_work: 'Taxable job work',
    gst_amount: 'GST',
    gross_job_work: 'Gross job work invoiced',
    payments_received: 'Payments received',
    outstanding: 'Outstanding job work',
    overdue_invoices: 'Overdue invoices'
  }
};
const currencyMetrics = new Set([
  'known_unbilled_value',
  'taxable_job_work',
  'gst_amount',
  'gross_job_work',
  'payments_received',
  'outstanding'
]);

function Metrics({ title, values, labels }) {
  return (
    <section>
      <h3 className="font-semibold">{title}</h3>
      <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {Object.entries(labels).map(([key, label]) => (
          <div className="rounded border p-2" key={key}>
            <dt>{label}</dt>
            <dd className="font-semibold">
              {(currencyMetrics.has(key) ? inr : indianNumber).format(
                values[key]
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export default function ErpDashboard({ company,onNavigate }) {
  const [branches, setBranches] = useState([]),
    [customers, setCustomers] = useState([]);
  const [data, setData] = useState(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(true);
  const [qualityOptions,setQualityOptions]=useState({parts:[],machines:[],staff:[],orders:[]});
  const today = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Kolkata'
  }).format(new Date());
  useEffect(() => {
    Promise.all([request('documents/branches'), request('billing/customers')])
      .then(([locations, clients]) => {
        setBranches(locations);
        setCustomers(clients.data);
      })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, []);

  async function chooseBranch(event) {
    const branchId=event.target.value;
    if (!branchId) {setQualityOptions({parts:[],machines:[],staff:[],orders:[]});return;}
    setBusy(true);setError('');
    try {
      const [parts,machines,access,orders]=await Promise.all([request('erp/components'),request('erp/production/fleet'),request('erp/access'),request(`erp/work-orders?branchId=${branchId}`)]);
      setQualityOptions({parts,machines,staff:access.employees,orders});
    } catch (err) {setError(err.message);}
    finally {setBusy(false);}
  }

  async function load(event) {
    event.preventDefault();
    setError('');
    setData(null);
    setBusy(true);
    try {
      setData(
        await request(
          'erp/dashboard?' +
            new URLSearchParams(new FormData(event.currentTarget))
        )
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="platform-panel space-y-4">
      <h2>Job work Command Center</h2>
      <p>{company.display_name || company.company_name}</p>
      {error && <p role="alert">{error}</p>}
      {!busy && !branches.length && (
        <p>Add a branch in Company documents to view job work metrics.</p>
      )}
      {branches.length > 0 && (
        <form onSubmit={load}>
          <fieldset
            disabled={busy}
            className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4"
          >
            <label>
              Branch
              <select name="branchId" required defaultValue="" onChange={chooseBranch}>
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
            <label>
              From
              <input
                type="date"
                name="start"
                required
                defaultValue={today.slice(0, 7) + '-01'}
              />
            </label>
            <label>
              To
              <input type="date" name="end" required defaultValue={today} />
            </label>
            <fieldset className="grid gap-2 sm:col-span-2 sm:grid-cols-2 lg:col-span-4 lg:grid-cols-5">
              <legend>Operation quality filters</legend>
              <label>Component <select name="componentId"><option value="">All components</option>{qualityOptions.parts.map((row)=><option key={row.id} value={row.id}>{row.customer_part_number}</option>)}</select></label>
              <label>PO <select name="orderId"><option value="">All POs</option>{qualityOptions.orders.map((row)=><option key={row.id} value={row.id}>{row.customer_reference}</option>)}</select></label>
              <label>Machine <select name="machineId"><option value="">All machines</option>{qualityOptions.machines.map((row)=><option key={row.id} value={row.id}>{row.machine_name}</option>)}</select></label>
              <label>Operator <select name="operatorId"><option value="">All operators</option>{qualityOptions.staff.map((row)=><option key={row.id} value={row.id}>{row.full_name || row.username}</option>)}</select></label>
              <label>Shift <input name="shift" maxLength={80}/></label>
            </fieldset>
            <button type="submit">{busy ? 'Loading…' : 'Apply filters'}</button>
          </fieldset>
        </form>
      )}
      {data && (
        <>
          <Metrics
            title="Sales and CRM"
            values={data.sales}
            labels={metrics.sales}
          />
          <Metrics
            title="Production"
            values={data.production}
            labels={metrics.production}
          />
          {data.pipeline && <section className="space-y-2">
            <h3>Customer pipeline</h3>
            <button type="button" onClick={()=>onNavigate('customer-pipeline')}>{data.pipeline.new_enquiries} new enquiries · {data.pipeline.awaiting_drawings} awaiting drawings</button>
            <button type="button" onClick={()=>onNavigate('sample-development')}>{data.pipeline.active_samples} samples in development · {data.pipeline.awaiting_sample_approval} awaiting approval</button>
          </section>}
          <section className="space-y-2">
            <h3>Operation quality and calibration</h3>
            {data.calibration!=null && <button type="button" onClick={()=>onNavigate('instruments')}>{data.calibration} instruments requiring calibration review</button>}
            <ul>{data.quality?.map((row)=><li key={`${row.id}-${row.operation_code}`}>
              <button type="button" onClick={()=>onNavigate('traceability',row.number)}>{row.number} · {row.customer_part_number} · {row.operation_code} {row.operation_name} · {row.status}</button>
            </li>)}</ul>
            {!data.quality?.length && <p>No operation inspection alerts match these filters.</p>}
          </section>
          <Metrics
            title="Dispatch and billing"
            values={data.finance}
            labels={metrics.finance}
          />
          <h3>Customer materials</h3>
          <p>{data.flows.received_today} inward receipts today</p>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  {[
                    'Customer',
                    'Stock',
                    'Quantity',
                    'Weight (kg)',
                    'Oldest (days)',
                    'Negative batches'
                  ].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.materials.map((row) => (
                  <tr key={`${row.customer_name}-${row.account}-${row.unit}`}>
                    <td>{row.customer_name}</td>
                    <td>{stockLabels[row.account]}</td>
                    <td>
                      {row.quantity} {row.unit}
                    </td>
                    <td>{row.weight}</td>
                    <td>{row.oldest_days}</td>
                    <td>{row.negative_batches}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
