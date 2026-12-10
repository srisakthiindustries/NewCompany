import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import ErpDocument from './ErpDocument';

const path = 'erp/materials';
const kinds = {
  raw_return: ['raw', 'Unused raw material return'],
  scrap_return: ['scrap', 'Scrap return'],
  rejected_return: ['rejected', 'Rejected component return'],
  incoming_rejected_return: [
    'incoming_rejected',
    'Rejected incoming material return'
  ],
  scrap_disposal: ['scrap', 'Customer-approved scrap disposal'],
  process_loss: ['wip', 'Approved process loss'],
  unused_to_stores: ['wip', 'Unused material returned to stores']
};

export default function ErpReturns() {
  const [branches, setBranches] = useState([]),
    [branch, setBranch] = useState(''),
    [busy, setBusy] = useState(true),
    [error, setError] = useState('');
  const [moves, setMoves] = useState([]),
    [stock, setStock] = useState([]),
    [jobs, setJobs] = useState([]);
  const [kind, setKind] = useState(''),
    [batch, setBatch] = useState(''),
    [submission, setSubmission] = useState('');
  const query = '?branchId=' + branch;
  const account = kinds[kind]?.[0];
  const approval = ['scrap_disposal', 'process_loss'].includes(kind);
  const candidates = stock.filter((row) => row.account === account);
  const usesJob = ['wip', 'scrap', 'rejected'].includes(account);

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
    setMoves([]);
    setStock([]);
    setJobs([]);
    if (branch)
      Promise.all([
        request(path + '/returns' + query),
        request(path + '/stock' + query),
        request('erp/production/jobs' + query)
      ])
        .then(([returns, balances, cards]) => {
          if (active) {
            setMoves(returns);
            setStock(balances);
            setJobs(cards);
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
    try {
      const values = Object.fromEntries(new FormData(event.currentTarget));
      await request(path + '/returns', 'POST', {
        ...values,
        kind,
        branch_id: branch,
        batch_id: batch,
        request_id: submission
      });
      const [returns, balances] = await Promise.all([
        request(path + '/returns' + query),
        request(path + '/stock' + query)
      ]);
      setMoves(returns);
      setStock(balances);
      setSubmission('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="platform-panel space-y-3">
      <h2>Scrap and material returns</h2>
      {error && <p role="alert">{error}</p>}
      <label>
        Branch
        <select
          value={branch}
          disabled={busy}
          onChange={(event) => {
            setBranch(event.target.value);
            setSubmission('');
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
      <button
        type="button"
        disabled={!branch || busy}
        onClick={() => {
          setKind('');
          setBatch('');
          setSubmission(crypto.randomUUID());
        }}
      >
        New material movement
      </button>
      {submission && (
        <form onSubmit={save}>
          <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy}>
            <label>
              Movement type
              <select
                value={kind}
                required
                onChange={(event) => {
                  setKind(event.target.value);
                  setBatch('');
                }}
              >
                <option value="">Choose a movement</option>
                {Object.entries(kinds).map(([key, [, label]]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Material batch
              <select
                value={batch}
                required
                onChange={(event) => setBatch(event.target.value)}
              >
                <option value="">Choose a batch</option>
                {candidates
                  .filter(
                    (row, index) =>
                      candidates.findIndex(
                        (other) => other.batch_id === row.batch_id
                      ) === index
                  )
                  .map((row) => (
                    <option key={row.batch_id} value={row.batch_id}>
                      {row.customer_name} · {row.inward_number} ·{' '}
                      {row.description} · {row.quantity} {row.unit} /{' '}
                      {row.weight} kg
                    </option>
                  ))}
              </select>
            </label>
            {usesJob && (
              <label>
                Job card
                <select key={batch} name="job_id" required>
                  <option value="">Choose a job card</option>
                  {jobs
                    .filter((row) => String(row.material_batch_id) === batch)
                    .map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.number} · {row.component_name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label>
              Movement date
              <input type="date" name="moved_on" required />
            </label>
            <label>
              Quantity
              <input type="number" min="0" step="0.0001" name="quantity" />
            </label>
            <label>
              Weight (kg)
              <input type="number" min="0" step="0.0001" name="weight" />
            </label>
            <label>
              Customer approval reference
              <input name="authorization_reference" required={approval} />
            </label>
            <label>
              Reason
              <textarea name="reason" required />
            </label>
            <button type="submit">Confirm and post movement</button>
            <button type="button" onClick={() => setSubmission('')}>
              Cancel
            </button>
          </fieldset>
        </form>
      )}
      <ul>
        {moves.map((row) => (
          <li key={row.id} className="border-t py-2">
            {row.number} · {kinds[row.kind]?.[1]} · {row.customer_name} ·{' '}
            {row.description} · {row.quantity} quantity · {row.weight} kg
            <ErpDocument
              id={row.business_document_id}
              label="Preview return challan"
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
