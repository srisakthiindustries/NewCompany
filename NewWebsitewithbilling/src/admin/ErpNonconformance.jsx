import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';

const path = 'erp/nonconformances';
const reviewFields = {
  root_cause: 'Root cause',
  corrective_action: 'Corrective action',
  preventive_action: 'Preventive action',
  rework_instructions: 'Rework instructions',
  reinspection_results: 'Reinspection results',
  final_disposition: 'Final disposition'
};

export default function ErpNonconformance() {
  const [staff, setStaff] = useState(null);
  const [branch, setBranch] = useState('');
  const [data, setData] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [job, setJob] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    request('erp/access')
      .then(setStaff)
      .catch((err) => setError(err.message));
  }, []);
  useEffect(() => {
    let active = true;
    if (branch)
      Promise.all([
        request(`${path}?branchId=${branch}`),
        request(`erp/production/jobs?branchId=${branch}`)
      ])
        .then(([records, cards]) => {
          if (active) {
            setData(records);
            setJobs(cards);
          }
        })
        .catch((err) => {
          if (active) setError(err.message);
        });
    return () => {
      active = false;
    };
  }, [branch]);

  async function chooseJob(event) {
    const id = event.target.value;
    setJob(null);
    setError('');
    if (!id) return;
    setBusy(true);
    try {
      setJob(await request(`erp/production/jobs/${id}`));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      await request(
        form.id ? `${path}/${form.id}` : path,
        form.id ? 'PATCH' : 'POST',
        values
      );
      setForm(null);
      setData(await request(`${path}?branchId=${branch}`));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="platform-panel space-y-4">
      <h2>Rejection and rework cases</h2>
      {error && <p role="alert">{error}</p>}
      <label>
        Branch{' '}
        <select
          value={branch}
          disabled={busy}
          onChange={(event) => {
            setBranch(event.target.value);
            setData(null);
            setForm(null);
            setJob(null);
            setError('');
          }}
        >
          <option value="">Choose a branch</option>
          {staff?.branches.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </label>
      {branch && !data && !error && <p role="status">Loading cases…</p>}
      {data && (
        <>
          <button
            type="button"
            disabled={busy || !!form || !jobs.length}
            onClick={() => {
              setForm({});
              setJob(null);
            }}
          >
            Record non-conformance
          </button>
          {form && (
            <form key={form.id || 'new'} onSubmit={save}>
              <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
                <legend>
                  {form.id
                    ? `Review NCR-${form.id}`
                    : 'New non-conformance case'}
                </legend>
                {form.id ? (
                  <>
                    <label>
                      Case status{' '}
                      <select name="status" defaultValue={form.status}>
                        {data.statuses.map((value) => (
                          <option key={value}>{value}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Responsible employee{' '}
                      <select
                        name="responsible_id"
                        defaultValue={form.responsible_id || ''}
                      >
                        <option value="">Unassigned</option>
                        {staff?.employees.map((row) => (
                          <option key={row.id} value={row.id}>
                            {row.full_name || row.username}
                          </option>
                        ))}
                      </select>
                    </label>
                    {Object.entries(reviewFields).map(([key, label]) => (
                      <label key={key}>
                        {label}
                        <textarea
                          name={key}
                          defaultValue={form[key]}
                          maxLength={4000}
                        />
                      </label>
                    ))}
                  </>
                ) : (
                  <>
                    <label>
                      Job card{' '}
                      <select
                        name="job_id"
                        required
                        onChange={chooseJob}
                        defaultValue=""
                      >
                        <option value="">Choose a job</option>
                        {jobs.map((row) => (
                          <option key={row.id} value={row.id}>
                            {row.number} · {row.component_name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Operation{' '}
                      <select
                        name="operation_sequence"
                        key={job?.job.id ?? 'empty'}
                        defaultValue=""
                      >
                        <option value="">Entire job</option>
                        {job?.job.operations.map((name, index) => (
                          <option key={index} value={index + 1}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Final inspection{' '}
                      <select
                        name="final_inspection_id"
                        key={job?.job.id ?? 'no-job'}
                        defaultValue=""
                      >
                        <option value="">No final inspection link</option>
                        {job?.inspections
                          .filter(
                            (row) =>
                              Number(row.rejected_quantity) +
                                Number(row.rework_quantity) >
                              0
                          )
                          .map((row) => (
                            <option key={row.id} value={row.id}>
                              FINAL-QC-{row.id}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Origin{' '}
                      <select name="origin">
                        {data.origins.map((value) => (
                          <option key={value}>{value}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Affected quantity{' '}
                      <input
                        type="number"
                        name="rejected_quantity"
                        min="0.0001"
                        step="0.0001"
                        required
                      />
                    </label>
                    <label>
                      Defect description{' '}
                      <textarea name="defect" maxLength={4000} required />
                    </label>
                    <label>
                      Reason{' '}
                      <textarea name="reason" maxLength={4000} required />
                    </label>
                  </>
                )}
                <div className="flex gap-2">
                  <button type="submit">Save case</button>
                  <button type="button" onClick={() => setForm(null)}>
                    Cancel
                  </button>
                </div>
              </fieldset>
            </form>
          )}
          {!data.records.length && <p>No cases recorded.</p>}
          <ul>
            {data.records.map((row) => (
              <li key={row.id} className="border-t py-2">
                <details>
                  <summary>
                    NCR-{row.id} · {row.job_number} · {row.origin} ·{' '}
                    {row.status}
                  </summary>
                  <p>
                    {row.customer_name} · {row.component_name} · Machine #
                    {row.machine_id}
                    {row.operation && ` · ${row.operation}`}
                  </p>
                  <p>
                    {row.rejected_quantity} affected. {row.defect}. {row.reason}
                  </p>
                  {Object.entries(reviewFields)
                    .filter(([key]) => row[key])
                    .map(([key, label]) => (
                      <p key={key}>
                        {label}: {row[key]}
                      </p>
                    ))}
                  {row.status !== 'Closed' && (
                    <button
                      type="button"
                      disabled={busy || !!form}
                      onClick={() => setForm(row)}
                    >
                      Review case
                    </button>
                  )}
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
