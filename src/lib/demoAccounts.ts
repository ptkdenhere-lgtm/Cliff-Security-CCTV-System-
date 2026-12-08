import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { db } from '../firebase';
import { normalizeUsername } from './geo';
import type { ActiveRole, UserProfile } from '../types';

export interface DemoAccountTemplate {
  role: ActiveRole;
  label: string;
  username: string;
  displayName: string;
  defaultStaffId?: string;
  allowedSummary: string;
  restrictedSummary: string;
}

export const DEMO_TEAM_TEMPLATES: DemoAccountTemplate[] = [
  {
    role: 'admin',
    label: 'Admin',
    username: 'admin.demo',
    displayName: 'Demo Administrator',
    allowedSummary: 'Full access to all modules, Audit Trail, and Users & Settings.',
    restrictedSummary: 'None (unrestricted system owner role).',
  },
  {
    role: 'controller',
    label: 'Controller',
    username: 'controller.demo',
    displayName: 'Demo Operations Controller',
    allowedSummary: 'Dashboard (ops only), GPS Clock-In, Roster, Sites & Transfers, Requests (submit), Daily Records.',
    restrictedSummary: 'No Payroll, Billing/Quotes, Expenses, Stock, Staff register/pay, Audit, or Settings.',
  },
  {
    role: 'hr',
    label: 'HR',
    username: 'hr.demo',
    displayName: 'Demo HR Officer',
    allowedSummary: 'Dashboard (ops only), GPS Clock-In, Staff Register, Stock & Issuances, Requests (submit), Daily Records.',
    restrictedSummary: 'No Sites, Roster, Payroll, Billing/Quotes, Expenses, Audit, or Settings.',
  },
  {
    role: 'finance',
    label: 'Finance',
    username: 'finance.demo',
    displayName: 'Demo Finance Officer',
    allowedSummary: 'Dashboard (financials), GPS Clock-In, Payroll, Billing & Quotes, Expenses, Requests (approve/decline), Daily Records, Settings (rates only).',
    restrictedSummary: 'No Staff register, Sites, Roster, Stock, Audit Trail, or User Management.',
  },
];

export const DEMO_GUARD_TEMPLATE: DemoAccountTemplate = {
  role: 'guard',
  label: 'Guard',
  username: 'guard.demo',
  displayName: 'Tinashe Moyo (Demo Guard)',
  defaultStaffId: 'stf_001',
  allowedSummary: 'GPS Clock-In / Clock-Out and own Daily Records only.',
  restrictedSummary: 'Cannot access Dashboard, Staff, Sites, Roster, Payroll, Billing, Expenses, Stock, Requests, Audit, or Settings.',
};

export function getDemoEmail(username: string, domain?: string): string {
  const cleanDomain = (domain || 'cliffsecurity.co.zw').trim().toLowerCase().replace(/^@/, '') || 'cliffsecurity.co.zw';
  return `${normalizeUsername(username)}@${cleanDomain}`;
}

/** Generate a readable cryptographically random temporary password (no ambiguous chars) */
export function generateTempPassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$%&*!';
  const all = upper + lower + digits + symbols;

  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);

  const chars: string[] = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];
  for (let i = 4; i < length; i++) {
    chars.push(all[bytes[i] % all.length]);
  }
  // Fisher-Yates shuffle using fresh random bytes
  const shuf = new Uint32Array(chars.length);
  crypto.getRandomValues(shuf);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = shuf[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export interface ProvisionResult {
  role: ActiveRole;
  label: string;
  username: string;
  email: string;
  displayName: string;
  password: string;
  status: 'created' | 'synced' | 'exists_other_password' | 'error';
  message?: string;
}

/**
 * Creates a Firebase Auth Email/Password user using a temporary secondary Firebase app
 * so the currently signed-in Administrator stays logged in, then writes users/{uid}
 * and usernames/{username} in Firestore using the Admin's authenticated session.
 */
export async function provisionAccountAsAdmin(params: {
  displayName: string;
  username: string;
  email: string;
  password: string;
  role: ActiveRole;
  label: string;
  staffId?: string;
  staffName?: string;
}): Promise<ProvisionResult> {
  const cleanUser = normalizeUsername(params.username);
  const cleanEmail = params.email.trim().toLowerCase().slice(0, 200);
  const cleanName = params.displayName.trim().slice(0, 120);

  if (cleanUser.length < 2) {
    return {
      role: params.role,
      label: params.label,
      username: cleanUser,
      email: cleanEmail,
      displayName: cleanName,
      password: params.password,
      status: 'error',
      message: 'Username must be at least 2 letters or numbers.',
    };
  }
  if (params.password.length < 6) {
    return {
      role: params.role,
      label: params.label,
      username: cleanUser,
      email: cleanEmail,
      displayName: cleanName,
      password: params.password,
      status: 'error',
      message: 'Password must be at least 6 characters.',
    };
  }

  const appName = `cliff-provisioner-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const secondaryApp = initializeApp(firebaseConfig, appName);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    let targetUid = '';
    let resultStatus: 'created' | 'synced' = 'created';

    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, params.password);
      await updateProfile(cred.user, { displayName: cleanName });
      targetUid = cred.user.uid;
      resultStatus = 'created';
    } catch (authErr) {
      const raw = authErr instanceof Error ? authErr.message : String(authErr);
      if (raw.includes('auth/operation-not-allowed')) {
        return {
          role: params.role,
          label: params.label,
          username: cleanUser,
          email: cleanEmail,
          displayName: cleanName,
          password: params.password,
          status: 'error',
          message: 'auth/operation-not-allowed',
        };
      }
      if (raw.includes('auth/email-already-in-use')) {
        try {
          const existingCred = await signInWithEmailAndPassword(
            secondaryAuth,
            cleanEmail,
            params.password
          );
          targetUid = existingCred.user.uid;
          resultStatus = 'synced';
        } catch {
          return {
            role: params.role,
            label: params.label,
            username: cleanUser,
            email: cleanEmail,
            displayName: cleanName,
            password: '',
            status: 'exists_other_password',
            message: 'Account already exists in Firebase Auth with a different password.',
          };
        }
      } else {
        return {
          role: params.role,
          label: params.label,
          username: cleanUser,
          email: cleanEmail,
          displayName: cleanName,
          password: params.password,
          status: 'error',
          message: raw,
        };
      }
    }

    const now = new Date().toISOString();
    const userRef = doc(db, 'users', targetUid);
    const existingSnap = await getDoc(userRef);

    if (existingSnap.exists()) {
      await updateDoc(userRef, {
        displayName: cleanName,
        username: cleanUser,
        role: params.role,
        active: true,
        staffId: params.staffId || '',
        staffName: params.staffName || '',
        updatedAt: now,
      });
    } else {
      const profileDoc: UserProfile = {
        uid: targetUid,
        email: cleanEmail,
        username: cleanUser,
        displayName: cleanName,
        role: params.role,
        active: true,
        staffId: params.staffId || '',
        staffName: params.staffName || '',
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(userRef, profileDoc);
    }

    await setDoc(doc(db, 'usernames', cleanUser), {
      username: cleanUser,
      email: cleanEmail,
      uid: targetUid,
      updatedAt: now,
    });

    return {
      role: params.role,
      label: params.label,
      username: cleanUser,
      email: cleanEmail,
      displayName: cleanName,
      password: params.password,
      status: resultStatus,
    };
  } finally {
    try {
      await signOut(secondaryAuth);
    } catch {
      // Ignore secondary signout errors
    }
    try {
      await deleteApp(secondaryApp);
    } catch {
      // Ignore cleanup errors
    }
  }
}
