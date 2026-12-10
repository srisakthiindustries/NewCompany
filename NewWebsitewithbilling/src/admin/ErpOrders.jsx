import React, { useEffect, useState } from 'react';
import { allowedSalesTaxes, gstTreatment, salesTaxOptions } from '../services/gst-treatments';
import { request } from '../services/platform';
import ErpDocument from './ErpDocument';
import ErpCommercialFiles from './ErpCommercialFiles';

const drawings = [
  ['drawing_number', 'Drawing number'],
  ['revision', 'Drawing revision'],
  ['effective_on', 'Drawing effective date', 'date'],
  ['unit', 'Unit of measure']
];
const specs = [
  ['received_on', 'Drawing received date', 'date'],
  ['material_grade', 'Material grade'],
  ['material_specification', 'Material specification'],
  ['raw_material_dimensions', 'Raw material dimensions'],
  ['technical_requirements', 'Technical requirements'],
  ['dimensional_tolerances', 'Dimensional tolerances'],
  ['raw_weight', 'Raw weight per component (kg)', 'number'],
  ['finished_weight', 'Finished weight (kg)', 'number'],
  ['cycle_time_minutes', 'Cycle time (minutes)', 'number'],
  ['operations', 'Manufacturing operations'],
  ['inspection_requirements', 'Inspection requirements'],
  ['packing_instructions', 'Packing instructions']
];
const rates = [
  ['effective_on', 'Rate effective date', 'date'],
  ['rate', 'Job work rate (INR)', 'number'],
  ['hsn_sac', 'HSN/SAC'],
  ['gst_rate', 'GST rate (%)', 'number']
];
const methods = {
  component: 'Per component',
  kilogram: 'Per kilogram',
  operation: 'Per operation',
  hour: 'Per hour',
  batch: 'Per batch',
  fixed: 'Fixed charge'
};
const quoteCosts = { material:'Material',labour:'Labour',tooling:'Tooling',inspection:'Inspection',packing_transport:'Packing and transport' };
const quoteTransitions = {
  Draft:['Submitted','Rejected'],Legacy:['Submitted','Rejected'],
  Submitted:['Under negotiation','Accepted','Rejected'],
  'Under negotiation':['Submitted','Accepted','Rejected']
};
const currency = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 4
});
const dates = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeZone: 'UTC'
});
const displayDate = (value) => dates.format(new Date(value));

function DraftGstField({ customer }) {
  const treatment = gstTreatment(customer?.gst_treatment);
  if (!treatment) return null;
  return (
    <label>Proposed GST treatment <select name="tax_treatment" defaultValue="">
      <option value="">Decide before invoicing</option>
      {allowedSalesTaxes(treatment).map((mode) => <option key={mode} value={mode}>{salesTaxOptions[mode]}</option>)}
    </select></label>
  );
}

function AgreementSelect({ customer }) {
  const [rows,setRows] = useState([]);
  const [error,setError] = useState('');
  useEffect(() => {
    let active = true;
    request(`erp/customer-agreements?customerId=${customer}`)
      .then((data) => { if(active) setRows(data); })
      .catch((err) => { if(active) setError(err.message); });
    return () => { active = false; };
  }, [customer]);
  return (
    <label>Customer agreement (optional)
      <select name="agreement_id" defaultValue="">
        <option value="">No agreement</option>
        {rows.map((row) => <option key={row.id} value={row.id}>{row.agreement_number} · {row.renewal_status}</option>)}
      </select>
      {error && <span role="alert">Could not load agreements. {error}</span>}
    </label>
  );
}

function Fields({ fields, prefix = '', required = true }) {
  return fields.map(([key, label, type = 'text']) => (
    <label key={key}>
      {label}
      <input
        name={prefix + key}
        type={type}
        required={required}
        min={type === 'number' ? '0' : undefined}
        step={type === 'number' ? '0.0001' : undefined}
      />
    </label>
  ));
}

function DrawingFields({ prefix }) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-2">
      <legend>Drawing revision</legend>
      <Fields fields={drawings} prefix={prefix} />
      <Fields fields={specs} prefix={prefix} required={false} />
      <label>Drawing approval status <select name={prefix + 'approval_status'}>
        {['Unrecorded','Pending','Approved','Rejected'].map((status) => <option key={status}>{status}</option>)}
      </select></label>
      <label>Final inspection method <select name={prefix+'final_inspection_method'}>
        <option value="">Select at inspection</option>
        <option value="full">100% inspection</option><option value="sampling">Sampling</option>
        <option value="visual">Visual</option><option value="dimensional">Dimensional</option><option value="customer">Customer-specific</option>
      </select></label>
      <label>Characteristics requiring 100% inspection, one per line <textarea name={prefix+'full_inspection_characteristics'} maxLength={4000}/></label>
    </fieldset>
  );
}

function RateFields({ prefix }) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-2">
      <legend>Rate revision</legend>
      <Fields fields={rates} prefix={prefix} />
      <label>
        Rate method
        <select name={prefix + 'method'}>
          {Object.entries(methods).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </fieldset>
  );
}

function ComponentFields() {
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2">
        <Fields
          fields={[
            ['customer_part_number', 'Customer part number'],
            ['internal_part_number', 'Internal part number'],
            ['name', 'Component name']
          ]}
        />
        <label>
          Description
          <textarea name="description" />
        </label>
      </div>
      <DrawingFields prefix="drawing." />
      <RateFields prefix="rate." />
    </>
  );
}

