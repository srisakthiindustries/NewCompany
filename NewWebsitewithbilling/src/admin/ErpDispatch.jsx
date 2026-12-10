import React, { useEffect, useState } from 'react';
import ErpDocument from './ErpDocument';
import ErpCommercialFiles from './ErpCommercialFiles';
import { request } from '../services/platform';

const path = 'erp/dispatch';
const nextAction = {
  Draft: ['confirm', 'Confirm challan'],
  Confirmed: ['dispatch', 'Post dispatch'],
  Dispatched: ['acknowledge', 'Record acknowledgment']
};

export default function ErpDispatch() {
  const [branches, setBranches] = useState([]),
    [customers, setCustomers] = useState([]);
  const [branch, setBranch] = useState(''),
    [customer, setCustomer] = useState('');
  const [available, setAvailable] = useState([]),
    [challans, setChallans] = useState([]);
  const [detail, setDetail] = useState(null),
    [creating, setCreating] = useState(false);
  const [requestId, setRequestId] = useState(''),
    [action, setAction] = useState('');
  const [busy, setBusy] = useState(true),
    [error, setError] = useState('');
  const query = '?branchId=' + branch;

  useEffect(() => {
    Promise.all([request('documents/branches'), request('billing/customers')])
      .then(([locations, clients]) => {
        setBranches(locations);
        setCustomers(clients.data.filter((row) => row.active));
        if (locations.length === 1) setBranch(String(locations[0].id));
      })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    let active = true;
    setChallans([]);
    if (branch)
      request(path + '/challans' + query)
        .then((rows) => {
          if (active) setChallans(rows);
        })
        .catch((err) => {
          if (active) setError(err.message);
        });
    return () => {
      active = false;
    };
  }, [branch, query]);

  useEffect(() => {
    let active = true;
    setAvailable([]);
    if (branch && customer && creating)
      request(path + '/available' + query + '&customerId=' + customer)
        .then((rows) => {
          if (active) setAvailable(rows);
        })
        .catch((err) => {
          if (active) setError(err.message);
        });
    return () => {
      active = false;
    };
  }, [branch, customer, creating, query]);

  async function open(id) {
    setCreating(false);
    setBusy(true);
    setError('');
    setAction('');
    try {
      setDetail(await request(path + '/challans/' + id));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const values = new FormData(event.currentTarget);
    const items = available
      .filter((row) => values.get(`quantity.${row.id}`))
      .map((row) => ({
        job_id: row.id,
        quantity: values.get(`quantity.${row.id}`),
        weight: values.get(`weight.${row.id}`)
      }));
    try {
      const challan = await request(path + '/challans', 'POST', {
        ...Object.fromEntries(values),
        branch_id: branch,
        customer_id: customer,
        request_id: requestId,
        items
      });
      setChallans(await request(path + '/challans' + query));
      await open(challan.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function post(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const challan = await request(
        `${path}/challans/${detail.challan.id}/${action}`,
        'POST',
        {
          ...values,
          stock_return_confirmed: values.stock_return_confirmed === 'on'
        }
      );
      setDetail((current) => ({ ...current, challan }));
      setAction('');
      setChallans(await request(path + '/challans' + query));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="platform-panel space-y-3">
      <h2>Delivery Challans and dispatch</h2>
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
      <button
        type="button"
        disabled={busy || !branch}
        onClick={() => {
          setDetail(null);
          setCreating(true);
          setCustomer('');
          setRequestId(crypto.randomUUID());
        }}
      >
        New finished goods challan
      </button>
      <ul>
        {challans.map((row) => (
          <li key={row.id}>
            <button type="button" disabled={busy} onClick={() => open(row.id)}>
              {row.number} · {row.customer_name} · {row.status} ·{' '}
              {row.billing_status}
            </button>
          </li>
        ))}
      </ul>
      {creating && (
        <form onSubmit={save}>
          <fieldset className="space-y-2" disabled={busy}>
            <legend>Finished component delivery</legend>
            <label>
              Customer
              <select
                required
                value={customer}
                onChange={(event) => setCustomer(event.target.value)}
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
              Challan date
              <input type="date" name="challan_on" required />
            </label>
            <label>
              Delivery address
              <textarea
                name="delivery_address"
                placeholder="Leave blank to use saved shipping address"
              />
            </label>
            <label>
              Vehicle number
              <input name="vehicle_number" />
            </label>
            <label>
              Transport details
              <input name="transport_details" />
            </label>
            <label>Packing details <textarea name="packing_details" maxLength={4000} /></label>
            <label>
              E-way bill reference
              <input name="eway_reference" />
            </label>
            <label>
              Remarks
              <textarea name="remarks" />
            </label>
            {customer && !available.length && (
              <p>
                No quality-approved quantities available for this customer and
                branch.
              </p>
            )}
            {available.map((row) => (
              <fieldset key={row.id} className="grid gap-2 sm:grid-cols-2">
                <legend>
                  {row.job_number} · {row.customer_part_number} · {row.quantity}{' '}
                  {row.unit} and {row.weight} kg available
                </legend>
                <label>
                  Dispatch quantity
                  <input
                    type="number"
                    min="0.0001"
                    max={row.quantity}
                    step="0.0001"
                    name={`quantity.${row.id}`}
                  />
                </label>
                <label>
                  Dispatch weight (kg)
                  <input
                    type="number"
                    min="0"
                    max={row.weight}
                    step="0.0001"
                    name={`weight.${row.id}`}
                  />
                </label>
              </fieldset>
            ))}
            <button type="submit" disabled={!available.length}>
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
            {detail.challan.number} · {detail.challan.status}
          </h3>
          <ul>
            {detail.items.map((row) => (
              <li key={row.id}>
                {row.customer_part_number} · {row.quantity} {row.unit} ·{' '}
                {row.weight} kg · {row.job_number} · {row.order_number}
                {row.line_number && ` · PO line ${row.line_number}`}
                {row.batch_number && ` · Batch ${row.batch_number}`}
                {!!row.final_inspections?.length && <ul>{row.final_inspections.map((approval) => <li key={approval.inspection_id}>
                  {approval.quantity} {row.unit} <ErpDocument id={approval.report_id} label={`FINAL-QC-${approval.inspection_id}`} />
                </li>)}</ul>}
              </li>
            ))}
          </ul>
          {detail.challan.acknowledgment && (
            <p>{detail.challan.acknowledgment}</p>
          )}
          {detail.challan.packing_details && <p>Packing: {detail.challan.packing_details}</p>}
          {['Dispatched','Acknowledged'].includes(detail.challan.status) && <ErpCommercialFiles key={detail.challan.id} kind="dispatch" recordId={detail.challan.id} />}
          <ErpDocument
            id={detail.challan.business_document_id}
            key={`${detail.challan.id}-${detail.challan.status}`}
            label="Preview branded Delivery Challan"
          />
          {nextAction[detail.challan.status] &&
            (action ? (
              <form onSubmit={post}>
                {action === 'acknowledge' && (
                  <label>
                    Receiver acknowledgment
                    <textarea name="acknowledgment" required />
                  </label>
                )}
                {action === 'cancel' && (
                  <>
                    <label>
                      Cancellation reason
                      <textarea name="reason" required />
                    </label>
                    {detail.challan.status === 'Dispatched' && (
                      <label>
                        <input
                          name="stock_return_confirmed"
                          type="checkbox"
                          required
                        />{' '}
                        The delivered goods have physically returned to stock
                      </label>
                    )}
                  </>
                )}
                <button type="submit" disabled={busy}>
                  {action === 'cancel'
                    ? 'Confirm cancellation'
                    : nextAction[detail.challan.status][1]}
                </button>
                <button type="button" onClick={() => setAction('')}>
                  Keep challan
                </button>
              </form>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    setAction(nextAction[detail.challan.status][0])
                  }
                >
                  {nextAction[detail.challan.status][1]}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setAction('cancel')}
                >
                  Cancel Delivery Challan
                </button>
              </>
            ))}
        </article>
      )}
    </section>
  );
}
