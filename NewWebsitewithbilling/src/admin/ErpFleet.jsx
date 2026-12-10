import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';

const path = 'erp/production/fleet';

export default function ErpFleet() {
  const [machines, setMachines] = useState([]),
    [machine, setMachine] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  useEffect(() => {
    request(path)
      .then(setMachines)
      .catch((err) => setError(err.message));
  }, []);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const updated = await request(`${path}/${machine.id}`, 'PUT', {
        ...values,
        production_available: values.production_available === 'on'
      });
      setMachines((current) =>
        current.map((row) =>
          row.id === machine.id ? { ...row, ...updated } : row
        )
      );
      setMachine(null);
      setNotice('Production settings saved.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="platform-panel">
      <summary>Private production settings</summary>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <label>
        Machine
        <select
          disabled={busy}
          value={machine?.id ?? ''}
          onChange={(event) =>
            setMachine(
              machines.find((row) => String(row.id) === event.target.value) ||
                null
            )
          }
        >
          <option value="">Choose a machine</option>
          {machines.map((row) => (
            <option key={row.id} value={row.id}>
              {row.machine_name}
              {row.machine_code ? ` · ${row.machine_code}` : ''}
            </option>
          ))}
        </select>
      </label>
      {machine && (
        <form onSubmit={save} key={machine.id}>
          <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy}>
            <label>
              Internal machine code
              <input
                name="machine_code"
                defaultValue={machine.machine_code || ''}
              />
            </label>
            <label>
              Available working hours per day
              <input
                name="working_hours"
                type="number"
                min="0"
                max="24"
                step="0.01"
                defaultValue={machine.working_hours || ''}
              />
            </label>
            <label>
              Shift configuration
              <input
                name="shift_configuration"
                defaultValue={machine.shift_configuration || ''}
              />
            </label>
            <label>
              Machine status
              <select
                name="status"
                defaultValue={machine.status || 'Available'}
              >
                {['Available', 'Maintenance', 'Out of service'].map(
                  (status) => (
                    <option key={status}>{status}</option>
                  )
                )}
              </select>
            </label>
            <label>
              Hourly operating cost (INR)
              <input
                name="hourly_cost"
                type="number"
                min="0"
                step="0.01"
                defaultValue={machine.hourly_cost || ''}
              />
            </label>
            <label>
              Maintenance status
              <input
                name="maintenance_status"
                defaultValue={machine.maintenance_status || ''}
              />
            </label>
            <label>
              <input
                type="checkbox"
                name="production_available"
                defaultChecked={machine.production_available}
              />{' '}
              Available for production
            </label>
            <button type="submit">Save production settings</button>
          </fieldset>
        </form>
      )}
    </details>
  );
}
