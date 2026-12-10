import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { request } from '../services/platform';

export default function ErpSearch({ onNavigate }) {
  const [term, setTerm] = useState(''),
    [result, setResult] = useState(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);

  async function search(event) {
    event.preventDefault();
    setError('');
    setResult(null);
    setBusy(true);
    try {
      setResult(
        await request('erp/search?' + new URLSearchParams({ q: term }))
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="office-search"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setResult(null);
          setError('');
        }
      }}
    >
      <form onSubmit={search} role="search">
        <button
          type="submit"
          aria-label="Search"
          disabled={busy || !term.trim()}
        >
          <Search size={17} aria-hidden="true" />
        </button>
        <input
          aria-label="Search ERP records"
          placeholder="Search ERP records"
          type="search"
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            setResult(null);
          }}
          maxLength={100}
          required
        />
      </form>
      {error && (
        <p role="alert" className="office-search-results">
          {error}
        </p>
      )}
      {busy && (
        <p role="status" className="office-search-pending">
          Searching…
        </p>
      )}
      {result && (
        <ul aria-label="Search results" className="office-search-results">
          {result.length ? (
            result.map((row, index) => (
              <li key={`${row.tab}-${row.id}-${index}`}>
                <button
                  type="button"
                  onClick={() => {
                    onNavigate(row.tab);
                    setResult(null);
                  }}
                >
                  <strong>{row.label}</strong>
                  {row.detail && <span>{row.detail}</span>}
                </button>
              </li>
            ))
          ) : (
            <li>No matching records.</li>
          )}
        </ul>
      )}
    </div>
  );
}
