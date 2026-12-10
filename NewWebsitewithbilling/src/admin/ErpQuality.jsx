import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import ErpDocument from './ErpDocument';

const kinds = {
  incoming: 'Incoming material',
  first_piece: 'First piece',
  in_process: 'In process'
};
const measurementFields = {
  parameter: 'Parameter',
  nominal: 'Nominal dimension',
  lower_tolerance: 'Lower tolerance limit',
  upper_tolerance: 'Upper tolerance limit',
  actual: 'Actual measurement',
  instrument: 'Instrument'
};

export function readMeasurements(values) {
  const rows = new Map();
  for (const [key, value] of values.entries()) {
    if (!key.startsWith('measurement.')) continue;
    const [, id, field] = key.split('.');
    rows.set(id, { ...rows.get(id), [field]: value });
  }
  return [...rows.values()];
}

export function MeasurementFields() {
  const [rows, setRows] = useState([]);
  return (
    <fieldset className="space-y-2">
      <legend>Measurements</legend>
      {rows.map((id) => (
        <fieldset className="grid gap-2 sm:grid-cols-2" key={id}>
          {Object.entries(measurementFields).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                name={`measurement.${id}.${key}`}
                type={
                  ['parameter', 'instrument'].includes(key) ? 'text' : 'number'
                }
                step="any"
                required={key !== 'instrument'}
              />
            </label>
          ))}
          <button
            type="button"
            onClick={() => setRows(rows.filter((row) => row !== id))}
          >
            Remove measurement
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        disabled={rows.length >= 100}
        onClick={() => setRows([...rows, Math.max(...rows, 0) + 1])}
      >
        Add measurement
      </button>
    </fieldset>
  );
}

export default function ErpQuality() {
  const [branches, setBranches] = useState([]),
    [branch, setBranch] = useState(''),
    [kind, setKind] = useState('incoming');
  const [history, setHistory] = useState([]),
    [jobs, setJobs] = useState([]),
    [inwards, setInwards] = useState([]);
  const [submission, setSubmission] = useState(''),
    [busy, setBusy] = useState(true),
    [error, setError] = useState('');
  const path = 'erp/production/quality',
    query = '?branchId=' + branch;

  useEffect(() => {
    request('documents/branches')
      .then((rows) => {
        setBranches(rows);
        if (rows.length === 1) setBranch(String(rows[0].id));
      })
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  }, []);
  useEffect(() => {
    let active = true;
    setHistory([]);
    setJobs([]);
    setInwards([]);
    if (branch)
      Promise.all([
        request(path + query),
        request('erp/production/jobs' + query),
        request('erp/materials/inwards' + query)
      ])
        .then(([reports, cards, receipts]) => {
          if (active) {
            setHistory(reports);
            setJobs(cards);
            setInwards(receipts);
          }
        })
        .catch((err) => {
          if (active) setError(err.message);
        });
    return () => {
      active = false;
    };
  }, [branch, query]);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const values = new FormData(event.currentTarget);
    try {
      await request(path, 'POST', {
        ...Object.fromEntries(values),
        branch_id: branch,
        kind,
        request_id: submission,
        measurements: readMeasurements(values)
      });
      setHistory(await request(path + query));
      setSubmission('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="platform-panel space-y-3">
      <h2>Quality control</h2>
      {error && <p role="alert">{error}</p>}
      <label>
        Branch
        <select
          value={branch}
          disabled={busy}
          onChange={(event) => {
            setBranch(event.target.value);
            setSubmission('');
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
        disabled={!branch || busy}
        onClick={() => setSubmission(crypto.randomUUID())}
      >
        Record inspection
      </button>
      <p>
        Post final inspection from the corresponding production job card to
        release accepted components.
      </p>
      {submission && (
        <form onSubmit={save}>
          <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
            <label>
              Inspection type
              <select
                value={kind}
                onChange={(event) => setKind(event.target.value)}
              >
                {Object.entries(kinds).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {kind === 'incoming' ? 'Material inward' : 'Job card'}
              <select name="source_id" required key={kind} defaultValue="">
                <option value="">Choose a record</option>
                {(kind === 'incoming' ? inwards : jobs).map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.inward_number || row.number} ·{' '}
                    {row.challan_number || row.component_name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Inspection date
              <input type="date" name="inspected_on" required />
            </label>
            {[
              ['accepted_quantity', 'Accepted'],
              ['rejected_quantity', 'Rejected'],
              ['rework_quantity', 'Rework']
            ].map(([id, label]) => (
              <label key={id}>
                {label}
                <input name={id} type="number" step="0.0001" min="0" />
              </label>
            ))}
            <label>
              Reason
              <textarea name="reason" />
            </label>
            <div className="sm:col-span-2">
              <MeasurementFields />
            </div>
            <button type="submit">Save inspection</button>
            <button type="button" onClick={() => setSubmission('')}>
              Cancel
            </button>
          </fieldset>
        </form>
      )}
      <ul>
        {history.map((row) => (
          <li key={row.id} className="border-t py-2">
            QC-{row.id} · {kinds[row.kind]} ·{' '}
            {row.inward_number || row.job_number} · {row.accepted_quantity}{' '}
            accepted · {row.rejected_quantity} rejected
            <ErpDocument id={row.report_id} label="Preview inspection report" />
          </li>
        ))}
      </ul>
    </section>
  );
}
