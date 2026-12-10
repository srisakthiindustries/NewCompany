import React, { useState } from 'react';
import { Lock, User, ArrowRight, ShieldCheck, AlertCircle } from 'lucide-react';
import { api } from '../services/api';

export default function AdminLogin({ company, onLoginSuccess, onCancel, office = false }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg('');

    try {
      const res = challenge
        ? await api.verifyPortalEmail(challenge.challengeId, code.trim())
        : await api.adminLogin(username, password);
      if (res.requiresEmailVerification) {
        setChallenge(res);
        setCode('');
        setPassword('');
        return;
      }
      localStorage.setItem('erp_session_token', res.token);
      localStorage.setItem('erp_session_user', JSON.stringify(res.user));
      onLoginSuccess(res.user);
    } catch (err) {
      setErrorMsg(err.message || 'Invalid admin credentials');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={office ? 'office-signin fixed inset-0 z-50 flex items-center justify-center p-4' : 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-md'} data-palette={office ? (company?.admin_theme === 'dark' ? 'dark' : 'light') : undefined}>
      <div className="w-full max-w-md bg-steel-900 border border-slate-700/80 rounded-2xl p-8 shadow-2xl relative overflow-hidden">
        {/* Glow corner */}
        {!office && <div className="absolute top-0 right-0 w-32 h-32 bg-brand-orange/10 rounded-full blur-2xl"></div>}

        <div className="text-center mb-8">
          <div className={office ? 'office-signin-mark' : 'w-14 h-14 rounded-2xl bg-gradient-to-tr from-brand-orange to-amber-500 flex items-center justify-center mx-auto mb-4 shadow-lg shadow-brand-orange/30 text-white'}>
            {(company?.login_logo || company?.logo_url) ? <img className="max-h-14" src={company.login_logo || company.logo_url} alt="" /> : <Lock className="w-7 h-7" />}
          </div>
          <h2 className="text-2xl font-black text-white">{company?.login_title || company?.display_name || company?.company_name}</h2>
          <p className="text-xs text-slate-400 mt-1 font-mono uppercase tracking-wider">
            Account sign-in
          </p>
        </div>

        {errorMsg && (
          <div className="mb-6 p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl flex items-center space-x-2 text-rose-300 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs sm:text-sm">
          {challenge ? <div>
            <p className="mb-3 text-slate-300" role="status">Enter the six-digit code sent to {challenge.maskedEmail}. It expires in 10 minutes.</p>
            <label className="block space-y-2 text-slate-300">
              <span>Email verification code</span>
              <input type="text" required autoFocus inputMode="numeric" autoComplete="one-time-code"
                pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-steel-950 p-3 text-white" />
            </label>
            <button type="button" disabled={loading} className="mt-3 text-brand-orange" onClick={() => {
              setChallenge(null);
              setErrorMsg('');
              setCode('');
            }}>Back to sign-in to request a new code</button>
          </div> : <>
          <div>
            <label htmlFor="signin-username" className="block text-xs font-medium text-slate-300 mb-1">
              Username or email
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
              <input
                type="text"
                id="signin-username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-9 pr-4 py-2.5 text-white placeholder-slate-500 focus:outline-none focus:border-brand-orange text-sm font-mono"
              />
            </div>
          </div>

          <div>
            <label htmlFor="signin-password" className="block text-xs font-medium text-slate-300 mb-1">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
              <input
                type="password" autoComplete="current-password"
                id="signin-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-9 pr-4 py-2.5 text-white placeholder-slate-500 focus:outline-none focus:border-brand-orange text-sm font-mono"
              />
            </div>
          </div>
          </>}

          <div className="pt-2 flex items-center justify-between">
            <button
              type="button"
              onClick={onCancel}
              className="text-xs text-slate-400 hover:text-white"
            >
              Cancel & Return
            </button>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center space-x-2 px-6 py-2.5 bg-gradient-to-r from-brand-orange to-amber-500 hover:from-brand-darkOrange hover:to-brand-orange text-white font-bold rounded-xl text-xs sm:text-sm shadow-lg shadow-brand-orange/30 disabled:opacity-50 transition-all"
            >
              <span>{loading ? 'Checking…' : challenge ? 'Verify email' : 'Sign In'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>

        {!office && <div className="mt-8 pt-4 border-t border-slate-800 text-center text-[11px] text-slate-500 flex items-center justify-center space-x-1">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span>PostgreSQL JWT Authenticated Session</span>
        </div>}
      </div>
    </div>
  );
}

