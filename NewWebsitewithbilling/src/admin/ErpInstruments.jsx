import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import ErpCommercialFiles from './ErpCommercialFiles';

const endpoint = 'erp/instruments';
const instrumentFields = {
  instrument_number: 'Instrument ID',
  name: 'Instrument name',
  instrument_type: 'Instrument type',
  measuring_range: 'Measuring range',
  least_count: 'Least count',
  location: 'Location'
};

export default function ErpInstruments() {
  const [items, setItems] = useState(null);
  const [selected, setSelected] = useState(null);
  const [history, setHistory] = useState([]);
  const [form, setForm] = useState('');
  const [certificate, setCertificate] = useState(null);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    request(endpoint)
      .then(setItems)
      .catch((err) => setError(err.message));
  }, []);

  async function show(id) {
    setBusy(true);
    setError('');
    setForm('');
    setCertificate(null);
    try {
      setHistory(await request(`${endpoint}/${id}/calibrations`));
      setSelected(id);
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
      if (form === 'instrument') {
        const saved = await request(endpoint, 'POST', values);
        setHistory([]);
        setSelected(saved.id);
        setCertificate(null);
      } else if (form === 'calibration') {
        const saved = await request(
          `${endpoint}/${selected}/calibrations`,
          'POST',
          { ...values, passed: values.result === 'pass' }
        );
        setHistory(await request(`${endpoint}/${selected}/calibrations`));
        setCertificate(saved.id);
      } else {
        await request(`${endpoint}/${selected}`, 'PATCH', {
          reason: values.reason,
          active: !current.active
        });
      }
      setForm('');
      setItems(await request(endpoint));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const current = items?.find((row) => row.id === selected);

  return (
    <section className="platform-panel space-y-4">
      <h2>Instrument calibration</h2>
      {error && <p role="alert">{error}</p>}
      {!items && !error && <p role="status">Loading instruments…</p>}
      <button
        type="button"
        disabled={!items || busy}
        onClick={() => setForm('instrument')}
      >
        Register instrument
      </button>
      {!!items && (
        <label>
          Calibration status{' '}
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            <option value="">All statuses</option>
            {[
              'Current',
              'Calibration due',
              'Expired',
              'Failed',
              'Calibration required',
              'Inactive'
            ].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      )}
      <ul>
        {items
          ?.filter((row) => !filter || row.calibration_status === filter)
          .map((row) => (
            <li key={row.id} className="border-t py-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => show(row.id)}
              >
                {row.instrument_number} · {row.name} · {row.calibration_status}
              </button>
              {row.due_date && <p>Due {row.due_date}</p>}
            </li>
          ))}
      </ul>
      {current && form !== 'instrument' && (
        <article className="space-y-3">
          <h3>
            {current.instrument_number} · {current.name}
          </h3>
          <p>
            {[
              current.instrument_type,
              current.location,
              current.measuring_range,
              current.least_count
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setForm('calibration')}
            >
              Record calibration
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setForm('status')}
            >
              {current.active ? 'Retire instrument' : 'Reactivate instrument'}
            </button>
          </div>
          <ul>
            {history.map((row) => (
              <li key={row.id} className="border-t py-2">
                <button
                  type="button"
                  onClick={() =>
                    setCertificate(certificate === row.id ? null : row.id)
                  }
                >
                  {row.calibration_date} · {row.passed ? 'Passed' : 'Failed'} ·
                  Next due {row.due_date}
                </button>
                {row.certificate_reference && (
                  <p>{row.certificate_reference}</p>
                )}
                {row.remarks && <p>{row.remarks}</p>}
                {certificate === row.id && (
                  <ErpCommercialFiles
                    key={row.id}
                    kind="calibration"
                    recordId={row.id}
                  />
                )}
              </li>
            ))}
          </ul>
        </article>
      )}
      {form && (
        <form key={form} onSubmit={save}>
          <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
            <legend>
              {form === 'instrument'
                ? 'New instrument'
                : form === 'calibration'
                  ? 'New calibration record'
                  : 'Change instrument status'}
            </legend>
            {form === 'instrument' &&
              Object.entries(instrumentFields).map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    name={key}
                    maxLength={150}
                    required={[
                      'name',
                      'instrument_number',
                      'instrument_type'
                    ].includes(key)}
                  />
                </label>
              ))}
            {form === 'calibration' && (
              <>
                <label>
                  Calibration date{' '}
                  <input name="calibrated_on" type="date" required />
                </label>
                <label>
                  Next due date <input name="due_on" type="date" required />
                </label>
                <label>
                  Calibration result{' '}
                  <select name="result" required defaultValue="">
                    <option value="">Choose result</option>
                    <option value="pass">Pass</option>
                    <option value="fail">Fail</option>
                  </select>
                </label>
                <label>
                  Certificate reference{' '}
                  <input name="certificate_reference" maxLength={160} />
                </label>
                <label>
                  Remarks <textarea name="remarks" maxLength={4000} />
                </label>
              </>
            )}
            {form === 'status' && (
              <label>
                Reason <textarea name="reason" maxLength={4000} required />
              </label>
            )}
            <div className="flex gap-2">
              <button type="submit">Save</button>
              <button type="button" onClick={() => setForm('')}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </section>
  );
}
