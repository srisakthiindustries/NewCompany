import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import ErpDocument from './ErpDocument';

const dateTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata'
});
const labels = {
  new: 'Record new setting',
  first_setting: 'Post first-setting inspection',
  in_process: 'Post in-process inspection',
  pause: 'Pause setting',
  resume: 'Resume setting',
  release: 'Release quality hold'
};

function Characteristics({ rows, setRows }) {
  return (
    <>
      {rows.map(({ id, type }) => (
        <fieldset key={id} className="grid gap-2 sm:grid-cols-2">
          <legend>Inspection characteristic</legend>
          <label>
            Sample number{' '}
            <input
              required
              name={`c.${id}.sample`}
              type="number"
              min="1"
              defaultValue="1"
            />
          </label>
          <label>
            Characteristic{' '}
            <input required name={`c.${id}.parameter`} maxLength={150} />
          </label>
          <label>
            Measurement type{' '}
            <select
              name={`c.${id}.type`}
              value={type}
              onChange={(event) =>
                setRows(
                  rows.map((row) =>
                    row.id === id ? { ...row, type: event.target.value } : row
                  )
                )
              }
            >
              <option value="dimensional">Dimensional</option>
              <option value="visual">Visual or manual</option>
            </select>
          </label>
          {type === 'dimensional' ? (
            <>
              {[
                ['nominal', 'Nominal'],
                ['lower_tolerance', 'Lower limit'],
                ['upper_tolerance', 'Upper limit'],
                ['actual', 'Measured value']
              ].map(([field, label]) => (
                <label key={field}>
                  {label}{' '}
                  <input
                    name={`c.${id}.${field}`}
                    type="number"
                    step="0.000001"
                    required
                  />
                </label>
              ))}
              <label>
                Measuring instrument{' '}
                <input name={`c.${id}.instrument`} required maxLength={150} />
              </label>
              <label>
                Instrument ID{' '}
                <input
                  name={`c.${id}.instrument_number`}
                  required
                  maxLength={150}
                />
              </label>
            </>
          ) : (
            <label>
              Result{' '}
              <select name={`c.${id}.result`} required defaultValue="">
                <option value="">Choose result</option>
                <option value="pass">Pass</option>
                <option value="fail">Fail</option>
              </select>
            </label>
          )}
          <button
            type="button"
            disabled={rows.length === 1}
            onClick={() => setRows(rows.filter((row) => row.id !== id))}
          >
            Remove characteristic
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        disabled={rows.length >= 500}
        onClick={() =>
          setRows([
            ...rows,
            {
              id: Math.max(...rows.map((row) => row.id)) + 1,
              type: 'dimensional'
            }
          ])
        }
      >
        Add characteristic
      </button>
    </>
  );
}

export function finalInspectionPayload(form) {
  if (!form.get('inspection_method')) return {};
  const rows = new Map();
  for (const [key, value] of form.entries()) {
    const match = /^c\.(\d+)\.(\w+)$/.exec(key);
    if (match) rows.set(match[1], { ...rows.get(match[1]), [match[2]]: value });
  }
  return { characteristics: [...rows.values()] };
}

export function FinalInspectionFields({
  specifications = {},
  required = false,
  mayApproveException = true
}) {
  const policy = specifications.final_inspection_method || '';
  const needsResults =
    required || !!policy || !!specifications.full_inspection_characteristics;
  const [method, setMethod] = useState(policy);
  const [rows, setRows] = useState([
    { id: 1, type: policy === 'visual' ? 'visual' : 'dimensional' }
  ]);
  return (
    <div className="space-y-2 sm:col-span-2">
      <label>
        Final inspection method{' '}
        <select
          name="inspection_method"
          required={needsResults}
          value={method}
          onChange={(event) => {
            setMethod(event.target.value);
            setRows([
              {
                id: 1,
                type: event.target.value === 'visual' ? 'visual' : 'dimensional'
              }
            ]);
          }}
        >
          <option value="">
            {needsResults ? 'Choose a method' : 'Use current inspection entry'}
          </option>
          {Object.entries({
            full: '100% inspection',
            sampling: 'Sampling',
            visual: 'Visual',
            dimensional: 'Dimensional',
            customer: 'Customer-specific'
          })
            .filter(([key]) => !policy || key === policy)
            .map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
        </select>
      </label>
      {specifications.full_inspection_characteristics && (
        <p className="whitespace-pre-line">
          100% characteristics: {specifications.full_inspection_characteristics}
        </p>
      )}
      {method && (
        <>
          <label>
            Inspected samples{' '}
            <input
              name="sample_quantity"
              type="number"
              min="1"
              max="500"
              required
            />
          </label>
          <Characteristics rows={rows} setRows={setRows} />
          {mayApproveException && (
            <label>
              Authorized calibration exception (optional)
              <textarea name="calibration_exception" maxLength={4000} />
            </label>
          )}
        </>
      )}
    </div>
  );
}

export default function ErpOperationQuality({
  detail,
  onChange,
  mayProduce = true,
  mayInspect = true,
  mayApproveException = true
}) {
  const [sequence, setSequence] = useState(1);
  const [form, setForm] = useState(null);
  const [measurements, setMeasurements] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const { job, process_plan: plan, operation_quality: quality } = detail;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  if (!plan || !quality) return null;
  const setting = quality.settings.find(
    (row) => row.operation_sequence === sequence
  );
  const operation = plan.operations[sequence - 1];
  const inspection =
    form?.action === 'first_setting' || form?.action === 'in_process';
  function state(row) {
    if (!row) return 'Setting required';
    if (row.hold_kind) return 'Quality hold';
    if (row.paused_at) return 'Paused';
    if (!row.first_passed_at) return 'First inspection pending';
    if (row.next_due_at)
      return new Date(row.next_due_at).getTime() <= now
        ? 'In-process inspection overdue'
        : 'In-process inspection scheduled';
    return 'First inspection approved';
  }

  function start(action) {
    setError('');
    setMeasurements([{ id: 1, type: 'dimensional' }]);
    setForm({ action, key: crypto.randomUUID() });
  }

  async function save(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const endpoint = `erp/production/jobs/${job.id}/operation-settings/${sequence}`;
    const body = {
      notes: values.notes,
      setting_id: setting?.id,
      request_id: form.key
    };
    if (inspection) {
      body.kind = form.action;
      body.sample_quantity = values.sample_quantity;
      body.calibration_exception = values.calibration_exception;
      body.characteristics = measurements.map(({ id }) =>
        Object.fromEntries(
          Object.entries(values)
            .filter(([key]) => key.startsWith(`c.${id}.`))
            .map(([key, value]) => [key.split('.')[2], value])
        )
      );
    } else if (form.action === 'new') body.shift = values.shift;
    else body.action = form.action;
    setBusy(true);
    setError('');
    try {
      await request(
        `${endpoint}${inspection ? '/inspections' : form.action === 'new' ? '' : '/state'}`,
        'POST',
        body
      );
      setForm(null);
      await onChange(job.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="space-y-3 border-t pt-3"
      aria-label="Operation quality controls"
    >
      <h4>First-setting and in-process inspections</h4>
      {error && <p role="alert">{error}</p>}
      <ul>
        {plan.operations.map((op) => (
          <li key={op.number}>
            {op.number} {op.name} ·{' '}
            {state(
              quality.settings.find(
                (row) => row.operation_sequence === op.sequence
              )
            )}
          </li>
        ))}
      </ul>
      <label>
        Inspect or manage operation{' '}
        <select
          value={sequence}
          disabled={busy}
          onChange={(event) => {
            setSequence(Number(event.target.value));
            setForm(null);
            setError('');
          }}
        >
          {plan.operations.map((op) => (
            <option key={op.number} value={op.sequence}>
              {op.number} · {op.name}
            </option>
          ))}
        </select>
      </label>
      {operation.inspection_parameters && (
        <p>Inspection requirements: {operation.inspection_parameters}</p>
      )}
      {setting && (
        <p>
          Setting {setting.setting_number} · {setting.shift}
          {setting.next_due_at &&
            !setting.paused_at &&
            ` · Next inspection ${dateTime.format(new Date(setting.next_due_at))}`}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {mayProduce && (
          <button type="button" disabled={busy} onClick={() => start('new')}>
            {labels.new}
          </button>
        )}
        {mayProduce && setting && (
          <button
            type="button"
            disabled={busy}
            onClick={() => start(setting.paused_at ? 'resume' : 'pause')}
          >
            {labels[setting.paused_at ? 'resume' : 'pause']}
          </button>
        )}
        {mayInspect && setting && !setting.first_passed_at && (
          <button
            type="button"
            disabled={busy}
            onClick={() => start('first_setting')}
          >
            {labels.first_setting}
          </button>
        )}
        {mayInspect &&
          setting?.first_passed_at &&
          setting.interval_minutes > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => start('in_process')}
            >
              {labels.in_process}
            </button>
          )}
        {mayInspect && setting?.hold_kind === 'in_process' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => start('release')}
          >
            {labels.release}
          </button>
        )}
      </div>
      {form && (
        <form onSubmit={save} key={form.key}>
          <fieldset disabled={busy} className="space-y-2">
            <legend>{labels[form.action]}</legend>
            {form.action === 'new' && (
              <label>
                Shift{' '}
                <input name="shift" maxLength={80} defaultValue={job.shift} />
              </label>
            )}
            {inspection && (
              <>
                <label>
                  Sample quantity{' '}
                  <input
                    name="sample_quantity"
                    type="number"
                    required
                    min={
                      form.action === 'first_setting'
                        ? 1
                        : setting.sampling_quantity
                    }
                    max="500"
                    defaultValue={
                      form.action === 'first_setting'
                        ? 1
                        : setting.sampling_quantity
                    }
                  />
                </label>
                <Characteristics
                  rows={measurements}
                  setRows={setMeasurements}
                />
                {mayApproveException && (
                  <label>
                    Authorized calibration exception (optional)
                    <textarea name="calibration_exception" maxLength={4000} />
                  </label>
                )}
              </>
            )}
            <label>
              {form.action === 'release'
                ? 'Corrective action and release reason'
                : 'Remarks'}{' '}
              <textarea
                name="notes"
                maxLength={4000}
                required={!inspection && form.action !== 'new'}
              />
            </label>
            <button type="submit">Save</button>
            <button type="button" onClick={() => setForm(null)}>
              Cancel
            </button>
          </fieldset>
        </form>
      )}
      <ul>
        {quality.inspections
          .filter((row) =>
            quality.settings.some(
              (setting) =>
                setting.operation_sequence === sequence &&
                setting.id === row.setting_id
            )
          )
          .map((row) => (
            <li key={row.id} className="border-t py-2">
              {row.kind === 'first_setting' ? 'First setting' : 'In-process'} ·{' '}
              {row.passed ? 'Passed' : 'Failed'} ·{' '}
              {dateTime.format(new Date(row.inspected_at))}
              {!row.passed && (
                <p>
                  Affected quantity {row.affected_quantity}. {row.notes}
                </p>
              )}
              <ErpDocument
                id={row.id}
                path={`erp/production/jobs/${job.id}/operation-inspection-reports/`}
                label="Preview inspection report"
              />
            </li>
          ))}
      </ul>
    </section>
  );
}
