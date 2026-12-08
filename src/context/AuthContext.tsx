import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, onSnapshot, setDoc } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import { normalizeUsername } from '../lib/geo';
import {
  BOOTSTRAP_ADMIN_EMAIL,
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
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  effectiveRole: ActiveRole | 'pending';
  previewRole: ActiveRole | null;
  setPreviewRole: (role: ActiveRole | null) => void;
  settings: CompanySettings;
  signInWithGoogle: () => Promise<void>;
  signInWithCredentials: (identifier: string, password: string) => Promise<void>;
  registerWithCredentials: (params: RegisterParams) => Promise<void>;
  resetPassword: (identifier: string) => Promise<void>;
  logout: () => Promise<void>;
  canAccessPage: (page: PageId) => boolean;
  authError: string | null;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const ROLE_PAGES: Record<ActiveRole, PageId[]> = {
  admin: [
    'dashboard',
    'clock_in',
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
  controller: ['dashboard', 'clock_in', 'roster', 'sites', 'requests', 'records'],
  hr: ['dashboard', 'clock_in', 'staff', 'expenses_stock', 'requests', 'records'],
  finance: [
    'dashboard',
    'clock_in',
    'payroll',
    'billing',
    'expenses_stock',
    'requests',
    'records',
    'settings',
  ],
  guard: ['clock_in', 'records'],
};

function friendlyAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('auth/operation-not-allowed')) {
    return 'Email/Password sign-in is not yet enabled in Firebase Console. Enable it under Authentication → Sign-in method → Email/Password for project key-epsilon-7lcf1, or sign in with Google.';
  }
  if (
    raw.includes('auth/invalid-credential') ||
    raw.includes('auth/wrong-password') ||
    raw.includes('auth/user-not-found')
  ) {
    return 'Invalid username/email or password. Please check your credentials and try again.';
  }
  if (raw.includes('auth/email-already-in-use')) {
    return 'An account with that company email already exists. Try signing in instead.';
  }
  if (raw.includes('auth/weak-password')) {
    return 'Password must be at least 6 characters long.';
  }
  if (raw.includes('auth/invalid-email')) {
    return 'Please enter a valid company email address or registered username.';
  }
  if (raw.includes('auth/too-many-requests')) {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  return raw;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [previewRole, setPreviewRole] = useState<ActiveRole | null>(null);
  const [settings, setSettings] = useState<CompanySettings>(DEFAULT_SETTINGS);
  const [authError, setAuthError] = useState<string | null>(null);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }

      setUser(fbUser);
      setPreviewRole(null);

      if (!fbUser) {
        setProfile(null);
        setAuthReady(true);
        return;
      }

      const userRef = doc(db, 'users', fbUser.uid);
      try {
        const snap = await getDoc(userRef);
        const isBootstrap =
          fbUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
          fbUser.emailVerified;

        if (!snap.exists()) {
          const now = new Date().toISOString();
          const defaultUsername = normalizeUsername(fbUser.email?.split('@')[0] || 'user');
          const newProfile: UserProfile = {
            uid: fbUser.uid,
            email: (fbUser.email || 'user@cliffsecurity.co.zw').toLowerCase().slice(0, 200),
            username: defaultUsername.length >= 2 ? defaultUsername : '',
            displayName: (fbUser.displayName || fbUser.email?.split('@')[0] || 'User').slice(0, 120),
            role: isBootstrap ? 'admin' : 'pending',
            active: isBootstrap,
            staffId: '',
            staffName: '',
            createdAt: now,
            updatedAt: now,
          };
          await setDoc(userRef, newProfile);
          if (newProfile.username && newProfile.username.length >= 2) {
            try {
              const uRef = doc(db, 'usernames', newProfile.username);
              const uSnap = await getDoc(uRef);
              if (!uSnap.exists()) {
                await setDoc(uRef, {
                  username: newProfile.username,
                  email: newProfile.email,
                  uid: fbUser.uid,
                  updatedAt: now,
                });
              }
            } catch {
              // Ignore username collision during auto-creation
            }
          }
          setProfile(newProfile);
        } else {
          const data = snap.data() as UserProfile;
          if (isBootstrap && (data.role !== 'admin' || !data.active)) {
            const updated: UserProfile = {
              ...data,
              role: 'admin',
              active: true,
              updatedAt: new Date().toISOString(),
            };
            await setDoc(userRef, updated);
            setProfile(updated);
          } else {
            setProfile(data);
          }
        }

        unsubProfile = onSnapshot(
          userRef,
          (docSnap) => {
            if (docSnap.exists()) {
              setProfile(docSnap.data() as UserProfile);
            }
          },
          (err) => {
            handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
          }
        );
      } catch (err) {
        console.error('Auth profile error:', err);
        setAuthError(err instanceof Error ? err.message : 'Unable to load user profile.');
      } finally {
        setAuthReady(true);
      }
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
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
          setSettings({ ...DEFAULT_SETTINGS, ...(snap.data() as Partial<CompanySettings>) });
        } else {
          setSettings(DEFAULT_SETTINGS);
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, 'settings/company');
      }
    );
    return unsub;
  }, [authReady, user, isActiveUser]);

  /** Resolve username or email into a concrete company email address */
  const resolveLoginEmail = useCallback(async (identifier: string): Promise<string> => {
    const trimmed = identifier.trim().toLowerCase();
    if (!trimmed) throw new Error('Enter your username or company email.');
    if (trimmed.includes('@')) return trimmed;

    const clean = normalizeUsername(trimmed);
    if (clean.length < 2) {
      throw new Error('Username must be at least 2 characters.');
    }
    try {
      const snap = await getDoc(doc(db, 'usernames', clean));
      if (snap.exists()) {
        const data = snap.data() as { email?: string };
        if (data.email) return data.email.toLowerCase();
      }
    } catch {
      // Fallback to company domain below
    }
    const domain = (DEFAULT_SETTINGS.companyEmailDomain || 'cliffsecurity.co.zw').replace(/^@/, '');
    return `${clean}@${domain}`;
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(friendlyAuthError(err));
      }
    }
  }, []);

  const signInWithCredentials = useCallback(
    async (identifier: string, password: string) => {
      setAuthError(null);
      try {
        const email = await resolveLoginEmail(identifier);
        await signInWithEmailAndPassword(auth, email, password);
      } catch (err) {
        const msg = friendlyAuthError(err);
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [resolveLoginEmail]
  );

  const registerWithCredentials = useCallback(async (params: RegisterParams) => {
    setAuthError(null);
    const cleanUser = normalizeUsername(params.username);
    const cleanEmail = params.email.trim().toLowerCase();
    const cleanName = params.fullName.trim().slice(0, 120);

    if (cleanUser.length < 2) {
      const msg = 'Username must be at least 2 letters or numbers.';
      setAuthError(msg);
      throw new Error(msg);
    }
    if (!cleanEmail.includes('@')) {
      const msg = 'Please enter a valid company email address.';
      setAuthError(msg);
      throw new Error(msg);
    }

    try {
      // Check username availability first
      const uRef = doc(db, 'usernames', cleanUser);
      const existingU = await getDoc(uRef);
      if (existingU.exists()) {
        const msg = `Username "${cleanUser}" is already taken. Choose another.`;
        setAuthError(msg);
        throw new Error(msg);
      }

      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
      await updateProfile(cred.user, { displayName: cleanName });

      const now = new Date().toISOString();
      const newProfile: UserProfile = {
        uid: cred.user.uid,
        email: cleanEmail.slice(0, 200),
        username: cleanUser,
        displayName: cleanName,
        role: 'pending',
        active: false,
        staffId: '',
        staffName: '',
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(doc(db, 'users', cred.user.uid), newProfile);
      await setDoc(uRef, {
        username: cleanUser,
        email: cleanEmail.slice(0, 200),
        uid: cred.user.uid,
        updatedAt: now,
      });

      try {
        await sendEmailVerification(cred.user);
      } catch {
        // Non-fatal if verification email rate-limited
      }
      setProfile(newProfile);
    } catch (err) {
      const msg = friendlyAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const resetPassword = useCallback(
    async (identifier: string) => {
      setAuthError(null);
      try {
        const email = await resolveLoginEmail(identifier);
        await sendPasswordResetEmail(auth, email);
      } catch (err) {
        const msg = friendlyAuthError(err);
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [resolveLoginEmail]
  );

  const logout = useCallback(async () => {
    setPreviewRole(null);
    await signOut(auth);
  }, []);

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
        effectiveRole,
        previewRole,
        setPreviewRole,
        settings,
        signInWithGoogle,
        signInWithCredentials,
        registerWithCredentials,
        resetPassword,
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
