import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import ErpDocument from './ErpDocument';
import { MeasurementFields, readMeasurements } from './ErpQuality';
import ErpOperationQuality, { FinalInspectionFields, finalInspectionPayload } from './ErpOperationQuality';

const path = 'erp/production/jobs';
const forms = {
  issue: {
    label: 'Issue material',
    date: ['issued_on', 'Issue date'],
    decimals: [
      ['quantity', 'Quantity', true],
      ['weight', 'Weight (kg)']
    ]
  },
  entries: {
    label: 'Record production',
    date: ['production_on', 'Production date'],
    decimals: [
      ['input_quantity', 'Input quantity', true],
      ['produced_quantity', 'Produced quantity', true],
      ['accepted_quantity', 'Accepted output (optional)'],
      ['rejected_quantity', 'Rejected output'],
      ['rework_quantity', 'Output for rework'],
      ['scrap_quantity', 'Scrap quantity'],
      ['running_hours', 'Running hours'],
      ['setup_hours', 'Setup hours'],
      ['downtime_hours', 'Downtime hours']
    ],
    notes: [
      ['downtime_reason', 'Downtime reason'],
      ['remarks', 'Remarks']
    ]
  },
  'final-inspections': {
    label: 'Post final inspection',
    date: ['inspected_on', 'Inspection date'],
    decimals: [
      ['consumed_quantity', 'Consumed material quantity', true],
      ['accepted_quantity', 'Accepted quantity'],
      ['rejected_quantity', 'Rejected quantity'],
      ['rework_quantity', 'Rework quantity'],
      ['accepted_weight', 'Accepted weight (kg)'],
      ['rejected_weight', 'Rejected weight (kg)'],
      ['rework_weight', 'Rework weight (kg)'],
      ['scrap_weight', 'Scrap weight (kg)']
    ],
    notes: [['rejection_reason', 'Rejection or rework reason']]
  },
  costs: {
    label: 'Record processing cost',
    date: ['expense_on', 'Expense date'],
    decimals: [['amount', 'Cost (INR)', true]],
    notes: [['note', 'Cost note']]
  }
};

