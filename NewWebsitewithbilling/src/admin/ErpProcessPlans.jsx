import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';

const endpoint = 'erp/process-plans';
const textFields = {
  machine_type: 'Machine or machine type',
  work_instructions: 'Work instructions',
  required_tools: 'Required tools',
  inspection_parameters: 'Inspection parameters',
  operator_requirements: 'Operator requirements',
  special_instructions: 'Special instructions'
};
const numericFields = [
  ['setup_minutes', 'Setup minutes', 0, '0.01'],
  ['cycle_minutes', 'Cycle minutes', 0, '0.01'],
  [
    'inspection_interval_minutes',
    'In-process inspection interval (minutes)',
    0,
    '1'
  ],
  ['sampling_quantity', 'Sample quantity', 1, '1']
];

export default function ErpProcessPlans() {
  const [parts, setParts] = useState([]);
  const [plans, setPlans] = useState([]);
  const [component, setComponent] = useState('');
  const [drawings, setDrawings] = useState([]);
  const [operations, setOperations] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([request('erp/components'), request(endpoint)])
      .then(([components, revisions]) => {
        setParts(components);
        setPlans(revisions);
      })
      .catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    if (!component) return;
    let active = true;
    request(`erp/components/${component}`)
      .then((row) => {
        if (active) setDrawings(row.drawings);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [component]);

  async function save(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const rows = operations.map((id) =>
      Object.fromEntries(
        Object.entries(values)
          .filter(([key]) => key.startsWith(`op.${id}.`))
          .map(([key, value]) => [key.split('.')[2], value])
      )
    );
    setBusy(true);
    setError('');
    try {
      await request(endpoint, 'POST', {
        component_id: component,
        drawing_id: values.drawing_id,
        revision: values.revision,
        effective_on: values.effective_on,
        operations: rows
      });
      setOperations([]);
      setPlans(await request(endpoint));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="platform-panel space-y-4">
      <h2>Manufacturing process plans</h2>
      {error && <p role="alert">{error}</p>}
      <label>
        Component{' '}
        <select
          value={component}
          disabled={busy}
          onChange={(event) => {
            setDrawings([]);
            setOperations([]);
            setComponent(event.target.value);
          }}
        >
          <option value="">Choose a component</option>
          {parts.map((row) => (
            <option key={row.id} value={row.id}>
              {row.customer_part_number} · {row.name} · {row.customer_name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={!component || !drawings.length || !!operations.length || busy}
        onClick={() => setOperations([1])}
      >
        Add process plan revision
      </button>
      {!!operations.length && (
        <form key={component} onSubmit={save} className="space-y-3">
          <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
            <legend>New process plan</legend>
            <label>
              Drawing revision{' '}
              <select
                name="drawing_id"
                required
                defaultValue={drawings.length === 1 ? drawings[0].id : ''}
              >
                <option value="">Choose drawing revision</option>
                {drawings.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.drawing_number} Rev {row.revision}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Plan revision <input name="revision" required maxLength={100} />
            </label>
            <label>
              Effective date <input name="effective_on" type="date" required />
            </label>
            <p>
              Operations run in the order listed. Use an inspection interval of
              0 for an operation that needs no in-process inspection.
            </p>
            {operations.map((row, index) => (
              <fieldset
                className="grid gap-2 sm:col-span-2 sm:grid-cols-2"
                key={row}
              >
                <legend>Sequence {index + 1}</legend>
                <label>
                  Operation number{' '}
                  <input
                    name={`op.${row}.number`}
                    type="number"
                    required
                    min="1"
                    defaultValue={(index + 1) * 10}
                  />
                </label>
                <label>
                  Operation name{' '}
                  <input name={`op.${row}.name`} required maxLength={120} />
                </label>
                {numericFields.map(([key, label, min, step]) => (
                  <label key={key}>
                    {label}{' '}
                    <input
                      name={`op.${row}.${key}`}
                      type="number"
                      min={min}
                      step={step}
                      defaultValue={
                        key === 'inspection_interval_minutes'
                          ? 60
                          : key === 'sampling_quantity'
                            ? 1
                            : 0
                      }
                    />
                  </label>
                ))}
                {Object.entries(textFields).map(([key, label]) => (
                  <label key={key}>
                    {label}{' '}
                    <textarea name={`op.${row}.${key}`} maxLength={4000} />
                  </label>
                ))}
                <button
                  type="button"
                  disabled={operations.length === 1}
                  onClick={() =>
                    setOperations(operations.filter((id) => id !== row))
                  }
                >
                  Remove operation
                </button>
              </fieldset>
            ))}
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <button
                type="button"
                disabled={operations.length >= 30}
                onClick={() =>
                  setOperations([...operations, Math.max(...operations) + 1])
                }
              >
                Add operation
              </button>
              <button type="submit">Save revision</button>
              <button type="button" onClick={() => setOperations([])}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {plans
        .filter((row) => !component || row.component_id === Number(component))
        .map((row) => (
          <details key={row.id} className="border-t py-2">
            <summary>
              {row.customer_part_number} · {row.drawing_number} Rev{' '}
              {row.drawing_revision} · Plan {row.revision} ·{' '}
              {row.effective_date}
            </summary>
            <ol className="list-decimal pl-5">
              {row.operations.map((operation) => (
                <li key={operation.number}>
                  {operation.number} · {operation.name}
                  {operation.machine_type && ` · ${operation.machine_type}`}
                  <p>
                    Setup {operation.setup_minutes} min · Cycle{' '}
                    {operation.cycle_minutes} min ·{' '}
                    {operation.inspection_interval_minutes
                      ? `Inspect every ${operation.inspection_interval_minutes} min, sample ${operation.sampling_quantity}`
                      : 'No in-process inspection interval'}
                  </p>
                  {Object.entries(textFields)
                    .filter(([key]) => key !== 'machine_type' && operation[key])
                    .map(([key, label]) => (
                      <p key={key}>
                        {label}: {operation[key]}
                      </p>
                    ))}
                </li>
              ))}
            </ol>
          </details>
        ))}
    </section>
  );
}
