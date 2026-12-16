import { apiFetch } from './authSession';
import {
  DEMO_TEAM_TEMPLATES,
  getDemoEmail,
  type DemoAccountTemplate,
} from './demoCatalog';
import type { ActiveRole } from '../types';

export { DEMO_TEAM_TEMPLATES, getDemoEmail, type DemoAccountTemplate };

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
  status: 'created' | 'synced' | 'error';
  message?: string;
}

export async function provisionDemoTeamOnServer(
  accounts: Array<{
    displayName: string;
    username: string;
    email: string;
    password: string;
    role: ActiveRole;
    label: string;
    staffId?: string;
    staffName?: string;
  }>
): Promise<ProvisionResult[]> {
  const res = await apiFetch<{ results: ProvisionResult[] }>('/api/admin/provision-demo', {
    method: 'POST',
    body: JSON.stringify({ accounts }),
  });
  return res.results;
}
