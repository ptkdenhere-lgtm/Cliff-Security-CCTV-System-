import React, { useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Clock, Eye, EyeOff, LogOut, MapPin } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { BrandLogo } from '../components/BrandLogo';
import { DEMO_GUARD_TEMPLATE, DEMO_TEAM_TEMPLATES, getDemoEmail } from '../lib/demoAccounts';
import { DEFAULT_SETTINGS } from '../types';

export function LoginPage() {
  const {
    signInWithGoogle,
    signInWithCredentials,
    registerWithCredentials,
    resetPassword,
    authError,
    clearAuthError,
  } = useAuth();

  const [mode, setMode] = useState<'signin' | 'register' | 'reset'>('signin');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [companyEmail, setCompanyEmail] = useState('');
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showDemoGuide, setShowDemoGuide] = useState(false);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  const defaultDomain = DEFAULT_SETTINGS.companyEmailDomain || 'cliffsecurity.co.zw';

  const switchMode = (next: 'signin' | 'register' | 'reset') => {
    setMode(next);
    setInfoMessage(null);
    clearAuthError();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setInfoMessage(null);
    setLoading(true);
    try {
      if (mode === 'signin') {
        await signInWithCredentials(identifier, password);
      } else if (mode === 'register') {
        await registerWithCredentials({
          fullName,
          username,
          email: companyEmail,
          password,
        });
      } else {
        await resetPassword(identifier);
        setInfoMessage('Password reset email sent. Check your company inbox.');
      }
    } catch {
      // Error surfaced via authError
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setInfoMessage(null);
    setLoading(true);
    try {
      await signInWithGoogle();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      <div className="lg:w-5/12 bg-navy-900 text-white p-8 lg:p-14 flex flex-col justify-between">
        <div className="flex items-center gap-3">
          <BrandLogo size="md" className="border-white/20" />
          <span className="font-display font-semibold text-base tracking-tight">
            Cliff Security Management
          </span>
        </div>

        <div className="my-10 lg:my-0 max-w-md space-y-4">
          <h1 className="text-3xl lg:text-4xl font-bold tracking-tight leading-tight text-white">
            Operations, GPS attendance, and payroll built for Zimbabwe.
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Sign in with your username or company email (
            <span className="font-mono text-slate-200">@{defaultDomain}</span>) to manage sites,
            Harare pool rosters, guard GPS clock-ins, dual-currency USD &amp; ZiG payroll, client
            invoicing, stock, and audit trails.
          </p>
          <div className="pt-2 flex items-center gap-2 text-xs text-slate-300">
            <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
            <span>Guards can log in on their phone to clock in with live GPS location.</span>
          </div>
        </div>

        <p className="text-xs text-slate-400">Cliff Security (Pvt) Ltd · Harare, Zimbabwe</p>
      </div>

      <div className="flex-1 flex items-center justify-center p-6 lg:p-14">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-8">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md mb-6">
            <button
              type="button"
              onClick={() => switchMode('signin')}
              className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                mode === 'signin'
                  ? 'bg-white text-navy-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-white text-navy-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create account
            </button>
          </div>

          <div className="mb-5">
            <h2 className="text-xl font-semibold text-navy-900">
              {mode === 'signin'
                ? 'Welcome back'
                : mode === 'register'
                ? 'Register staff or guard account'
                : 'Reset password'}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {mode === 'signin'
                ? 'Enter your username (e.g. tmoyo) or company email address.'
                : mode === 'register'
                ? `Link your username to your company email (e.g. name@${defaultDomain}).`
                : 'Enter your username or company email to receive a reset link.'}
            </p>
          </div>

          {authError && (
            <div className="mb-4 p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
              {authError}
            </div>
          )}

          {infoMessage && (
            <div className="mb-4 p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              {infoMessage}
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Full name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Tinashe Moyo"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-navy-900/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={60}
                    value={username}
                    onChange={(e) => {
                      const val = e.target.value;
                      setUsername(val);
                      if (!companyEmail || companyEmail.endsWith(`@${defaultDomain}`)) {
                        const clean = val.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
                        if (clean) setCompanyEmail(`${clean}@${defaultDomain}`);
                      }
                    }}
                    placeholder="tmoyo or cs0101"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-navy-900/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Company email
                  </label>
                  <input
                    type="email"
                    required
                    maxLength={200}
                    value={companyEmail}
                    onChange={(e) => setCompanyEmail(e.target.value)}
                    placeholder={`tmoyo@${defaultDomain}`}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-navy-900/20"
                  />
                </div>
              </>
            )}

            {(mode === 'signin' || mode === 'reset') && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Username or company email
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={`tmoyo or tmoyo@${defaultDomain}`}
                  autoComplete="username"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-navy-900/20"
                />
              </div>
            )}

            {(mode === 'signin' || mode === 'register') && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-700">Password</label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => switchMode('reset')}
                      className="text-[11px] font-medium text-navy-900 hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    ref={passwordInputRef}
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    placeholder="Minimum 6 characters"
                    className="w-full px-3 py-2 pr-10 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-navy-900/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full px-4 py-2.5 bg-navy-900 hover:bg-navy-800 disabled:opacity-60 text-white text-sm font-medium rounded-md transition-colors cursor-pointer"
            >
              {loading
                ? 'Please wait...'
                : mode === 'signin'
                ? 'Sign in'
                : mode === 'register'
                ? 'Create account'
                : 'Send reset link'}
            </button>

            {mode === 'reset' && (
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="w-full text-xs text-slate-600 hover:text-navy-900 py-1 cursor-pointer"
              >
                Back to sign in
              </button>
            )}
          </form>

          <div className="my-5 flex items-center gap-3">
            <div className="flex-1 h-px bg-slate-200" />
            <span className="text-[11px] text-slate-400">or</span>
            <div className="flex-1 h-px bg-slate-200" />
          </div>

          <button
            type="button"
            onClick={() => void handleGoogle()}
            disabled={loading}
            className="w-full flex items-center justify-center gap-2.5 px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-60 text-slate-800 text-sm font-medium rounded-md transition-colors cursor-pointer"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.24-.92 2.29-1.97 2.99v2.48h3.19c1.86-1.72 2.94-4.25 2.94-7.24 0-.4-.04-.78-.25-1.15z"
              />
              <path
                fill="currentColor"
                d="M12.17 22c2.66 0 4.89-.88 6.52-2.39l-3.19-2.48c-.88.59-2.01.94-3.33.94-2.56 0-4.73-1.73-5.51-4.05H3.37v2.55C4.99 19.79 8.32 22 12.17 22z"
              />
              <path
                fill="currentColor"
                d="M6.66 14.02A5.99 5.99 0 0 1 6.35 12c0-.7.12-1.39.31-2.02V7.43H3.37A9.99 9.99 0 0 0 2.17 12c0 1.61.39 3.14 1.2 4.57l3.29-2.55z"
              />
              <path
                fill="currentColor"
                d="M12.17 5.93c1.45 0 2.75.5 3.77 1.48l2.83-2.83C17.05 2.98 14.82 2 12.17 2 8.32 2 4.99 4.21 3.37 7.43l3.29 2.55c.78-2.32 2.95-4.05 5.51-4.05z"
              />
            </svg>
            Continue with Google
          </button>

          <div className="mt-5 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowDemoGuide((prev) => !prev)}
              className="w-full flex items-center justify-between text-xs font-medium text-navy-900 hover:text-navy-800 cursor-pointer"
            >
              <span>Demo team logins &amp; role restrictions</span>
              {showDemoGuide ? (
                <ChevronUp className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {showDemoGuide && (
              <div className="mt-3 space-y-2">
                {[...DEMO_TEAM_TEMPLATES, DEMO_GUARD_TEMPLATE].map((tpl) => {
                  const demoEmail = getDemoEmail(tpl.username, defaultDomain);
                  return (
                    <div
                      key={tpl.role}
                      className="p-2.5 rounded-md border border-slate-200 bg-slate-50/70 text-[11px] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-semibold text-navy-900">{tpl.label}</span>
                          <span className="text-slate-400 mx-1.5">·</span>
                          <span className="font-mono text-slate-700">{tpl.username}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            switchMode('signin');
                            setIdentifier(tpl.username);
                            setTimeout(() => passwordInputRef.current?.focus(), 0);
                          }}
                          className="text-[11px] font-medium text-navy-900 hover:underline shrink-0 cursor-pointer"
                        >
                          Use
                        </button>
                      </div>
                      <p className="font-mono text-[10px] text-slate-500 truncate">{demoEmail}</p>
                      <p className="text-slate-600 leading-snug">{tpl.allowedSummary}</p>
                    </div>
                  );
                })}
                <p className="text-[10px] text-slate-500 leading-relaxed pt-1">
                  Admins create and generate temporary passwords for these accounts under{' '}
                  <strong>Users &amp; Settings → User accounts</strong>. Passwords are never
                  embedded in public code.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PendingApprovalPage() {
  const { profile, logout } = useAuth();

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-8">
        <div className="flex items-center gap-3 mb-6">
          <BrandLogo size="sm" />
          <span className="font-display font-semibold text-sm text-navy-900">
            Cliff Security Management
          </span>
        </div>
        <div className="flex items-center gap-2 text-amber-700 text-sm font-medium mb-2">
          <Clock className="w-4 h-4" />
          <span>Access pending approval</span>
        </div>
        <h1 className="text-xl font-semibold text-slate-900">Waiting for role assignment</h1>
        <p className="text-sm text-slate-600 mt-2 leading-relaxed">
          Your account (
          {profile?.username && (
            <>
              <span className="font-mono text-xs text-slate-800">{profile.username}</span> ·{' '}
            </>
          )}
          <span className="font-mono text-xs text-slate-800">{profile?.email}</span>) is created,
          but an Administrator must activate it, assign your role (Guard, Controller, HR, Finance,
          or Admin), and link your staff record under Users &amp; Settings.
        </p>
        <div className="mt-6 pt-4 border-t border-slate-100 flex justify-end">
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
