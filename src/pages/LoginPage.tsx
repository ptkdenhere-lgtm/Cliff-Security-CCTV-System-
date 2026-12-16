import React, { useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Clock, Copy, Eye, EyeOff, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { BrandLogo } from '../components/BrandLogo';
import { DEMO_TEAM_TEMPLATES, getDemoEmail } from '../lib/demoAccounts';
import { BOOTSTRAP_ADMIN_EMAIL } from '../types';

export function LoginPage() {
  const {
    needsAdminSetup,
    companyEmailDomain,
    setupFirstAdmin,
    signInWithCredentials,
    registerWithCredentials,
    authError,
    clearAuthError,
  } = useAuth();

  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [fullName, setFullName] = useState(needsAdminSetup ? 'Administrator' : '');
  const [username, setUsername] = useState(needsAdminSetup ? 'admin' : '');
  const [companyEmail, setCompanyEmail] = useState(
    needsAdminSetup ? BOOTSTRAP_ADMIN_EMAIL : ''
  );
  const [loading, setLoading] = useState(false);
  const [showDemoGuide, setShowDemoGuide] = useState(true);
  const [copiedRole, setCopiedRole] = useState<string | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  const defaultDomain = companyEmailDomain || 'cliffsecurity.co.zw';

  const switchMode = (next: 'signin' | 'register') => {
    setMode(next);
    clearAuthError();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      if (needsAdminSetup) {
        await setupFirstAdmin({
          fullName,
          username,
          email: companyEmail,
          password,
        });
      } else if (mode === 'signin') {
        await signInWithCredentials(identifier, password);
      } else {
        await registerWithCredentials({
          fullName,
          username,
          email: companyEmail,
          password,
        });
      }
    } catch {
      // Surfaced via authError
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
            Operations, deployment, and payroll built for Zimbabwe.
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Sign in with your username or company email (
            <span className="font-mono text-slate-200">@{defaultDomain}</span>) and password to
            manage sites, Harare pool rosters, Controller OB &amp; deployment sheets, dual-currency
            USD &amp; ZiG payroll, client invoicing, stock, and audit trails.
          </p>
        </div>

        <p className="text-xs text-slate-400">Cliff Security (Pvt) Ltd · Harare, Zimbabwe</p>
      </div>

      <div className="flex-1 flex items-center justify-center p-6 lg:p-14">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-8">
          {needsAdminSetup ? (
            <>
              <div className="flex items-center gap-2 text-navy-900 mb-2">
                <ShieldCheck className="w-5 h-5" />
                <span className="text-xs font-semibold uppercase tracking-wide">
                  First-run setup
                </span>
              </div>
              <div className="mb-5">
                <h2 className="text-xl font-semibold text-navy-900">
                  Create Administrator login
                </h2>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Set your initial Admin username and password. Once created, you can generate demo
                  and staff logins for Controller, HR, Finance, and SHEQ inside Users &amp;
                  Settings.
                </p>
              </div>
            </>
          ) : (
            <>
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
                  {mode === 'signin' ? 'Welcome back' : 'Register office team account'}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  {mode === 'signin'
                    ? 'Enter your username (e.g. controller.demo) or company email and password.'
                    : `Link your username to your company email (e.g. name@${defaultDomain}).`}
                </p>
              </div>
            </>
          )}

          {authError && (
            <div className="mb-4 p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
              {authError}
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
            {(needsAdminSetup || mode === 'register') && (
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
                    placeholder={needsAdminSetup ? 'admin' : 'tmoyo or cs0101'}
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

            {!needsAdminSetup && mode === 'signin' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Username or company email
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={`admin or tmoyo@${defaultDomain}`}
                  autoComplete="username"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-navy-900/20"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {needsAdminSetup ? 'Choose Admin password' : 'Password'}
              </label>
              <div className="relative">
                <input
                  ref={passwordInputRef}
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={
                    needsAdminSetup || mode === 'register' ? 'new-password' : 'current-password'
                  }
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
              {!needsAdminSetup && mode === 'signin' && (
                <p className="text-[11px] text-slate-400 mt-1">
                  Forgot your password? Ask an Administrator to reset it in Users &amp; Settings.
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full px-4 py-2.5 bg-navy-900 hover:bg-navy-800 disabled:opacity-60 text-white text-sm font-medium rounded-md transition-colors cursor-pointer"
            >
              {loading
                ? 'Please wait...'
                : needsAdminSetup
                ? 'Claim Administrator account'
                : mode === 'signin'
                ? 'Sign in'
                : 'Create account'}
            </button>
          </form>

          {!needsAdminSetup && (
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
                  {DEMO_TEAM_TEMPLATES.map((tpl) => {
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
                            <span className="font-mono text-slate-800">{tpl.username}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(
                                    `${tpl.label} Login\nUsername: ${tpl.username}\nEmail: ${demoEmail}\nPassword: ${tpl.defaultDemoPassword}`
                                  );
                                  setCopiedRole(tpl.role);
                                  setTimeout(() => setCopiedRole(null), 1500);
                                } catch {
                                  // ignore clipboard refusal
                                }
                              }}
                              className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-navy-900 cursor-pointer"
                              title={`Copy ${tpl.label} login & password`}
                            >
                              {copiedRole === tpl.role ? (
                                <Check className="w-3 h-3 text-emerald-700" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              Copy
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                switchMode('signin');
                                setIdentifier(tpl.username);
                                setPassword(tpl.defaultDemoPassword);
                                setTimeout(() => passwordInputRef.current?.focus(), 0);
                              }}
                              className="px-2 py-0.5 rounded bg-navy-900 text-white text-[11px] font-medium hover:bg-navy-800 cursor-pointer"
                            >
                              Use
                            </button>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[10px] font-mono">
                          <span className="text-slate-500 truncate">{demoEmail}</span>
                          <span className="text-slate-800">
                            Pass: <strong className="select-all">{tpl.defaultDemoPassword}</strong>
                          </span>
                        </div>
                        <p className="text-slate-600 leading-snug">{tpl.allowedSummary}</p>
                      </div>
                    );
                  })}
                  <p className="text-[10px] text-slate-500 leading-relaxed pt-1">
                    Click <strong>Use</strong> on any role to fill its login &amp; password. Admins
                    can reset or disable demo accounts under{' '}
                    <strong>Users &amp; Settings → User accounts</strong>.
                  </p>
                </div>
              )}
            </div>
          )}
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
          but an Administrator must activate it, assign your role (Controller, HR, Finance,
          SHEQ, or Admin), and link your staff record under Users &amp; Settings.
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
