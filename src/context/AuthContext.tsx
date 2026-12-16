import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  apiFetch,
  setMemorySession,
  updateMemoryUser,
  type AuthSessionUser,
} from '../lib/authSession';
import { db, doc, handleDbError, onSnapshot, OperationType } from '../lib/dataClient';
import {
  DEFAULT_SETTINGS,
  type ActiveRole,
  type CompanySettings,
  type PageId,
  type UserProfile,
} from '../types';

interface RegisterParams {
  fullName: string;
  username: string;
  email: string;
  password: string;
}

interface AuthContextValue {
  user: AuthSessionUser | null;
  profile: UserProfile | null;
  authReady: boolean;
  needsAdminSetup: boolean;
  hasEnvBootstrap: boolean;
  companyEmailDomain: string;
  effectiveRole: ActiveRole | 'pending';
  previewRole: ActiveRole | null;
  setPreviewRole: (role: ActiveRole | null) => void;
  settings: CompanySettings;
  setupFirstAdmin: (params: RegisterParams) => Promise<void>;
  signInWithCredentials: (identifier: string, password: string) => Promise<void>;
  registerWithCredentials: (params: RegisterParams) => Promise<void>;
  logout: () => Promise<void>;
  canAccessPage: (page: PageId) => boolean;
  authError: string | null;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const ROLE_PAGES: Record<ActiveRole, PageId[]> = {
  admin: [
    'dashboard',
    'chat',
    'sheq',
    'documents',
    'staff',
    'sites',
    'roster',
    'payroll',
    'billing',
    'expenses_stock',
    'requests',
    'records',
    'audit',
    'settings',
  ],
  controller: ['dashboard', 'chat', 'documents', 'roster', 'sites', 'requests', 'records'],
  hr: ['dashboard', 'chat', 'documents', 'staff', 'expenses_stock', 'requests', 'records'],
  finance: [
    'dashboard',
    'chat',
    'documents',
    'payroll',
    'billing',
    'expenses_stock',
    'requests',
    'records',
    'settings',
  ],
  sheq: [
    'dashboard',
    'chat',
    'sheq',
    'documents',
    'sites',
    'roster',
    'billing',
    'requests',
    'records',
  ],
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthSessionUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [hasEnvBootstrap, setHasEnvBootstrap] = useState(false);
  const [companyEmailDomain, setCompanyEmailDomain] = useState(
    DEFAULT_SETTINGS.companyEmailDomain || 'cliffsecurity.co.zw'
  );
  const [previewRole, setPreviewRole] = useState<ActiveRole | null>(null);
  const [settings, setSettings] = useState<CompanySettings>(DEFAULT_SETTINGS);
  const [authError, setAuthError] = useState<string | null>(null);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const loadAuthStatus = useCallback(async () => {
    try {
      const status = await apiFetch<{
        needsAdminSetup: boolean;
        hasEnvBootstrap: boolean;
        companyEmailDomain: string;
      }>('/api/auth/status');
      setNeedsAdminSetup(Boolean(status.needsAdminSetup));
      setHasEnvBootstrap(Boolean(status.hasEnvBootstrap));
      if (status.companyEmailDomain) {
        setCompanyEmailDomain(status.companyEmailDomain);
      }
    } catch (err) {
      console.error('Failed to check auth status:', err);
    } finally {
      setAuthReady(true);
    }
  }, []);

  useEffect(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  const applySession = useCallback((token: string, userProfile: UserProfile) => {
    setMemorySession(token, userProfile);
    setProfile(userProfile);
    setUser({
      uid: userProfile.uid,
      email: userProfile.email,
      displayName: userProfile.displayName,
      username: userProfile.username,
    });
    setPreviewRole(null);
    setNeedsAdminSetup(false);
  }, []);

  const isActiveUser = Boolean(profile && profile.active && profile.role !== 'pending');
  const actualRole: ActiveRole | 'pending' =
    isActiveUser && profile ? (profile.role as ActiveRole) : 'pending';
  const effectiveRole: ActiveRole | 'pending' =
    actualRole === 'admin' && previewRole ? previewRole : actualRole;

  useEffect(() => {
    if (!authReady || !user || !isActiveUser) return;
    const settingsRef = doc(db, 'settings', 'company');
    const unsub = onSnapshot(
      settingsRef,
      (snap) => {
        if (snap.exists()) {
          const merged = { ...DEFAULT_SETTINGS, ...(snap.data() as Partial<CompanySettings>) };
          setSettings(merged);
          if (merged.companyEmailDomain) {
            setCompanyEmailDomain(merged.companyEmailDomain);
          }
        } else {
          setSettings(DEFAULT_SETTINGS);
        }
      },
      (err) => {
        handleDbError(err, OperationType.GET, 'settings/company');
      }
    );
    return unsub;
  }, [authReady, user, isActiveUser]);

  // Periodically check current session user profile while waiting on pending approval
  useEffect(() => {
    if (!user || isActiveUser) return;
    const id = window.setInterval(async () => {
      try {
        const res = await apiFetch<{ user: UserProfile }>('/api/auth/me');
        if (res.user) {
          updateMemoryUser(res.user);
          setProfile(res.user);
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 5000);
    return () => window.clearInterval(id);
  }, [user, isActiveUser]);

  const setupFirstAdmin = useCallback(
    async (params: RegisterParams) => {
      setAuthError(null);
      try {
        const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/setup-admin', {
          method: 'POST',
          body: JSON.stringify(params),
        });
        applySession(res.token, res.user);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to complete initial setup.';
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [applySession]
  );

  const signInWithCredentials = useCallback(
    async (identifier: string, password: string) => {
      setAuthError(null);
      try {
        const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier, password }),
        });
        applySession(res.token, res.user);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sign-in failed.';
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [applySession]
  );

  const registerWithCredentials = useCallback(
    async (params: RegisterParams) => {
      setAuthError(null);
      try {
        const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify(params),
        });
        applySession(res.token, res.user);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Registration failed.';
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [applySession]
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    }
    setMemorySession(null, null);
    setUser(null);
    setProfile(null);
    setPreviewRole(null);
    setAuthError(null);
    void loadAuthStatus();
  }, [loadAuthStatus]);

  const canAccessPage = useCallback(
    (page: PageId) => {
      if (effectiveRole === 'pending') return false;
      return ROLE_PAGES[effectiveRole].includes(page);
    },
    [effectiveRole]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        needsAdminSetup,
        hasEnvBootstrap,
        companyEmailDomain,
        effectiveRole,
        previewRole,
        setPreviewRole,
        settings,
        setupFirstAdmin,
        signInWithCredentials,
        registerWithCredentials,
        logout,
        canAccessPage,
        authError,
        clearAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