export default function ErpProduction() {
  const [access, setAccess] = useState(null);
  const [machines, setMachines] = useState([]);
  const [branch, setBranch] = useState('');
  const [jobs, setJobs] = useState([]);
  const [orders, setOrders] = useState([]);
  const [stock, setStock] = useState([]);
  const [selectedOrder, selectOrder] = useState(null);
  const [orderLines, setOrderLines] = useState([]);
  const [lineId,setLineId] = useState('');
  const [plans,setPlans] = useState([]);
  const [planId,setPlanId] = useState('');
  const [detail, setDetail] = useState(null);
  const [mode, setMode] = useState('');
  const [submission, setSubmission] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const query = '?branchId=' + branch;

  useEffect(() => {
    Promise.all([request('erp/access'), request('erp/production/fleet')])
      .then(([staff, fleet]) => {
        setAccess(staff);
        setMachines(
          fleet.filter(
            (machine) =>
              machine.production_available &&
              (!machine.status || machine.status === 'Available')
          )
        );
        if (staff.branches.length === 1)
          setBranch(String(staff.branches[0].id));
      })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    let active = true;
    setJobs([]);
    setOrders([]);
    setStock([]);
    if (branch)
      Promise.all([
        request(path + query),
        request('erp/work-orders' + query),
        request('erp/materials/stock' + query)
      ])
        .then(([cards, work, balances]) => {
          if (active) {
            setJobs(cards);
            setOrders(work);
            setStock(balances);
          }
        })
        .catch((err) => {
          if (active) setError(err.message);
        });
    return () => {
      active = false;
    };
  }, [branch, query]);

  async function open(jobId) {
    setError('');
    setMode('');
    setBusy(true);
    try {
      setDetail(await request(`${path}/${jobId}`));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function chooseOrder(event) {
    const id = event.target.value;
    selectOrder(null);
    setOrderLines([]);
    setLineId('');setPlanId('');setPlans([]);
    setError('');
    if (!id) return;
    setBusy(true);
    try {
      const { order, lines } = await request('erp/work-orders/' + id);
      selectOrder(order);
      setOrderLines(lines);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function chooseLine(event) {
    const value=event.target.value;
    const line=orderLines.find((row)=>row.id===Number(value));
    setLineId(value);setPlans([]);setPlanId('');setError('');
    if (!line) return;
    setBusy(true);
    try {
      setPlans(await request(`erp/process-plans?componentId=${line.component_id}&drawingId=${line.drawing_id}`));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function create(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const job = await request(path, 'POST', {
        ...values,
        branch_id: branch,
        operations: (values.operations || '')
          .split('\n')
          .map((op) => op.trim())
          .filter(Boolean)
      });
      setJobs(await request(path + query));
      await open(job.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function record(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form);
    try {
      await request(`${path}/${detail.job.id}/${mode}`, 'POST', {
        ...values,
        ...finalInspectionPayload(form),
        request_id: submission,
        measurements: readMeasurements(form)
      });
      const [cards, balances] = await Promise.all([
        request(path + query),
        request('erp/materials/stock' + query)
      ]);
      setJobs(cards);
      setStock(balances);
      await open(detail.job.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const action = forms[mode];
  const operators =
    access?.employees.filter((user) =>
      access.grants.some(
        (grant) =>
          grant.user_id === user.id &&
          String(grant.branch_id) === branch &&
          grant.role === 'machine_operator'
      )
    ) || [];
  return (
    <section className="platform-panel space-y-3">
      <h2>Production and final quality</h2>
      {error && <p role="alert">{error}</p>}
      <label>
        Branch
        <select
          value={branch}
          disabled={busy}
          onChange={(event) => {
            setBranch(event.target.value);
            setMode('');
            setDetail(null);
            setError('');
          }}
        >
          <option value="">Choose a branch</option>
          {access?.branches.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </label>
      {branch && (
        <>
          <button
            type="button"
            disabled={busy || !operators.length || !machines.length}
            onClick={() => {
              setDetail(null);
              selectOrder(null);
              setOrderLines([]);
              setLineId('');setPlanId('');setPlans([]);
              setMode('create');
            }}
          >
            New job card
          </button>
          {!operators.length && (
            <p>
              Assign a machine operator to this branch in ERP branch access.
            </p>
          )}
          {!machines.length && <p>Add a machine in Machine Shop Fleet.</p>}
          <ul>
            {jobs.map((job) => (
              <li key={job.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => open(job.id)}
                >
                  {job.number} · {job.order_number} · {job.component_name} ·{' '}
                  {job.produced_quantity} produced · {job.accepted_quantity}{' '}
                  accepted
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {mode === 'create' && (
        <form onSubmit={create}>
          <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
            <legend>Plan production</legend>
            <label>
              Work order
              <select required onChange={chooseOrder} defaultValue="">
                <option value="">Choose an open work order</option>
                {orders
                  .filter(
                    (order) =>
                      !['Draft', 'Closed', 'Cancelled', 'Delivered'].includes(
                        order.status
                      )
                  )
                  .map((order) => (
                    <option key={order.id} value={order.id}>
                      {order.order_number} · {order.customer_name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Order line
              <select
                required
                name="work_order_line_id"
                key={selectedOrder?.id}
                value={lineId}
                onChange={chooseLine}
              >
                <option value="">Choose a component</option>
                {orderLines.map((line) => (
                  <option key={line.id} value={line.id}>
                    {line.customer_part_number} · {line.ordered_quantity}{' '}
                    ordered
                  </option>
                ))}
              </select>
            </label>
            <label>
              Material batch
              <select
                required
                name="material_batch_id"
                key={selectedOrder?.id}
                defaultValue=""
              >
                <option value="">Choose raw material</option>
                {stock
                  .filter(
                    (row) =>
                      row.customer_id === selectedOrder?.customer_id &&
                      row.account === 'raw' && (!row.work_order_id || row.work_order_id===selectedOrder?.id)
                  )
                  .map((row) => (
                    <option key={row.batch_id} value={row.batch_id}>
                      {row.inward_number} · {row.description} · {row.ownership==='company'?'Company stock':'Customer stock'} · {row.quantity}{' '}
                      {row.unit}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Machine
              <select required name="machine_id" defaultValue="">
                <option value="">Choose a machine</option>
                {machines.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.machine_name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Operator
              <select required name="operator_id" defaultValue="">
                <option value="">Choose an operator</option>
                {operators.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.full_name || row.username}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Shift
              <input name="shift" required />
            </label>
            <label>
              Planned quantity
              <input
                type="number"
                name="planned_quantity"
                min="0.0001"
                step="0.0001"
                required
              />
            </label>
            <label>
              Planned start
              <input type="date" name="planned_start" required />
            </label>
            <label>
              Planned completion
              <input type="date" name="planned_end" required />
            </label>
            {!!plans.length && <label>Process plan revision
              <select name="process_plan_id" value={planId} onChange={(event)=>setPlanId(event.target.value)}>
                <option value="">Enter job operations manually</option>
                {plans.map((row)=><option key={row.id} value={row.id}>Plan {row.revision} · Effective {row.effective_date}</option>)}
              </select>
            </label>}
            {!planId && <label>Operations, one per line
              <textarea key={lineId} name="operations" required defaultValue={orderLines.find((row)=>row.id===Number(lineId))?.manufacturing_operations || ''} />
            </label>}
            <label>Production instructions <textarea name="production_instructions" maxLength={4000} /></label>
            <button type="submit">Create job card</button>
            <button type="button" onClick={() => setMode('')}>
              Cancel
            </button>
          </fieldset>
        </form>
      )}
      {detail && (
        <article className="space-y-2">
          <h3>
            {detail.job.number} · {detail.job.shift} shift
          </h3>
          {detail.process_plan && <p>Process plan revision {detail.process_plan.revision}</p>}
          {detail.job.production_instructions && <p className="whitespace-pre-wrap">{detail.job.production_instructions}</p>}
          <ol className="list-decimal pl-5">
            {detail.job.operations.map((op, index) => (
              <li key={index}>{detail.process_plan && `${detail.process_plan.operations[index].number} · `}{op}
                {detail.process_plan?.operations[index].work_instructions && <p>{detail.process_plan.operations[index].work_instructions}</p>}
              </li>
            ))}
          </ol>
          <p>
            {detail.issues.length} material issues · {detail.entries.length}{' '}
            production entries · {detail.inspections.length} final inspections
          </p>
          {detail.process_plan && <ErpOperationQuality key={detail.job.id} detail={detail} onChange={open} />}
          <ul>
            {detail.inspections.map((result) => (
              <li key={result.id}>
                {result.accepted_quantity} accepted · {result.rejected_quantity}{' '}
                rejected · {result.rework_quantity} rework
                <ErpDocument
                  id={result.report_id}
                  label="Preview final inspection report"
                />
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            {Object.entries(forms).map(([key, form]) => (
              <button
                type="button"
                key={key}
                disabled={busy}
                onClick={() => {
                  setSubmission(crypto.randomUUID());
                  setMode(key);
                  setError('');
                }}
              >
                {form.label}
              </button>
            ))}
          </div>
          {action && (
            <form key={submission} onSubmit={record}>
              <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy}>
                <legend>{action.label}</legend>
                {action.date && (
                  <label>
                    {action.date[1]}
                    <input type="date" name={action.date[0]} required />
                  </label>
                )}
                {mode === 'entries' && (
                  <label>
                    Operation
                    <select required name="operation_number" defaultValue="">
                      <option value="">Choose an operation</option>
                      {detail.job.operations.map((op, index) => (
                        <option key={index} value={index + 1}>
                          {op}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {mode === 'costs' && (
                  <label>
                    Cost type
                    <select name="category" required>
                      <option value="labour">Labour</option>
                      <option value="tooling">Tooling</option>
                      <option value="overheads">Overheads</option>
                      <option value="other_processing">
                        Other processing costs
                      </option>
                    </select>
                  </label>
                )}
                {mode === 'entries' && <>
                  <label>Started at (India time) <input name="started_at" type="datetime-local" /></label>
                  <label>Finished at (India time) <input name="finished_at" type="datetime-local" /></label>
                </>}
                {action.decimals.map(([key, label, required]) => (
                  <label key={key}>
                    {label}
                    <input
                      name={key}
                      type="number"
                      min="0"
                      step="0.0001"
                      required={required}
                    />
                  </label>
                ))}
                {action.notes?.map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <textarea name={key} />
                  </label>
                ))}
                {mode === 'final-inspections' && (
                  <div className="sm:col-span-2">
                    <FinalInspectionFields key={submission} specifications={detail.drawing_specifications} required={!!detail.process_plan} />
                    {!detail.process_plan && <MeasurementFields />}
                  </div>
                )}
                <button type="submit">{action.label}</button>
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
