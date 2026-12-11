import React, { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';

export default function PortalInvitation({ company }) {
  const [token, setToken] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [account, setAccount] = useState(null);

  useEffect(() => {
    if (window.location.hash) {
      setToken(window.location.hash.slice(1));
      window.history.replaceState(null, '', window.location.pathname);
    } else {
      setToken((current) => current ?? '');
    }
  }, []);

  async function accept(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = fields.get('password');
    if (password !== fields.get('confirmation')) {
      setError('The passwords must match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/v1/auth/accept-invitation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'Unable to accept the invitation.');
      setAccount(result);
      setToken('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="office-signin min-h-dvh grid place-items-center p-4" data-palette={company.admin_theme === 'dark' ? 'dark' : 'light'}>
      <div className="w-full max-w-md p-6 sm:p-8">
        <div className="office-signin-mark"><KeyRound size={22} aria-hidden="true" /></div>
        <h1 className="mb-2 text-center text-xl font-bold">
          {account ? 'Password created' : 'Set your portal password'}
        </h1>
        {account ? (
          <div className="space-y-4">
            <p>Sign in as {account.email}. A verification code will be sent to that address.</p>
            <a className="office-button office-primary w-full" href={`/${account.role}`}>Go to portal sign-in</a>
          </div>
        ) : token === null ? <p role="status">Loading invitation…</p> : !token ? (
          <p role="alert">Open the link in your invitation email to set your password.</p>
        ) : (
          <form className="grid gap-4" onSubmit={accept}>
            <p>Use at least 12 characters for your password.</p>
            <label className="grid gap-1">New password
              <input className="min-h-10 px-3" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={72} />
            </label>
            <label className="grid gap-1">Confirm password
              <input className="min-h-10 px-3" name="confirmation" type="password" autoComplete="new-password" required minLength={12} maxLength={72} />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="office-button office-primary disabled:opacity-50" disabled={busy} type="submit">
              {busy ? 'Saving…' : 'Create password'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