function readComponentForm(form) {
  const body = {};
  for (const [key, value] of new FormData(form)) {
    const [group, field] = key.split('.');
    if (field) {
      body[group] ??= {};
      body[group][field] = value;
    } else body[key] = value;
  }
  return body;
}

function OrderComponentForm({ customer, onSaved, onCancel }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const component = await request('erp/components', 'POST', {
        ...readComponentForm(event.currentTarget),
        customer_id: customer
      });
      onSaved(component);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} aria-label="Add work order component">
      <fieldset className="space-y-3" disabled={saving}>
        <legend>Add a component for this customer</legend>
        <p>
          Enter the component, drawing revision and agreed rate. The component
          will then be available on this work order.
        </p>
        {error && <p role="alert">{error}</p>}
        <ComponentFields />
        <button type="submit">{saving ? 'Saving…' : 'Save component'}</button>
        {onCancel && <button type="button" onClick={onCancel}>Cancel component</button>}
      </fieldset>
    </form>
  );
}

function DrawingAttachments({ drawing, files, onAdd }) {
  const [links, setLinks] = useState({});
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);

  async function upload(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setUploading(true);
    setError('');
    try {
      onAdd(
        await request(
          'erp/drawing-files/' + drawing.id,
          'POST',
          new FormData(form)
        )
      );
      form.reset();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function prepare(file) {
    setError('');
    try {
      const { url } = await request(
        'erp/drawing-files/' + file.id + '/download'
      );
      setLinks((current) => ({ ...current, [file.id]: url }));
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-2">
      {error && <p role="alert">{error}</p>}
      <ul>
        {files.map((file) => (
          <li key={file.id} className="flex flex-wrap items-center gap-2">
            <span>{file.filename}</span>
            {links[file.id] && (
              <a href={links[file.id]} target="_blank" rel="noreferrer">
                Download
              </a>
            )}
            <button type="button" onClick={() => prepare(file)}>
              {links[file.id] ? 'Refresh link' : 'Prepare download'}
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={upload}>
        <fieldset className="flex flex-wrap gap-2" disabled={uploading}>
          <legend>Private attachments</legend>
          <label>
            Attachment type
            <select name="kind">
              <option value="drawing">Drawing</option>
              <option value="specification">Technical specification</option>
              <option value="inspection_standard">Inspection standard</option>
              <option value="photograph">Component photograph</option>
            </select>
          </label>
          <label>
            File
            <input
              name="file"
              type="file"
              accept=".pdf,.step,.stp,.dwg,.dxf,.png,.jpg,.jpeg,.gif,.webp"
              required
            />
          </label>
          <button type="submit">{uploading ? 'Uploading…' : 'Upload'}</button>
        </fieldset>
      </form>
    </div>
  );
}

export function ComponentMaster() {
  const [parts, setParts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [detail, setDetail] = useState(null);
  const [mode, setMode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const path = 'erp/components';

  useEffect(() => {
    Promise.all([request(path), request('billing/customers')])
      .then(([records, clients]) => {
        setParts(records);
        setCustomers(clients.data.filter((customer) => customer.active));
      })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, []);

  async function open(id) {
    setError('');
    setBusy(true);
    try {
      setDetail(await request(`${path}/${id}`));
      setMode('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const body = readComponentForm(event.currentTarget);
    try {
      if (mode === 'new') {
        const part = await request(path, 'POST', body);
        setParts(await request(path));
        await open(part.id);
      } else {
        await request(
          `${path}/${detail.component.id}/revisions/${mode}`,
          'POST',
          body
        );
        await open(detail.component.id);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="platform-panel space-y-3">
      <h2>Components and drawings</h2>
      {error && <p role="alert">{error}</p>}
      <button
        type="button"
        disabled={busy || !customers.length}
        onClick={() => {
          setDetail(null);
          setMode('new');
        }}
      >
        Add component
      </button>
      {!busy && !customers.length && (
        <p>Add an active customer in Customer Master to create a component.</p>
      )}
      <ul>
        {parts.map((part) => (
          <li key={part.id}>
            <button type="button" disabled={busy} onClick={() => open(part.id)}>
              {part.internal_part_number} · {part.name} · {part.customer_name}
            </button>
          </li>
        ))}
      </ul>
      {detail && (
        <article className="space-y-2">
          <h3>
            {detail.component.internal_part_number} · {detail.component.name}
          </h3>
          <p>Customer part number {detail.component.customer_part_number}</p>
          {detail.component.description && (
            <p>{detail.component.description}</p>
          )}
          <h4>Drawing history</h4>
          <ul>
            {detail.drawings.map((drawing) => (
              <li key={drawing.id}>
                <details>
                  <summary>
                    {drawing.drawing_number} · Rev {drawing.revision} ·{' '}
                    {displayDate(drawing.effective_on_iso || drawing.effective_on)}
                  </summary>
                  <dl>
                    {[['unit', 'Unit of measure'], ['approval_status','Approval status'], ...specs]
                      .filter(([key]) => drawing.specifications[key])
                      .map(([key, label]) => (
                        <div key={key}>
                          <dt>{label}</dt>
                          <dd>{drawing.specifications[key]}</dd>
                        </div>
                      ))}
                  </dl>
                  <DrawingAttachments
                    drawing={drawing}
                    files={detail.attachments.filter(
                      (file) => file.drawing_id === drawing.id
                    )}
                    onAdd={(file) =>
                      setDetail((current) =>
                        current?.component.id === drawing.component_id
                          ? {
                              ...current,
                              attachments: [...current.attachments, file]
                            }
                          : current
                      )
                    }
                  />
                </details>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={busy}
            onClick={() => setMode('drawing')}
          >
            Add drawing revision
          </button>
          <h4>Rate history</h4>
          <ul>
            {detail.rates.map((rate) => (
              <li key={rate.id}>
                {currency.format(rate.rate)} · {methods[rate.method]} ·{' '}
                {displayDate(rate.effective_on_iso || rate.effective_on)} · HSN/SAC {rate.hsn_sac} · GST{' '}
                {rate.gst_rate}%
              </li>
            ))}
          </ul>
          <button type="button" disabled={busy} onClick={() => setMode('rate')}>
            Add rate revision
          </button>
        </article>
      )}
      {mode && (
        <form onSubmit={save} key={mode}>
          <fieldset className="space-y-3" disabled={busy}>
            {mode === 'new' && (
              <>
                <label>
                  Customer
                  <select required name="customer_id" defaultValue="">
                    <option value="">Choose a customer</option>
                    {customers.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.company_name || customer.customer_name}
                      </option>
                    ))}
                  </select>
                </label>
                <ComponentFields />
              </>
            )}
            {mode === 'drawing' && <DrawingFields prefix="" />}
            {mode === 'rate' && <RateFields prefix="" />}
            <button type="submit">
              {mode === 'new' ? 'Save component' : 'Save revision'}
            </button>
            <button type="button" onClick={() => setMode('')}>
              Cancel
            </button>
          </fieldset>
        </form>
      )}
    </section>
  );
}

function OrderLine({ parts, lineId, remove, quotation = false, initialPart, initialDrawing }) {
  const [part, setPart] = useState(
    initialPart ? String(initialPart) : parts.length === 1 ? String(parts[0].id) : ''
  );
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [operationCosts, setOperationCosts] = useState([]);
  const prefix = `line.${lineId}.`;
  useEffect(() => {
    let active = true;
    setDetail(null);
    setError('');
    if (part)
      request('erp/components/' + part)
        .then((data) => {
          if (active) setDetail(data);
        })
        .catch((err) => {
          if (active) setError(err.message);
        });
    return () => {
      active = false;
    };
  }, [part]);
  const revisionData = detail?.component.id === Number(part) ? detail : null;

  return (
    <fieldset className="office-form-line grid gap-3 sm:grid-cols-2">
      <legend>Order line</legend>
      <label>
        Component
        <select
          required
          name={prefix + 'component_id'}
          value={part}
          onChange={(event) => setPart(event.target.value)}
        >
          <option value="">Choose a component</option>
          {parts.map((row) => (
            <option key={row.id} value={row.id}>
              {row.customer_part_number} · {row.name}
            </option>
          ))}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      <label>
        Drawing revision
        <select
          required
          key={'drawing-' + revisionData?.component.id}
          name={prefix + 'drawing_id'}
          defaultValue={
            initialDrawing && revisionData?.drawings.some((row) => row.id===initialDrawing)
              ? String(initialDrawing)
              : revisionData?.drawings.length === 1
              ? String(revisionData.drawings[0].id)
              : ''
          }
        >
          <option value="">Choose a revision</option>
          {revisionData?.drawings.map((row) => (
            <option key={row.id} value={row.id}>
              {row.drawing_number} · Rev {row.revision}
            </option>
          ))}
        </select>
      </label>
      <label>
        Rate revision
        <select
          required
          key={'rate-' + revisionData?.component.id}
          name={prefix + 'rate_id'}
          defaultValue={
            revisionData?.rates.length === 1
              ? String(revisionData.rates[0].id)
              : ''
          }
        >
          <option value="">Choose a rate</option>
          {revisionData?.rates.map((row) => (
            <option key={row.id} value={row.id}>
              {currency.format(row.rate)} · {methods[row.method]} ·{' '}
              {displayDate(row.effective_on_iso || row.effective_on)}
            </option>
          ))}
        </select>
      </label>
      {!quotation && (
        <>
          <label>
            Customer PO line number (optional)
            <input name={prefix + 'line_number'} type="number" min="1" max="2147483647" step="1" />
          </label>
          <label>
            Agreed PO rate in INR (optional)
            <input name={prefix + 'agreed_rate'} type="number" min="0" step="0.0001" aria-describedby={prefix + 'rate-help'} />
            <span id={prefix + 'rate-help'} className="text-sm">Leave blank to use the selected rate revision. The rate basis, classification and GST come from that revision.</span>
          </label>
          <label>
            Manufacturing operations (optional)
            <textarea name={prefix + 'manufacturing_operations'} maxLength={4000} />
          </label>
          <label>
            Inspection requirements (optional)
            <textarea name={prefix + 'inspection_requirements'} maxLength={4000} />
          </label>
        </>
      )}
      <label>
        {quotation ? 'Estimated quantity' : 'Ordered quantity'}
        <input
          name={
            prefix + (quotation ? 'estimated_quantity' : 'ordered_quantity')
          }
          type="number"
          required
          min="0.0001"
          step="0.0001"
        />
      </label>
      {quotation && (
        <>
          <label>Machining operations <textarea name={prefix + 'machining_operations'} /></label>
          <label>Quotation unit rate (optional) <input name={prefix + 'agreed_unit_rate'} type="number" min="0" step="0.0001" /></label>
          <details className="sm:col-span-2">
            <summary>Private cost breakdown (INR per rate unit)</summary>
            <div className="grid gap-2 sm:grid-cols-2">
              {Object.entries(quoteCosts).map(([key,label]) => <label key={key}>{label} cost <input name={prefix+key} type="number" min="0" step="0.01" /></label>)}
              <label>Profit margin (%) <input name={prefix+'profit_margin'} type="number" min="0" max="100" step="0.01" /></label>
              {operationCosts.map((key) => <fieldset key={key} className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
                <legend>Costed operation</legend>
                <label>Operation <input name={prefix+`operation_${key}`} maxLength={150} required /></label>
                <label>Operation cost <input name={prefix+`operation_amount_${key}`} type="number" min="0" step="0.01" required /></label>
                <button type="button" onClick={() => setOperationCosts(operationCosts.filter((current) => current!==key))}>Remove operation cost</button>
              </fieldset>)}
              <button type="button" disabled={operationCosts.length>=30} onClick={() => setOperationCosts([...operationCosts,Math.max(0,...operationCosts)+1])}>Add operation cost</button>
            </div>
          </details>
        </>
      )}
      <Fields
        fields={[['delivery_on', 'Delivery date', 'date']]}
        prefix={prefix}
      />
      <label>
        Material requirements
        <textarea name={prefix + 'material_requirements'} />
      </label>
      <button type="button" onClick={remove}>
        Remove line
      </button>
    </fieldset>
  );
}

function OrderPriority({ value = 'Normal' }) {
  return (
    <label>
      Production priority
      <select name="priority" defaultValue={value}>
        {['Low', 'Normal', 'High', 'Urgent'].map((priority) => <option key={priority}>{priority}</option>)}
      </select>
    </label>
  );
}

export function WorkOrders({ createRequested, onCreateHandled }) {
  const [data, setData] = useState({ branches: [], customers: [], parts: [] });
  const [branch, setBranch] = useState('');
  const [customer, setCustomer] = useState('');
  const [orders, setOrders] = useState([]);
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatus, setOrderStatus] = useState('');
  const [detail, setDetail] = useState(null);
  const [lineIds, setLineIds] = useState([]);
  const [creating, setCreating] = useState(false);
  const [addingComponent, setAddingComponent] = useState(false);
  const [busy, setBusy] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [amending,setAmending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const path = 'erp/work-orders';
  const listPath = path + '?branchId=' + branch;

  useEffect(() => {
    Promise.all([
      request('documents/branches'),
      request('billing/customers'),
      request('erp/components')
    ])
      .then(([branches, customers, parts]) => {
        setData({
          branches,
          customers: customers.data.filter((row) => row.active),
          parts
        });
        if (branches.length === 1) setBranch(String(branches[0].id));
      })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    let active = true;
    setOrders([]);
    if (branch)
      request(listPath)
        .then((rows) => {
          if (active) setOrders(rows);
        })
        .catch((err) => {
          if (active) setError(err.message);
        });
    return () => {
      active = false;
    };
  }, [branch, listPath]);

  useEffect(() => {
    if (!createRequested || busy || !branch || !data.customers.length) return;
    setCreating(true);
    setAddingComponent(false);
    setDetail(null);
    setCustomer('');
    setLineIds([1]);
    setNotice('');
    onCreateHandled(null);
  }, [branch, busy, createRequested, data.customers.length, onCreateHandled]);

  async function open(id) {
    setError('');
    setCreating(false);
    setConfirming(false);
    setAmending(false);
    setBusy(true);
    try {
      setDetail(await request(`${path}/${id}`));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const lines = lineIds.map((id) =>
      Object.fromEntries(
        Object.entries(values)
          .filter(([key]) => key.startsWith(`line.${id}.`))
          .map(([key, value]) => [key.split('.')[2], value])
      )
    );
    try {
      const order = await request(path, 'POST', {
        branch_id: branch,
        customer_id: customer,
        customer_reference: values.customer_reference,
        reference_date: values.reference_date,
        instructions: values.instructions,
        payment_terms: values.payment_terms,
        delivery_terms: values.delivery_terms,
        priority: values.priority,
        agreement_id: values.agreement_id,
        tax_treatment: values.tax_treatment,
        lines
      });
      const selected = data.customers.find((row) => String(row.id) === customer);
      setOrders((current) => [{ ...order, customer_name: selected?.company_name || selected?.customer_name }, ...current]);
      setNotice(`Saved draft ${order.order_number}.`);
      setAddingComponent(false);
      await open(order.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      const order = await request(`${path}/${detail.order.id}/confirm`, 'POST');
      setDetail((current) => ({ ...current, order: { ...current.order, ...order } }));
      setConfirming(false);
      setOrders((current) =>
        current.map((row) => (row.id === order.id ? { ...row, ...order } : row))
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function amend(event) {
    event.preventDefault();
    setBusy(true);setError('');setNotice('');
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const orderId = detail.order.id;
    try {
      const order = await request(`${path}/${orderId}/amendments`,'POST',{
        version:detail.order.amendment_version,reason:values.reason,payment_terms:values.payment_terms,
        delivery_terms:values.delivery_terms,instructions:values.instructions,priority:values.priority,
        due_dates:detail.lines.map((line) => ({id:line.id,delivery_on:values[`due.${line.id}`]}))
      });
      setOrders((current) => current.map((row) => row.id === order.id ? { ...row, ...order } : row));
      setNotice('PO amendment recorded.');
      await open(orderId);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  const customerParts = data.parts.filter(
    (part) => String(part.customer_id) === customer
  );
  const statuses = [...new Set(orders.map((order) => order.status))].sort();
  const searchTerm = orderSearch.trim().toLowerCase();
  const matchingOrders = orders.filter((order) => (
    (!orderStatus || order.status === orderStatus) &&
    [order.order_number, order.customer_name, order.customer_reference, order.priority].some(
      (value) => String(value ?? '').toLowerCase().includes(searchTerm)
    )
  ));
  return (
    <section className="platform-panel">
      <div className="office-section-heading">
        <h2>{creating ? 'New work order' : detail ? detail.order.order_number : 'Customer work orders'}</h2>
        {creating || detail ? (
          <button type="button" disabled={busy} onClick={() => {
            setCreating(false);
            setDetail(null);
            setError('');
          }}>Back to work orders</button>
        ) : (
          <button type="button" className="office-primary" disabled={busy || !branch || !data.customers.length}
            onClick={() => {
              setCreating(true);
              setAddingComponent(false);
              setCustomer('');
              setLineIds([1]);
              setNotice('');
            }}>New work order</button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!busy && !data.branches.length && (
        <p>Add an issuing branch in Company documents.</p>
      )}
      {!busy && data.branches.length > 0 && !data.customers.length && (
        <p>
          Add or activate a customer in Customer Master before starting a work
          order.
        </p>
      )}
      {!creating && !detail && <div className="office-filter-bar">
      <label>
        Branch
        <select
          value={branch}
          disabled={busy}
          onChange={(event) => {
            setBranch(event.target.value);
            setDetail(null);
            setCreating(false);
            setAddingComponent(false);
            setOrderStatus('');
            setNotice('');
            setError('');
          }}
        >
          <option value="">Choose a branch</option>
          {data.branches.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </label>
      <label>Search work orders
        <input type="search" value={orderSearch} onChange={(event) => setOrderSearch(event.target.value)}
          placeholder="Order, customer or PO" />
      </label>
      <label>Status
        <select value={orderStatus} onChange={(event) => setOrderStatus(event.target.value)}>
          <option value="">All statuses</option>
          {statuses.map((status) => <option key={status}>{status}</option>)}
        </select>
      </label>
      </div>}
      {!creating && !detail && branch && (
        matchingOrders.length > 0 ? <div className="office-table-scroll" tabIndex={0} role="region" aria-label="Work order records">
          <table className="office-record-table">
            <thead><tr>{['Work order', 'Customer', 'PO reference', 'Status', 'Priority'].map((label) => (
              <th key={label} scope="col">{label}</th>
            ))}</tr></thead>
            <tbody>{matchingOrders.map((order) => (
              <tr key={order.id}>
                <td><button type="button" className="office-record-link" onClick={() => open(order.id)} disabled={busy}>{order.order_number}</button></td>
                <td>{order.customer_name}</td><td>{order.customer_reference}</td>
                <td><span className="office-record-status" data-state={order.status}>{order.status}</span></td>
                <td>{order.priority || 'Normal'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div> : <p className="office-empty">{orders.length ? 'No work orders match your filters.' : 'No work orders for this branch.'}</p>
      )}
      {creating && (
        <form className="office-record-form" onSubmit={save}>
          <fieldset className="office-form-section" disabled={busy}>
            <legend>Order details</legend>
            <label>
              Customer
              <select
                required
                value={customer}
                onChange={(event) => {
                  setCustomer(event.target.value);
                  setLineIds([1]);
                  setAddingComponent(false);
                }}
              >
                <option value="">Choose a customer</option>
                {data.customers.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.company_name || row.customer_name}
                  </option>
                ))}
              </select>
            </label>
            <Fields
              fields={[
                ['customer_reference', 'Customer PO or work order reference'],
                ['reference_date', 'Customer PO or work order date', 'date']
              ]}
            />
            <OrderPriority />
            <label>
              Special instructions
              <textarea name="instructions" />
            </label>
            <label>Payment terms <textarea name="payment_terms" maxLength={4000} /></label>
            <label>Delivery terms <textarea name="delivery_terms" maxLength={4000} /></label>
            {customer && <AgreementSelect key={customer} customer={customer} />}
            <DraftGstField key={'gst-' + customer} customer={data.customers.find((row) => String(row.id) === customer)} />
            {customer && !customerParts.length && (
              <p>
                Save the first component below before saving the work order.
              </p>
            )}
          </fieldset>
          <fieldset className="office-form-section office-form-section-full" disabled={busy}>
            <legend>Order lines</legend>
            {customerParts.length > 0 &&
              lineIds.map((id) => (
                <OrderLine
                  key={`${customer}-${id}`}
                  lineId={id}
                  parts={customerParts}
                  remove={() =>
                    setLineIds(lineIds.filter((line) => line !== id))
                  }
                />
              ))}
            {customerParts.length > 0 && !addingComponent && (
              <button type="button" onClick={() => setAddingComponent(true)}>Add customer component</button>
            )}
            <button
              type="button"
              disabled={!customerParts.length || lineIds.length >= 100}
              onClick={() =>
                setLineIds([...lineIds, Math.max(0, ...lineIds) + 1])
              }
            >
              Add line
            </button>
          </fieldset>
          <div className="office-form-actions">
            <button
              type="submit"
              disabled={busy || !lineIds.length || !customerParts.length}
            >
              Save draft
            </button>
            <button type="button" disabled={busy} onClick={() => setCreating(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {creating && customer && (!customerParts.length || addingComponent) && (
        <OrderComponentForm
          key={customer}
          customer={customer}
          onCancel={customerParts.length ? () => setAddingComponent(false) : undefined}
          onSaved={(component) => {
            setData((current) => ({
              ...current,
              parts: [...current.parts, component]
            }));
            setAddingComponent(false);
            setNotice('Component saved. Select it on a work order line.');
          }}
        />
      )}
      {detail && (
        <article className="space-y-2">
          <h3>
            <span className="office-record-status" data-state={detail.order.status}>{detail.order.status}</span>
          </h3>
          <p>
            {detail.order.customer_reference} ·{' '}
            {displayDate(detail.order.reference_date_iso || detail.order.reference_date)}
          </p>
          <p>Production priority: {detail.order.priority}</p>
          {detail.order.payment_terms && <p>Payment terms: {detail.order.payment_terms}</p>}
          {detail.order.delivery_terms && <p>Delivery terms: {detail.order.delivery_terms}</p>}
          {detail.order.agreement_number && <p>Customer agreement: {detail.order.agreement_number}</p>}
          <ul>
            {detail.lines.map((line) => (
              <li key={line.id}>
                Line {line.display_line_number} · {line.customer_part_number} · {line.drawing_number} rev{' '}
                {line.revision} · {line.ordered_quantity} ordered ·{' '}
                {currency.format(line.agreed_rate)}{' '}
                {methods[line.rate_method]?.toLowerCase()} · Due{' '}
                {displayDate(line.delivery_on_iso || line.delivery_on)}
                {line.manufacturing_operations && <p>Operations: {line.manufacturing_operations}</p>}
                {line.inspection_requirements && <p>Inspection: {line.inspection_requirements}</p>}
              </li>
            ))}
          </ul>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  {[
                    'Part',
                    'Produced',
                    'Accepted',
                    'Rejected',
                    'Delivered',
                    'Billed',
                    'Pending delivery'
                  ].map((label) => (
                    <th scope="col" key={label}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {detail.lines.map((line) => (
                  <tr key={line.id}>
                    <td>{line.customer_part_number}</td>
                    <td>{line.completed_quantity}</td>
                    <td>{line.accepted_quantity}</td>
                    <td>{line.rejected_quantity}</td>
                    <td>{line.delivered_quantity}</td>
                    <td>{line.billed_quantity}</td>
                    <td>{line.pending_quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ErpCommercialFiles key={detail.order.id} kind="orders" recordId={detail.order.id} />
          {amending ? <form onSubmit={amend}>
            <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
              <legend>Amend work order</legend>
              <OrderPriority value={detail.order.priority} />
              <label>Payment terms <textarea name="payment_terms" defaultValue={detail.order.payment_terms} maxLength={4000} /></label>
              <label>Delivery terms <textarea name="delivery_terms" defaultValue={detail.order.delivery_terms} maxLength={4000} /></label>
              <label>Special instructions <textarea name="instructions" defaultValue={detail.order.instructions} maxLength={4000} /></label>
              <label>Amendment reason <textarea name="reason" required maxLength={4000} /></label>
              {detail.lines.map((line) => <label key={line.id}>Line {line.display_line_number} due date
                <input type="date" name={`due.${line.id}`} required defaultValue={line.delivery_on_iso} />
              </label>)}
              <div className="flex gap-2"><button type="submit">Save amendment</button><button type="button" onClick={() => setAmending(false)}>Cancel</button></div>
            </fieldset>
          </form> : !['Closed','Cancelled','Delivered'].includes(detail.order.status) && (
            <button type="button" disabled={busy} onClick={() => setAmending(true)}>Record PO amendment</button>
          )}
          {!!detail.amendments?.length && <details>
            <summary>PO amendment history</summary>
            <ul>{detail.amendments.map((entry) => <li key={entry.id} className="border-t py-2">
              <strong>Revision {entry.updated_values.revision} · {displayDate(entry.created_at)}</strong><p>{entry.reason}</p>
              {['priority','payment_terms','delivery_terms','instructions'].filter((field) => entry.previous_values[field]!==entry.updated_values[field]).map((field) => <p key={field}>{field.replaceAll('_',' ')}: {entry.previous_values[field] || 'Blank'} → {entry.updated_values[field] || 'Blank'}</p>)}
              {entry.updated_values.due_dates.map((line) => <p key={line.id}>Line {detail.lines.find((active) => active.id===line.id)?.display_line_number} due date: {displayDate(entry.previous_values.due_dates.find((before) => before.id===line.id).delivery_on)} → {displayDate(line.delivery_on)}</p>)}
            </li>)}</ul>
          </details>}
          {detail.order.status === 'Draft' &&
            (confirming ? (
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={confirm}>
                  Confirm work order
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
    </section>
  );
}

export function RfqQuotations({ inquiry, sample = null }) {
  const [data, setData] = useState(null),
    [quotes, setQuotes] = useState([]),
    [customer, setCustomer] = useState(String(sample?.customer_id || inquiry.customer_id || ''));
  const [lines, setLines] = useState([1]),
    [converting, setConverting] = useState(null);
  const [busy, setBusy] = useState(true),
    [addingCustomer, setAddingCustomer] = useState(false),
    [error, setError] = useState('');
  const [costing,setCosting] = useState(null);
  const [linking,setLinking] = useState(null);
  const path = `erp/rfqs/${inquiry.id}/quotations`;

  async function prepareProforma(quote) {
    setBusy(true);
    setError('');
    try {
      const result = await request(`${path}/${quote.id}/proforma`, 'POST', {});
      setQuotes((history) => history.map((row) => row.id === quote.id ? { ...row, proforma_document_id: result.id } : row));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    Promise.all([
      request('documents/branches'),
      request('billing/customers'),
      request('erp/components'),
      request(path)
    ])
      .then(([branches, customers, parts, history]) => {
        setData({
          branches,
          customers: customers.data.filter((row) => row.active),
          parts
        });
        setQuotes(history);
      })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, [path]);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = event.currentTarget,
      fields = Object.fromEntries(new FormData(form));
    const requirements = lines.map((id) => {
      const line = Object.fromEntries(
        Object.entries(fields)
          .filter(([key]) => key.startsWith(`line.${id}.`))
          .map(([key, value]) => [key.split('.')[2], value])
      );
      line.operation_costs = Object.entries(line).filter(([key]) => /^operation_\d+$/.test(key))
        .map(([key,operation]) => ({ operation,amount:line[key.replace('operation_','operation_amount_')] }));
      return line;
    });
    try {
      const quote = await request(path, 'POST', {
        branch_id: fields.branch_id,
        customer_id: customer,
        valid_until: fields.valid_until,
        customer_supplies_material: fields.customer_supplies_material === 'on',
        commercial_terms: fields.commercial_terms,
        payment_terms: fields.payment_terms,
        delivery_terms: fields.delivery_terms,
        tax_treatment: fields.tax_treatment,
        quote_status: 'Draft',
        sample_id: sample?.id,
        lines: requirements
      });
      setQuotes((history) => [quote, ...history]);
      setLines([Math.max(...lines, 0) + 1]);
      form.reset();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(quote,status) {
    setBusy(true);setError('');
    try {
      await request(`${path}/${quote.id}/status`,'PATCH',{ status });
      setQuotes(await request(path));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function quoteCostDetails(quote) {
    setError('');
    try { setCosting(costing?.quote.id===quote.id ? null : await request(`${path}/${quote.id}`)); }
    catch (err) { setError(err.message); }
  }

  async function listForLink(quote) {
    setBusy(true);setError('');
    try {
      const orders = await request(`erp/work-orders?branchId=${quote.branch_id}`);
      setLinking({ quote,orders:orders.filter((row) => row.customer_id===quote.customer_id && !row.quotation_id && row.status!=='Cancelled') });
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function linkOrder(event) {
    event.preventDefault();
    const workOrderId = new FormData(event.currentTarget).get('work_order_id');
    setBusy(true);setError('');
    try {
      await request(`${path}/${linking.quote.id}/link`,'POST',{work_order_id:workOrderId});
      setLinking(null);
      setQuotes(await request(path));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function convert(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const values = Object.fromEntries(new FormData(event.currentTarget));
      const order = await request(
        `${path}/${converting.id}/convert`,
        'POST',
        values
      );
      setQuotes((history) =>
        history.map((quote) =>
          quote.id === converting.id
            ? { ...quote, order_number: order.order_number }
            : quote
        )
      );
      setConverting(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function createCustomer(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await request('billing/customers', 'POST', values);
      setData((current) => ({
        ...current,
        customers: [...current.customers, result.data]
      }));
      setCustomer(String(result.data.id));
      setAddingCustomer(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const parts =
    data?.parts.filter((part) => String(part.customer_id) === customer) || [];
  return (
    <div className="platform-panel space-y-3">
      <h3>{inquiry.rfq_number} quotation history</h3>
      {error && <p role="alert">{error}</p>}
      {busy && !data && <p role="status">Loading quotations…</p>}
      <ul>
        {quotes.map((quote) => (
          <li key={quote.id}>
            Revision {quote.revision} · Valid until{' '}
            {displayDate(quote.valid_until_iso || quote.valid_until)}
            <span> · {quote.display_status || quote.quote_status || 'Legacy'}</span>
            {quote.sample_id && <span> · Sample SR-{quote.sample_id}</span>}
            {quote.order_number && (
              <span> · Work order {quote.order_number}</span>
            )}
            <ErpDocument
              id={quote.business_document_id}
              label="Preview branded quotation"
            />
            {quote.proforma_document_id
              ? <ErpDocument id={quote.proforma_document_id} label="Preview proforma invoice" />
              : inquiry.status !== 'Archived' && <button type="button" disabled={busy} onClick={() => prepareProforma(quote)}>Prepare proforma invoice</button>}
            <button type="button" onClick={() => quoteCostDetails(quote)}>{costing?.quote.id===quote.id?'Hide private costs':'View private costs'}</button>
            {costing?.quote.id===quote.id && <ul>
              {costing.lines.map((line) => <li key={line.id}>
                <strong>{line.customer_part_number} · Quoted unit rate {currency.format(line.quoted_rate)}</strong>
                <ul>
                  {Object.entries(quoteCosts).filter(([key]) => line.costing[key]!=null).map(([key,label]) => <li key={key}>{label}: {currency.format(line.costing[key])}</li>)}
                  {line.costing.operations?.map((row,index) => <li key={index}>{row.operation}: {currency.format(row.amount)}</li>)}
                  {line.costing.profit_margin!=null && <li>Profit margin {line.costing.profit_margin}%</li>}
                </ul>
              </li>)}
            </ul>}
            {inquiry.status!=='Archived' && (quoteTransitions[quote.display_status || quote.quote_status || 'Legacy'] || []).map((status) => (
              <button type="button" key={status} disabled={busy} onClick={() => changeStatus(quote,status)}>Mark {status.toLowerCase()}</button>
            ))}
            {!quotes.some((record) => record.order_number) && inquiry.status!=='Archived' &&
              (quote.quote_status==='Accepted' || (!quote.quote_status && inquiry.status==='Approved')) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConverting(quote)}
                >
                  Convert revision {quote.revision} to work order
                </button>
              )}
            {!quotes.some((record) => record.order_number) && inquiry.status!=='Archived' && quote.quote_status==='Accepted' && (
              <button type="button" disabled={busy} onClick={() => listForLink(quote)}>Link to existing work order</button>
            )}
          </li>
        ))}
      </ul>
      {linking && <form onSubmit={linkOrder} key={linking.quote.id}>
        <fieldset disabled={busy}>
          <legend>Link quotation revision {linking.quote.revision}</legend>
          <label>Matching work order <select name="work_order_id" required defaultValue="">
            <option value="">Choose a work order</option>
            {linking.orders.map((row) => <option key={row.id} value={row.id}>{row.order_number} · {row.customer_reference}</option>)}
          </select></label>
          <button type="submit">Link quotation</button><button type="button" onClick={() => setLinking(null)}>Cancel</button>
        </fieldset>
      </form>}
      {converting && (
        <form onSubmit={convert} key={converting.id}>
          <fieldset disabled={busy} className="space-y-2">
            <legend>Convert quotation revision {converting.revision}</legend>
            <Fields
              fields={[
                ['customer_reference', 'Customer PO or work order reference'],
                ['reference_date', 'Customer PO date', 'date']
              ]}
            />
            <label>
              Special instructions
              <textarea name="instructions" />
            </label>
            <AgreementSelect key={converting.id} customer={converting.customer_id} />
            <button type="submit">Create draft work order</button>
            <button type="button" onClick={() => setConverting(null)}>
              Cancel
            </button>
          </fieldset>
        </form>
      )}
      {data && inquiry.status !== 'Archived' && (
        <>
          {inquiry.status === 'Approved' && !addingCustomer && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setAddingCustomer(true)}
            >
              Add customer from this RFQ
            </button>
          )}
          {addingCustomer && (
            <form onSubmit={createCustomer}>
              <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
                <legend>New customer</legend>
                <label>
                  Customer name
                  <input
                    name="customer_name"
                    defaultValue={inquiry.customer_name}
                    required
                  />
                </label>
                <label>
                  Company name
                  <input
                    name="company_name"
                    defaultValue={inquiry.company_name || ''}
                  />
                </label>
                <label>
                  Email
                  <input
                    type="email"
                    name="email"
                    defaultValue={inquiry.email}
                  />
                </label>
                <label>
                  Phone
                  <input type="tel" name="phone" defaultValue={inquiry.phone} />
                </label>
                <label>
                  GSTIN
                  <input name="gstin" />
                </label>
                <button type="submit">Save to Customer Master</button>
                <button type="button" onClick={() => setAddingCustomer(false)}>
                  Cancel
                </button>
              </fieldset>
            </form>
          )}
          <form onSubmit={save}>
            <fieldset disabled={busy} className="space-y-2">
              <legend>New quotation revision</legend>
              <label>
                Branch
                <select required name="branch_id">
                  <option value="">Choose a branch</option>
                  {data.branches.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Customer
                <select
                  required disabled={!!sample}
                  value={customer}
                  onChange={(event) => {
                    setCustomer(event.target.value);
                    setLines([1]);
                  }}
                >
                  <option value="">Choose an existing customer</option>
                  {data.customers.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.company_name || row.customer_name}
                    </option>
                  ))}
                </select>
              </label>
              <Fields fields={[['valid_until', 'Valid until', 'date']]} />
              <DraftGstField key={customer} customer={data.customers.find((row) => String(row.id) === customer)} />
              <label>
                <input
                  type="checkbox"
                  name="customer_supplies_material"
                  defaultChecked
                />{' '}
                Customer supplies material
              </label>
              <label>
                Commercial terms
                <textarea name="commercial_terms" />
              </label>
              <label>Payment terms <textarea name="payment_terms" maxLength={4000} /></label>
              <label>Delivery terms <textarea name="delivery_terms" maxLength={4000} /></label>
              {customer && !parts.length && (
                <p>
                  Add a component and its drawing and rate in Components &amp;
                  drawings.
                </p>
              )}
              {parts.length > 0 &&
                lines.map((line) => (
                  <OrderLine
                    key={`${customer}-${line}`}
                    lineId={line}
                    parts={parts}
                    quotation
                    initialPart={line === lines[0] ? sample?.component_id : undefined}
                    initialDrawing={line === lines[0] ? sample?.drawing_id : undefined}
                    remove={() => setLines(lines.filter((id) => id !== line))}
                  />
                ))}
              <button
                type="button"
                disabled={!parts.length || lines.length >= 100}
                onClick={() => setLines([...lines, Math.max(...lines, 0) + 1])}
              >
                Add requirement
              </button>
              <button type="submit" disabled={!lines.length || !parts.length}>
                Save quotation revision
              </button>
            </fieldset>
          </form>
        </>
      )}
    </div>
  );
}
