import React, { useCallback, useEffect, useState } from 'react';
import { request } from '../services/platform';

export default function ErpAccess() {
  const [access, setAccess] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [revoking, setRevoking] = useState(null);
  const load = useCallback(() => request('erp/access').then(setAccess), []);

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, [load]);

  async function save(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const change = revoking
      ? {
          branchId: revoking.branch_id,
          userId: revoking.user_id,
          role: revoking.role,
          assigned: false
        }
      : {
          branchId: Number(data.get('branch')),
          userId: Number(data.get('employee')),
          role: data.get('role'),
          assigned: true
        };
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const { changed } = await request('erp/access', 'PUT', {
        ...change,
        reason: data.get('reason')
      });
      await load();
      form.reset();
      setNotice(
        changed
          ? change.assigned
            ? 'Role assigned.'
            : 'Role revoked.'
          : 'The requested access is already in effect.'
      );
      setRevoking(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="platform-panel" aria-labelledby="erp-access-heading">
      <h2 id="erp-access-heading">ERP branch access</h2>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!access && !error && <p role="status">Loading branch access…</p>}
      {access && (
        <>
          <p>
            Assign ERP roles to employee accounts by branch. Company
            administrators can access their own company’s branches.
          </p>
          {!access.branches.length && (
            <p>Add a branch in Company documents to assign a role.</p>
          )}
          {!access.employees.length && (
            <p>Create an employee account in Portal access to assign a role.</p>
          )}
          {(revoking ||
            (access.branches.length > 0 && access.employees.length > 0)) && (
            <form
              key={
                revoking
                  ? `${revoking.branch_id}-${revoking.user_id}-${revoking.role}`
                  : 'assign'
              }
              onSubmit={save}
            >
              <fieldset
                className="grid grid-cols-1 gap-3 sm:grid-cols-2"
                disabled={saving}
              >
                <legend>
                  {revoking
                    ? 'Revoke ' + access.roles[revoking.role]
                    : 'Assign an ERP role'}
                </legend>
                {!revoking && (
                  <>
                    <label>
                      Branch
                      <select name="branch" required defaultValue="">
                        <option value="">Choose a branch</option>
                        {access.branches.map((branch) => (
                          <option key={branch.id} value={branch.id}>
                            {branch.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Employee
                      <select name="employee" required defaultValue="">
                        <option value="">Choose an employee</option>
                        {access.employees.map((user) => (
                          <option key={user.id} value={user.id}>
                            {user.full_name || user.username}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Role
                      <select name="role" required defaultValue="">
                        <option value="">Choose a role</option>
                        {Object.entries(access.roles).map(([role, label]) => (
                          <option key={role} value={role}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                <label>
                  Reason
                  <input name="reason" required maxLength={1000} />
                </label>
                <div className="flex gap-2">
                  <button type="submit">
                    {revoking ? 'Confirm revoke' : 'Assign role'}
                  </button>
                  {revoking && (
                    <button type="button" onClick={() => setRevoking(null)}>
                      Cancel
                    </button>
                  )}
                </div>
              </fieldset>
            </form>
          )}
          {access.grants.length ? (
            <ul className="space-y-2">
              {access.grants.map((grant) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-2"
                  key={`${grant.branch_id}-${grant.user_id}-${grant.role}`}
                >
                  <span>
                    {
                      access.employees.find((user) => user.id === grant.user_id)
                        ?.username
                    }{' '}
                    ·{' '}
                    {
                      access.branches.find(
                        (branch) => branch.id === grant.branch_id
                      )?.name
                    }{' '}
                    · {access.roles[grant.role]}
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setRevoking(grant)}
                  >
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>No branch roles assigned.</p>
          )}
        </>
      )}
    </section>
  );
}
