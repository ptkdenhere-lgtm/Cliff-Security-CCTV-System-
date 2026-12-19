import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { buildDefaultSites } from './src/lib/defaultSites.ts';
import { buildDefaultFolders } from './src/lib/defaultFolders.ts';
import { DEMO_TEAM_TEMPLATES, getDemoEmail } from './src/lib/demoCatalog.ts';

type ActiveRole = 'admin' | 'controller' | 'hr' | 'finance' | 'sheq';
type UserRole = ActiveRole | 'pending';

interface AuthUserRecord {
  uid: string;
  email: string;
  username: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  staffId: string;
  staffName: string;
  createdAt: string;
  updatedAt: string;
}

interface AuthedRequest extends Request {
  authUser?: AuthUserRecord;
  authTokenHash?: string;
}

const PORT = Number(process.env.PORT) || 3000;
const BOOTSTRAP_ADMIN_EMAIL = 'ptkdenhere@gmail.com';
const DEFAULT_DOMAIN = 'cliffsecurity.co.zw';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_USERNAME_RE = /^[a-z0-9._-]{2,60}$/;

const ALLOWED_COLLECTIONS = new Set([
  'settings',
  'staff',
  'sites',
  'transfers',
  'roster',
  'payrollRuns',
  'payrollEntries',
  'invoices',
  'payments',
  'expenses',
  'stockItems',
  'stockIssuances',
  'moneyRequests',
  'auditLogs',
  'bizLeads',
  'tenders',
  'sheqEvents',
  'clientFeedback',
  'sheqOpsLogs',
  'docFolders',
  'documents',
  'deploymentSheets',
  'occurrenceBook',
]);

// Ensure persistent SQLite database directory exists (supports AWS EBS / EFS mount via DATA_DIR or SQLITE_PATH)
const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const sqlitePath = process.env.SQLITE_PATH
  ? path.resolve(process.env.SQLITE_PATH)
  : path.join(dataDir, 'cliff_security.sqlite');
fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });
const sqlite = new DatabaseSync(sqlitePath);
sqlite.exec('PRAGMA journal_mode = WAL;');
sqlite.exec('PRAGMA synchronous = NORMAL;');
sqlite.exec('PRAGMA busy_timeout = 5000;');
sqlite.exec('PRAGMA foreign_keys = ON;');

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS users (
    uid TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    username TEXT UNIQUE,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 0,
    staff_id TEXT NOT NULL DEFAULT '',
    staff_name TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    uid TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS records (
    collection TEXT NOT NULL,
    id TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (collection, id)
  );

  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS document_files (
    file_id TEXT PRIMARY KEY,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    content BLOB NOT NULL,
    uploaded_by_uid TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    sender_uid TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    sender_role TEXT NOT NULL,
    recipient_uid TEXT NOT NULL DEFAULT '',
    recipient_name TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'text',
    reply_to_id TEXT NOT NULL DEFAULT '',
    reply_to_sender_name TEXT NOT NULL DEFAULT '',
    reply_to_excerpt TEXT NOT NULL DEFAULT '',
    reserved_by_uids TEXT NOT NULL DEFAULT '[]',
    is_team_reserved INTEGER NOT NULL DEFAULT 0,
    reserved_note TEXT NOT NULL DEFAULT '',
    scheduled_for TEXT NOT NULL DEFAULT '',
    delivery_status TEXT NOT NULL DEFAULT 'sent',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chat_notifications (
    id TEXT PRIMARY KEY,
    recipient_uid TEXT NOT NULL,
    sender_uid TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    sender_role TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    channel_label TEXT NOT NULL,
    message_id TEXT NOT NULL,
    excerpt TEXT NOT NULL,
    kind TEXT NOT NULL,
    read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_records_collection ON records(collection);
  CREATE INDEX IF NOT EXISTS idx_chat_messages_channel ON chat_messages(channel_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_chat_notifications_recipient ON chat_notifications(recipient_uid, read, created_at);
`);

function ensureDefaultSitesPopulated() {
  const already = sqlite
    .prepare("SELECT value FROM meta WHERE key = 'sites_seeded'")
    .get() as { value?: string } | undefined;
  if (already?.value === '1') return;

  const existingCount = sqlite
    .prepare("SELECT COUNT(*) as cnt FROM records WHERE collection = 'sites'")
    .get() as { cnt?: number } | undefined;

  sqlite.exec('BEGIN IMMEDIATE;');
  try {
    if (Number(existingCount?.cnt || 0) === 0) {
      const now = new Date().toISOString();
      const sites = buildDefaultSites(now);
      const insertStmt = sqlite.prepare(
        "INSERT OR IGNORE INTO records (collection, id, data, updated_at) VALUES ('sites', ?, ?, ?)"
      );
      for (const site of sites) {
        const { id, ...rest } = site;
        insertStmt.run(id, JSON.stringify(rest), now);
      }
    }
    sqlite
      .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('sites_seeded', '1')")
      .run();
    sqlite.exec('COMMIT;');
  } catch (err) {
    sqlite.exec('ROLLBACK;');
    console.error('Failed to populate default sites:', err);
  }
}

ensureDefaultSitesPopulated();

function ensureDefaultFoldersPopulated() {
  const already = sqlite
    .prepare("SELECT value FROM meta WHERE key = 'doc_folders_seeded'")
    .get() as { value?: string } | undefined;
  if (already?.value === '1') return;

  const existingCount = sqlite
    .prepare("SELECT COUNT(*) as cnt FROM records WHERE collection = 'docFolders'")
    .get() as { cnt?: number } | undefined;

  sqlite.exec('BEGIN IMMEDIATE;');
  try {
    if (Number(existingCount?.cnt || 0) === 0) {
      const now = new Date().toISOString();
      const folders = buildDefaultFolders(now);
      const insertStmt = sqlite.prepare(
        "INSERT OR IGNORE INTO records (collection, id, data, updated_at) VALUES ('docFolders', ?, ?, ?)"
      );
      for (const folder of folders) {
        const { id, ...rest } = folder;
        insertStmt.run(id, JSON.stringify(rest), now);
      }
    }
    sqlite
      .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('doc_folders_seeded', '1')")
      .run();
    sqlite.exec('COMMIT;');
  } catch (err) {
    sqlite.exec('ROLLBACK;');
    console.error('Failed to populate default document folders:', err);
  }
}

ensureDefaultFoldersPopulated();

function normalizeUsername(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 60);
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  const expected = Buffer.from(hexHash, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function safeCompareSecret(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function makeUid(prefix = 'usr'): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function mapUserRow(row: Record<string, unknown>): AuthUserRecord {
  return {
    uid: String(row.uid),
    email: String(row.email),
    username: String(row.username || ''),
    displayName: String(row.display_name),
    role: String(row.role) as UserRole,
    active: Number(row.active) === 1,
    staffId: String(row.staff_id || ''),
    staffName: String(row.staff_name || ''),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function getEnvAdminPasscode(): string {
  return (process.env.ADMIN_BOOTSTRAP_PASSCODE || '').trim();
}

function hasActiveAdmin(): boolean {
  const row = sqlite
    .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin' AND active = 1")
    .get() as { cnt: number };
  return Number(row?.cnt || 0) > 0;
}

function getCompanySettings(): { companyName: string; companyEmailDomain: string } {
  const row = sqlite
    .prepare("SELECT data FROM records WHERE collection = 'settings' AND id = 'company'")
    .get() as { data?: string } | undefined;
  if (row?.data) {
    try {
      const parsed = JSON.parse(row.data) as Record<string, unknown>;
      return {
        companyName: String(parsed.companyName || 'Cliff Security (Pvt) Ltd'),
        companyEmailDomain:
          String(parsed.companyEmailDomain || DEFAULT_DOMAIN)
            .trim()
            .toLowerCase()
            .replace(/^@/, '') || DEFAULT_DOMAIN,
      };
    } catch {
      // fall through
    }
  }
  return {
    companyName: 'Cliff Security (Pvt) Ltd',
    companyEmailDomain: DEFAULT_DOMAIN,
  };
}

function ensureDemoAccountsSeeded() {
  // Always clean up any legacy guard login authorization on startup
  try {
    sqlite.exec(`
      DELETE FROM sessions WHERE uid IN (SELECT uid FROM users WHERE role = 'guard' OR LOWER(username) = 'guard.demo');
      DELETE FROM users WHERE LOWER(username) = 'guard.demo';
      UPDATE users SET role = 'pending', active = 0 WHERE role = 'guard';
    `);
  } catch (err) {
    console.error('Failed to clean up legacy guard accounts:', err);
  }

  const already = sqlite
    .prepare("SELECT value FROM meta WHERE key = 'demo_accounts_v2_seeded'")
    .get() as { value?: string } | undefined;
  if (already?.value === '1') return;

  const { companyEmailDomain } = getCompanySettings();
  const templates = [...DEMO_TEAM_TEMPLATES];

  sqlite.exec('BEGIN IMMEDIATE;');
  try {
    const now = new Date().toISOString();

    // Ensure sample guard staff record (stf_001) exists in the Staff Register
    const existingStaff = sqlite
      .prepare("SELECT id FROM records WHERE collection = 'staff' AND id = 'stf_001'")
      .get() as { id?: string } | undefined;
    if (!existingStaff) {
      sqlite
        .prepare(
          "INSERT OR IGNORE INTO records (collection, id, data, updated_at) VALUES ('staff', 'stf_001', ?, ?)"
        )
        .run(
          JSON.stringify({
            employeeCode: 'CS-0101',
            fullName: 'Tinashe Moyo',
            nationalId: '63-2048192-A-42',
            nssaNumber: 'NS-882014K',
            tinNumber: '104829101',
            phone: '+263 77 241 8812',
            staffType: 'guard',
            deployment: 'harare_pool',
            siteId: '',
            siteName: '',
            payMode: 'personal',
            baseUsd: 240,
            baseZig: 2650,
            allowanceUsd: 25,
            allowanceZig: 0,
            bankDetails: 'EcoCash 0772418812',
            startDate: '2024-03-01',
            status: 'active',
            createdAt: now,
            updatedAt: now,
          }),
          now
        );
    }

    const findStmt = sqlite.prepare(
      'SELECT uid FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1'
    );
    const insertStmt = sqlite.prepare(
      `INSERT INTO users (uid, email, username, display_name, role, active, staff_id, staff_name, password_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
    );

    for (const tpl of templates) {
      const email = getDemoEmail(tpl.username, companyEmailDomain);
      const exists = findStmt.get(tpl.username.toLowerCase(), email.toLowerCase()) as
        | { uid?: string }
        | undefined;
      if (!exists) {
        insertStmt.run(
          makeUid('dmo'),
          email,
          tpl.username.toLowerCase(),
          tpl.displayName,
          tpl.role,
          tpl.defaultStaffId || '',
          tpl.defaultStaffName || '',
          hashPassword(tpl.defaultDemoPassword),
          now,
          now
        );
      }
    }

    sqlite
      .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('demo_accounts_seeded', '1')")
      .run();
    sqlite
      .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('demo_accounts_v2_seeded', '1')")
      .run();
    sqlite.exec('COMMIT;');
  } catch (err) {
    try {
      sqlite.exec('ROLLBACK;');
    } catch {
      // ignore rollback error
    }
    console.error('Failed to seed demo accounts:', err);
  }
}

ensureDemoAccountsSeeded();

const CHAT_CHANNELS = [
  {
    id: 'operations',
    name: 'All Operations',
    description: 'Company-wide announcements, shift updates & general team comms',
    officeOnly: false,
    isAi: false,
  },
  {
    id: 'dispatch',
    name: 'Control & Guard Dispatch',
    description: 'Harare pool movements, site relief & deployment notices',
    officeOnly: false,
    isAi: false,
  },
  {
    id: 'sheq_safety',
    name: 'SHEQ, Safety & Incidents',
    description: 'Risk alerts, safety talks, fire drills & incident escalations',
    officeOnly: false,
    isAi: false,
  },
  {
    id: 'management',
    name: 'Management & Approvals',
    description: 'MD/CEO, HR, Finance, Controller & SHEQ coordination',
    officeOnly: true,
    isAi: false,
  },
  {
    id: 'ai_copilot',
    name: 'Cliff AI Assistant',
    description: 'Gemini AI copilot for drafting memos, replies & Zimbabwe ops guidance',
    officeOnly: false,
    isAi: true,
  },
] as const;

function ensureDefaultChatPopulated() {
  const already = sqlite
    .prepare("SELECT value FROM meta WHERE key = 'chat_seeded_v1'")
    .get() as { value?: string } | undefined;
  if (already?.value === '1') return;

  const existing = sqlite.prepare('SELECT COUNT(*) as cnt FROM chat_messages').get() as
    | { cnt?: number }
    | undefined;
  if (Number(existing?.cnt || 0) === 0) {
    const now = new Date().toISOString();
    const adminRow = sqlite
      .prepare("SELECT uid, display_name FROM users WHERE role = 'admin' AND active = 1 LIMIT 1")
      .get() as { uid?: string; display_name?: string } | undefined;
    const sheqRow = sqlite
      .prepare("SELECT uid, display_name FROM users WHERE role = 'sheq' AND active = 1 LIMIT 1")
      .get() as { uid?: string; display_name?: string } | undefined;

    const stmt = sqlite.prepare(
      `INSERT OR IGNORE INTO chat_messages (
        id, channel_id, sender_uid, sender_name, sender_role,
        recipient_uid, recipient_name, body, kind,
        reply_to_id, reply_to_sender_name, reply_to_excerpt,
        reserved_by_uids, is_team_reserved, reserved_note, scheduled_for, delivery_status,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, '', '', ?, 'text', '', '', '', '[]', ?, ?, '', 'sent', ?, ?)`
    );

    stmt.run(
      'msg_welcome_ops',
      'operations',
      adminRow?.uid || 'system',
      adminRow?.display_name || 'Cliff Security Control',
      'admin',
      'Welcome to Cliff Security Team & AI Chat. Use channels or direct messages to coordinate shifts, reserve key instructions, receive live notifications, and ask Cliff AI Assistant for draft replies.',
      1,
      'Pinned company communications guide',
      now,
      now
    );

    stmt.run(
      'msg_reserved_sheq_sop',
      'sheq_safety',
      sheqRow?.uid || adminRow?.uid || 'system',
      sheqRow?.display_name || 'SHEQ & BizDev Officer',
      sheqRow?.uid ? 'sheq' : 'admin',
      'Reminder: Weekly site risk assessments, PPE checks, and incident reports requiring executive sign-off should be submitted via SHEQ & BizDev or Document Vault for MD/CEO signature.',
      1,
      'Standing SHEQ escalation SOP',
      now,
      now
    );
  }

  sqlite.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('chat_seeded_v1', '1')").run();
}

ensureDefaultChatPopulated();

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function createSession(uid: string): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_MS);
  sqlite
    .prepare(
      'INSERT INTO sessions (token_hash, uid, expires_at, created_at) VALUES (?, ?, ?, ?)'
    )
    .run(tokenHash, uid, expires.toISOString(), now.toISOString());
  return rawToken;
}

function cleanupExpiredSessions() {
  sqlite.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = header.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Invalid session token.' });
    return;
  }
  const tokenHash = hashToken(token);
  const row = sqlite
    .prepare(
      `SELECT u.*, s.expires_at
       FROM sessions s
       JOIN users u ON u.uid = s.uid
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  if (String(row.expires_at) < new Date().toISOString()) {
    sqlite.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  req.authUser = mapUserRow(row);
  req.authTokenHash = tokenHash;
  next();
}

function requireActiveUser(req: AuthedRequest, res: Response, next: NextFunction) {
  const u = req.authUser;
  if (!u || !u.active || u.role === 'pending') {
    res.status(403).json({ error: 'Account pending approval or disabled.' });
    return;
  }
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  const u = req.authUser;
  if (!u || !u.active || u.role !== 'admin') {
    res.status(403).json({ error: 'Administrator access required.' });
    return;
  }
  next();
}

function isOfficeRole(role: UserRole): boolean {
  return (
    role === 'admin' ||
    role === 'controller' ||
    role === 'hr' ||
    role === 'finance' ||
    role === 'sheq'
  );
}

function getFieldValue(obj: Record<string, unknown>, field: string): unknown {
  return obj[field];
}

function checkCollectionPermission(params: {
  user: AuthUserRecord;
  collection: string;
  op: 'get' | 'list' | 'create' | 'update' | 'delete';
  id?: string;
  existing?: Record<string, unknown> | null;
  incoming?: Record<string, unknown> | null;
}): { ok: true } | { ok: false; reason: string } {
  const { user, collection, op, id, existing, incoming } = params;
  const role = user.role;
  const isAdmin = role === 'admin';
  const isOffice = isOfficeRole(role);
  const isFinance = role === 'admin' || role === 'finance';
  const isHR = role === 'admin' || role === 'hr';
  const isController = role === 'admin' || role === 'controller';
  const isSheq = role === 'admin' || role === 'sheq';

  if (!ALLOWED_COLLECTIONS.has(collection)) {
    return { ok: false, reason: `Unknown collection: ${collection}` };
  }
  if (id !== undefined && !VALID_ID_RE.test(id)) {
    return { ok: false, reason: `Invalid document ID: ${id}` };
  }

  switch (collection) {
    case 'settings':
      if (op === 'get') return { ok: true };
      if (op === 'list') return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      if (op === 'create' || op === 'update') {
        return isFinance ? { ok: true } : { ok: false, reason: 'Finance or Admin required.' };
      }
      return { ok: false, reason: 'Settings cannot be deleted.' };

    case 'staff':
      if (op === 'get') {
        if (isOffice || (user.staffId && id && user.staffId === id)) return { ok: true };
        return { ok: false, reason: 'Staff access denied.' };
      }
      if (op === 'list') return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      if (op === 'create') return isHR ? { ok: true } : { ok: false, reason: 'HR or Admin required.' };
      if (op === 'update') {
        if (isHR) return { ok: true };
        if (isController && incoming && existing) {
          const allowed = new Set(['deployment', 'siteId', 'siteName', 'updatedAt']);
          const changed = Object.keys(incoming).filter(
            (k) => JSON.stringify(incoming[k]) !== JSON.stringify(existing[k])
          );
          if (changed.every((k) => allowed.has(k))) return { ok: true };
        }
        if (isFinance && incoming && existing) {
          const allowed = new Set(['deductNssa', 'updatedAt']);
          const changed = Object.keys(incoming).filter(
            (k) => JSON.stringify(incoming[k]) !== JSON.stringify(existing[k])
          );
          if (changed.every((k) => allowed.has(k))) return { ok: true };
        }
        return { ok: false, reason: 'HR, Admin, Finance NSSA toggle, or Controller transfer fields required.' };
      }
      return isAdmin ? { ok: true } : { ok: false, reason: 'Admin required to delete staff.' };

    case 'sites':
      if (op === 'get' || op === 'list') return { ok: true };
      if (op === 'create' || op === 'update') {
        return role === 'admin' || role === 'controller' || role === 'finance' || role === 'sheq'
          ? { ok: true }
          : { ok: false, reason: 'Admin, Controller, Finance, or SHEQ required.' };
      }
      return isAdmin ? { ok: true } : { ok: false, reason: 'Admin required to delete sites.' };

    case 'transfers':
      if (op === 'get' || op === 'list') return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      if (op === 'create') {
        return role === 'admin' || role === 'controller' || role === 'hr'
          ? { ok: true }
          : { ok: false, reason: 'Admin, Controller, or HR required.' };
      }
      if (op === 'update') return { ok: false, reason: 'Transfers are immutable.' };
      return isAdmin ? { ok: true } : { ok: false, reason: 'Admin required.' };

    case 'roster':
      if (op === 'get' || op === 'list') return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      return isController ? { ok: true } : { ok: false, reason: 'Controller or Admin required.' };

    case 'payrollRuns':
      if (op === 'delete') return isAdmin ? { ok: true } : { ok: false, reason: 'Admin required.' };
      return isFinance ? { ok: true } : { ok: false, reason: 'Finance or Admin required.' };

    case 'payrollEntries':
      return isFinance ? { ok: true } : { ok: false, reason: 'Finance or Admin required.' };

    case 'invoices':
      if (op === 'delete') return isAdmin ? { ok: true } : { ok: false, reason: 'Admin required.' };
      if (role === 'sheq') {
        if (op === 'get' || op === 'list') return { ok: true };
        if (
          (op === 'create' || op === 'update') &&
          incoming?.docType === 'quote' &&
          (!existing || existing.docType === 'quote')
        ) {
          return { ok: true };
        }
        return { ok: false, reason: 'SHEQ role can create and manage quotations only.' };
      }
      return isFinance ? { ok: true } : { ok: false, reason: 'Finance or Admin required.' };

    case 'payments':
      if (op === 'get' || op === 'list') return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      if (op === 'create') return isFinance ? { ok: true } : { ok: false, reason: 'Finance or Admin required.' };
      if (op === 'update') return { ok: false, reason: 'Payments are immutable.' };
      return isAdmin ? { ok: true } : { ok: false, reason: 'Admin required.' };

    case 'expenses':
      if (op === 'get' || op === 'list') return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      return isFinance ? { ok: true } : { ok: false, reason: 'Finance or Admin required.' };

    case 'stockItems':
      if (op === 'get' || op === 'list') return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      if (op === 'create' || op === 'update') return isHR ? { ok: true } : { ok: false, reason: 'HR or Admin required.' };
      return isAdmin ? { ok: true } : { ok: false, reason: 'Admin required.' };

    case 'stockIssuances':
      if (op === 'get' || op === 'list') return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      if (op === 'create') return isHR ? { ok: true } : { ok: false, reason: 'HR or Admin required.' };
      if (op === 'update') return { ok: false, reason: 'Issuances are immutable.' };
      return isAdmin ? { ok: true } : { ok: false, reason: 'Admin required.' };

    case 'moneyRequests':
      if (op === 'get' || op === 'list') return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      if (op === 'create') {
        if (!isOffice) return { ok: false, reason: 'Office access required.' };
        if (incoming && incoming.status === 'pending') return { ok: true };
        return { ok: false, reason: 'New money requests must start as pending.' };
      }
      if (op === 'update') return isFinance ? { ok: true } : { ok: false, reason: 'Finance or Admin required.' };
      return isAdmin ? { ok: true } : { ok: false, reason: 'Admin required.' };

    case 'auditLogs':
      if (op === 'get' || op === 'list') return isAdmin ? { ok: true } : { ok: false, reason: 'Audit trail is Admin-only.' };
      if (op === 'create') return { ok: true };
      return { ok: false, reason: 'Audit logs are append-only and immutable.' };

    case 'bizLeads':
    case 'tenders':
      if (op === 'get' || op === 'list') {
        return isSheq ? { ok: true } : { ok: false, reason: 'SHEQ or Admin access required.' };
      }
      if (op === 'create' || op === 'update') {
        return isSheq ? { ok: true } : { ok: false, reason: 'SHEQ or Admin access required.' };
      }
      return isSheq ? { ok: true } : { ok: false, reason: 'SHEQ or Admin access required.' };

    case 'sheqEvents':
    case 'clientFeedback':
    case 'sheqOpsLogs':
      if (op === 'get' || op === 'list') {
        return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      }
      if (op === 'create' || op === 'update' || op === 'delete') {
        return isSheq ? { ok: true } : { ok: false, reason: 'SHEQ or Admin access required.' };
      }
      return { ok: false, reason: 'Access denied.' };

    case 'docFolders':
      if (op === 'get' || op === 'list' || op === 'create' || op === 'update') {
        return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      }
      if (existing && existing.isSystem) {
        return { ok: false, reason: 'Default company folders cannot be deleted.' };
      }
      return isAdmin ? { ok: true } : { ok: false, reason: 'Admin required to delete folders.' };

    case 'documents':
      if (op === 'get' || op === 'list') {
        return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      }
      if (op === 'create') {
        if (!isOffice) return { ok: false, reason: 'Office access required.' };
        const st = String(incoming?.approvalStatus || 'stored');
        if (!isAdmin && (st === 'approved_signed' || st === 'declined')) {
          return {
            ok: false,
            reason: 'Only MD / CEO / Admin can sign and approve documents.',
          };
        }
        return { ok: true };
      }
      if (op === 'update') {
        if (!isOffice) return { ok: false, reason: 'Office access required.' };
        if (isAdmin) {
          if (incoming?.approvalStatus === 'approved_signed') {
            const sigData = String(incoming.signatureDataUrl || '');
            const sigTyped = String(incoming.signatureTypedName || '').trim();
            if (!sigData.startsWith('data:image/png;base64,') && !sigTyped) {
              return {
                ok: false,
                reason: 'A drawn or typed MD / CEO signature is required to approve.',
              };
            }
          }
          return { ok: true };
        }
        // Non-admin office roles cannot alter signature fields or approve/decline
        const prevStatus = String(existing?.approvalStatus || 'stored');
        const nextStatus = String(incoming?.approvalStatus || 'stored');
        if (nextStatus === 'approved_signed' || nextStatus === 'declined') {
          return {
            ok: false,
            reason: 'Only MD / CEO / Admin can approve, sign, or decline documents.',
          };
        }
        if (prevStatus === 'approved_signed' && nextStatus !== 'approved_signed') {
          return {
            ok: false,
            reason: 'Signed documents are locked and cannot be reverted by non-admin roles.',
          };
        }
        return { ok: true };
      }
      if (op === 'delete') {
        if (isAdmin) return { ok: true };
        if (
          existing &&
          existing.uploadedByUid === user.uid &&
          existing.approvalStatus === 'stored'
        ) {
          return { ok: true };
        }
        return { ok: false, reason: 'Admin required to delete submitted or signed documents.' };
      }
      return { ok: false, reason: 'Access denied.' };

    case 'deploymentSheets':
      if (op === 'get' || op === 'list') {
        return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      }
      if (op === 'create' || op === 'update') {
        if (!isController) {
          return { ok: false, reason: 'Controller or Admin required to manage deployment sheets.' };
        }
        if (
          !String(incoming?.staffId || '').trim() ||
          !String(incoming?.siteId || '').trim() ||
          !String(incoming?.date || '').trim()
        ) {
          return { ok: false, reason: 'Date, shift, site, and guard are required.' };
        }
        return { ok: true };
      }
      return isController ? { ok: true } : { ok: false, reason: 'Controller or Admin required.' };

    case 'occurrenceBook':
      if (op === 'get' || op === 'list') {
        return isOffice ? { ok: true } : { ok: false, reason: 'Office access required.' };
      }
      if (op === 'create' || op === 'update') {
        if (!isController) {
          return { ok: false, reason: 'Controller or Admin required to write Occurrence Book entries.' };
        }
        const desc = String(incoming?.description || '').trim();
        const entryDate = String(incoming?.date || '').trim();
        const entryTime = String(incoming?.time || '').trim();
        if (!desc || !entryDate || !entryTime) {
          return { ok: false, reason: 'Date, time, and entry description are required for OB entries.' };
        }
        const sigData = String(incoming?.signatureDataUrl || '');
        const sigTyped = String(incoming?.signatureTypedName || '').trim();
        if (!sigData.startsWith('data:image/png;base64,') && !sigTyped) {
          return {
            ok: false,
            reason: 'Controller signature (drawn or typed) is required for Occurrence Book entries.',
          };
        }
        return { ok: true };
      }
      return isAdmin ? { ok: true } : { ok: false, reason: 'Admin required to delete OB entries.' };

    default:
      return { ok: false, reason: 'Access denied.' };
  }
}

function getRecord(collection: string, id: string): Record<string, unknown> | null {
  const row = sqlite
    .prepare('SELECT data FROM records WHERE collection = ? AND id = ?')
    .get(collection, id) as { data?: string } | undefined;
  if (!row?.data) return null;
  try {
    return JSON.parse(row.data) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function upsertRecord(
  user: AuthUserRecord,
  collection: string,
  id: string,
  incomingData: Record<string, unknown>,
  isPartialUpdate: boolean
): { ok: true; data: Record<string, unknown> } | { ok: false; status: number; reason: string } {
  const existing = getRecord(collection, id);
  const op = existing ? 'update' : 'create';
  const merged = isPartialUpdate && existing ? { ...existing, ...incomingData } : { ...incomingData };

  // Enforce server-verified ownership fields
  if (collection === 'auditLogs' && op === 'create') {
    merged.actorUid = user.uid;
    merged.actorEmail = user.email;
  }
  if (collection === 'moneyRequests' && op === 'create') {
    merged.requestedByUid = user.uid;
  }
  if (collection === 'moneyRequests' && op === 'update' && existing) {
    merged.requestedByUid = existing.requestedByUid;
  }
  if (collection === 'documents') {
    if (op === 'create') {
      merged.uploadedByUid = user.uid;
      merged.uploadedByName = user.displayName;
      merged.uploadedByRole = user.role;
      if (merged.approvalStatus === 'pending_md_approval') {
        merged.submittedForApprovalByUid = user.uid;
        merged.submittedForApprovalByName = user.displayName;
        merged.submittedForApprovalByRole = user.role;
        merged.submittedAt = merged.submittedAt || new Date().toISOString();
      }
      if (user.role !== 'admin') {
        delete merged.signedByUid;
        delete merged.signedByName;
        delete merged.signedByTitle;
        delete merged.signedAt;
        delete merged.signatureType;
        delete merged.signatureDataUrl;
        delete merged.signatureTypedName;
        delete merged.decisionNotes;
      }
    } else if (op === 'update' && existing) {
      merged.uploadedByUid = existing.uploadedByUid;
      merged.uploadedByName = existing.uploadedByName;
      merged.uploadedByRole = existing.uploadedByRole;
      if (user.role !== 'admin') {
        merged.signedByUid = existing.signedByUid;
        merged.signedByName = existing.signedByName;
        merged.signedByTitle = existing.signedByTitle;
        merged.signedAt = existing.signedAt;
        merged.signatureType = existing.signatureType;
        merged.signatureDataUrl = existing.signatureDataUrl;
        merged.signatureTypedName = existing.signatureTypedName;
        merged.decisionNotes = existing.decisionNotes;
        if (
          merged.approvalStatus === 'pending_md_approval' &&
          existing.approvalStatus !== 'pending_md_approval'
        ) {
          merged.submittedForApprovalByUid = user.uid;
          merged.submittedForApprovalByName = user.displayName;
          merged.submittedForApprovalByRole = user.role;
          merged.submittedAt = new Date().toISOString();
        }
      } else if (merged.approvalStatus === 'approved_signed') {
        merged.signedByUid = user.uid;
        merged.signedByName = String(merged.signedByName || user.displayName);
        merged.signedAt = String(merged.signedAt || new Date().toISOString());
      }
    }
  }

  if (collection === 'deploymentSheets') {
    if (op === 'create') {
      merged.controllerUid = user.uid;
      merged.controllerName = String(merged.controllerName || user.displayName);
    } else if (op === 'update' && existing) {
      merged.controllerUid = existing.controllerUid || user.uid;
      merged.controllerName = existing.controllerName || user.displayName;
      merged.createdAt = existing.createdAt || merged.createdAt;
    }
  }
  if (collection === 'occurrenceBook') {
    if (op === 'create') {
      merged.controllerUid = user.uid;
      merged.controllerName = String(merged.controllerName || user.displayName);
    } else if (op === 'update' && existing) {
      merged.controllerUid = existing.controllerUid || user.uid;
      merged.controllerName = existing.controllerName || user.displayName;
      merged.createdAt = existing.createdAt || merged.createdAt;
    }
  }

  if (existing && existing.createdAt && !merged.createdAt) {
    merged.createdAt = existing.createdAt;
  }

  const check = checkCollectionPermission({
    user,
    collection,
    op,
    id,
    existing,
    incoming: merged,
  });
  if (!check.ok) {
    return { ok: false, status: 403, reason: check.reason };
  }

  const now = new Date().toISOString();
  sqlite
    .prepare('INSERT OR REPLACE INTO records (collection, id, data, updated_at) VALUES (?, ?, ?, ?)')
    .run(collection, id, JSON.stringify(merged), now);

  return { ok: true, data: merged };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.secure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    try {
      sqlite.prepare('SELECT 1').get();
      res.json({ ok: true, status: 'healthy' });
    } catch {
      res.status(503).json({ ok: false, status: 'unhealthy' });
    }
  });

  // Periodically prune expired sessions on startup
  cleanupExpiredSessions();

  // --- Auth Endpoints (Ordinary Server-Side Auth) ---
  app.get('/api/auth/status', (_req, res) => {
    const envPass = getEnvAdminPasscode();
    const adminExists = hasActiveAdmin();
    const { companyName, companyEmailDomain } = getCompanySettings();
    res.json({
      needsAdminSetup: !envPass && !adminExists,
      hasEnvBootstrap: Boolean(envPass),
      companyName,
      companyEmailDomain,
    });
  });

  app.post('/api/auth/setup-admin', (req, res) => {
    const envPass = getEnvAdminPasscode();
    if (envPass) {
      res.status(403).json({
        error: 'Initial setup is disabled because ADMIN_BOOTSTRAP_PASSCODE is configured.',
      });
      return;
    }
    if (hasActiveAdmin()) {
      res.status(403).json({
        error: 'Administrator account already claimed. Please sign in instead.',
      });
      return;
    }

    const fullName = String(req.body?.fullName || '').trim().slice(0, 120);
    const cleanUser = normalizeUsername(String(req.body?.username || 'admin'));
    const cleanEmail = String(req.body?.email || BOOTSTRAP_ADMIN_EMAIL)
      .trim()
      .toLowerCase()
      .slice(0, 200);
    const password = String(req.body?.password || '');

    if (!fullName) {
      res.status(400).json({ error: 'Full name is required.' });
      return;
    }
    if (!VALID_USERNAME_RE.test(cleanUser)) {
      res.status(400).json({ error: 'Username must be at least 2 letters or numbers.' });
      return;
    }
    if (!cleanEmail.includes('@')) {
      res.status(400).json({ error: 'Valid company email is required.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    try {
      sqlite.exec('BEGIN IMMEDIATE');
      if (hasActiveAdmin()) {
        sqlite.exec('ROLLBACK');
        res.status(403).json({ error: 'Administrator account already claimed.' });
        return;
      }

      const now = new Date().toISOString();
      const uid = makeUid('adm');
      const pwdHash = hashPassword(password);
      sqlite
        .prepare(
          `INSERT INTO users (uid, email, username, display_name, role, active, staff_id, staff_name, password_hash, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'admin', 1, '', '', ?, ?, ?)`
        )
        .run(uid, cleanEmail, cleanUser, fullName, pwdHash, now, now);
      sqlite.exec('COMMIT');

      const row = sqlite.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as Record<
        string,
        unknown
      >;
      const user = mapUserRow(row);
      const token = createSession(uid);
      res.json({ token, user });
    } catch (err) {
      try {
        sqlite.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to create administrator account.',
      });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const rawIdentifier = String(req.body?.identifier || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!rawIdentifier || !password) {
      res.status(400).json({ error: 'Enter your username/email and password.' });
      return;
    }

    const envPass = getEnvAdminPasscode();
    const { companyEmailDomain } = getCompanySettings();
    const cleanUser = normalizeUsername(rawIdentifier);
    const candidateEmail = rawIdentifier.includes('@')
      ? rawIdentifier
      : `${cleanUser}@${companyEmailDomain}`;

    // Check configured env admin bootstrap passcode override first
    if (
      envPass &&
      (rawIdentifier === 'admin' ||
        rawIdentifier === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() ||
        rawIdentifier === `admin@${companyEmailDomain}`) &&
      safeCompareSecret(password, envPass)
    ) {
      let row = sqlite
        .prepare("SELECT * FROM users WHERE role = 'admin' AND active = 1 LIMIT 1")
        .get() as Record<string, unknown> | undefined;

      if (!row) {
        const now = new Date().toISOString();
        const uid = makeUid('adm');
        sqlite
          .prepare(
            `INSERT INTO users (uid, email, username, display_name, role, active, staff_id, staff_name, password_hash, created_at, updated_at)
             VALUES (?, ?, 'admin', 'System Administrator', 'admin', 1, '', '', ?, ?, ?)`
          )
          .run(uid, BOOTSTRAP_ADMIN_EMAIL.toLowerCase(), hashPassword(envPass), now, now);
        row = sqlite.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as Record<
          string,
          unknown
        >;
      }
      const user = mapUserRow(row);
      const token = createSession(user.uid);
      res.json({ token, user });
      return;
    }

    const row = sqlite
      .prepare(
        `SELECT * FROM users
         WHERE LOWER(email) = ? OR LOWER(username) = ? OR LOWER(email) = ?
         LIMIT 1`
      )
      .get(rawIdentifier, cleanUser, candidateEmail) as Record<string, unknown> | undefined;

    if (!row || !verifyPassword(password, String(row.password_hash || ''))) {
      res.status(401).json({
        error: 'Invalid username/email or password. Check your details and try again.',
      });
      return;
    }

    const user = mapUserRow(row);
    if (!['admin', 'controller', 'hr', 'finance', 'sheq', 'pending'].includes(user.role)) {
      res.status(403).json({
        error: 'Guard login authorization has been disabled. Please use an office team account.',
      });
      return;
    }
    if (user.role !== 'pending' && !user.active) {
      res.status(403).json({
        error: 'This account has been disabled by an Administrator.',
      });
      return;
    }

    const token = createSession(user.uid);
    res.json({ token, user });
  });

  app.post('/api/auth/register', (req, res) => {
    const fullName = String(req.body?.fullName || '').trim().slice(0, 120);
    const cleanUser = normalizeUsername(String(req.body?.username || ''));
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase().slice(0, 200);
    const password = String(req.body?.password || '');

    if (!fullName) {
      res.status(400).json({ error: 'Full name is required.' });
      return;
    }
    if (!VALID_USERNAME_RE.test(cleanUser)) {
      res.status(400).json({ error: 'Username must be at least 2 letters or numbers.' });
      return;
    }
    if (!cleanEmail.includes('@')) {
      res.status(400).json({ error: 'Please enter a valid company email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }

    const conflict = sqlite
      .prepare('SELECT uid, email, username FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1')
      .get(cleanUser, cleanEmail) as { username?: string; email?: string } | undefined;
    if (conflict) {
      res.status(409).json({
        error:
          conflict.username?.toLowerCase() === cleanUser
            ? `Username "${cleanUser}" is already taken. Choose another.`
            : 'An account with that company email already exists. Try signing in instead.',
      });
      return;
    }

    const now = new Date().toISOString();
    const uid = makeUid('usr');
    const pwdHash = hashPassword(password);
    sqlite
      .prepare(
        `INSERT INTO users (uid, email, username, display_name, role, active, staff_id, staff_name, password_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', 0, '', '', ?, ?, ?)`
      )
      .run(uid, cleanEmail, cleanUser, fullName, pwdHash, now, now);

    const row = sqlite.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as Record<
      string,
      unknown
    >;
    const user = mapUserRow(row);
    const token = createSession(uid);
    res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.authUser });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.authTokenHash) {
      sqlite.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.authTokenHash);
    }
    res.json({ ok: true });
  });

  // --- Admin User & Demo Management Routes ---
  app.get('/api/admin/users', requireAuth, requireAdmin, (_req, res) => {
    const rows = sqlite
      .prepare(
        `SELECT uid, email, username, display_name, role, active, staff_id, staff_name, created_at, updated_at
         FROM users ORDER BY email ASC`
      )
      .all() as Record<string, unknown>[];
    res.json({ users: rows.map(mapUserRow) });
  });

  app.post('/api/admin/users', requireAuth, requireAdmin, (req, res) => {
    const displayName = String(req.body?.displayName || '').trim().slice(0, 120);
    const cleanUser = normalizeUsername(String(req.body?.username || ''));
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase().slice(0, 200);
    const password = String(req.body?.password || '');
    const role = String(req.body?.role || 'controller') as UserRole;
    const staffId = String(req.body?.staffId || '').trim().slice(0, 128);
    const staffName = String(req.body?.staffName || '').trim().slice(0, 120);

    if (!displayName || !VALID_USERNAME_RE.test(cleanUser) || !cleanEmail.includes('@') || password.length < 6) {
      res.status(400).json({ error: 'Valid name, username, company email, and 6+ char password are required.' });
      return;
    }
    if (!['admin', 'controller', 'hr', 'finance', 'sheq', 'pending'].includes(role)) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }

    const existing = sqlite
      .prepare('SELECT uid FROM users WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1')
      .get(cleanEmail, cleanUser) as { uid?: string } | undefined;
    if (existing) {
      res.status(409).json({ error: 'A user with that username or email already exists.' });
      return;
    }

    const now = new Date().toISOString();
    const uid = makeUid('usr');
    const active = role !== 'pending' ? 1 : 0;
    sqlite
      .prepare(
        `INSERT INTO users (uid, email, username, display_name, role, active, staff_id, staff_name, password_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(uid, cleanEmail, cleanUser, displayName, role, active, staffId, staffName, hashPassword(password), now, now);

    const row = sqlite.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as Record<string, unknown>;
    res.json({ user: mapUserRow(row) });
  });

  app.patch('/api/admin/users/:uid', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const targetUid = String(req.params.uid || '');
    const row = sqlite.prepare('SELECT * FROM users WHERE uid = ?').get(targetUid) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const isSelf = req.authUser?.uid === targetUid;
    const now = new Date().toISOString();

    const nextDisplayName =
      req.body?.displayName !== undefined
        ? String(req.body.displayName).trim().slice(0, 120)
        : String(row.display_name);
    const nextUsername =
      req.body?.username !== undefined
        ? normalizeUsername(String(req.body.username))
        : String(row.username || '');
    const nextRole =
      !isSelf && req.body?.role !== undefined
        ? (String(req.body.role) as UserRole)
        : (String(row.role) as UserRole);
    const nextActive =
      !isSelf && req.body?.active !== undefined
        ? req.body.active
          ? 1
          : 0
        : Number(row.active);
    const nextStaffId =
      req.body?.staffId !== undefined ? String(req.body.staffId).trim().slice(0, 128) : String(row.staff_id || '');
    const nextStaffName =
      req.body?.staffName !== undefined ? String(req.body.staffName).trim().slice(0, 120) : String(row.staff_name || '');

    if (!['admin', 'controller', 'hr', 'finance', 'sheq', 'pending'].includes(nextRole)) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }
    if (nextUsername && !VALID_USERNAME_RE.test(nextUsername)) {
      res.status(400).json({ error: 'Username must be at least 2 letters or numbers.' });
      return;
    }

    let nextPasswordHash = String(row.password_hash);
    if (req.body?.password !== undefined && String(req.body.password).length > 0) {
      const newPwd = String(req.body.password);
      if (newPwd.length < 6) {
        res.status(400).json({ error: 'New password must be at least 6 characters.' });
        return;
      }
      nextPasswordHash = hashPassword(newPwd);
    }

    try {
      sqlite
        .prepare(
          `UPDATE users
           SET display_name = ?, username = ?, role = ?, active = ?, staff_id = ?, staff_name = ?, password_hash = ?, updated_at = ?
           WHERE uid = ?`
        )
        .run(
          nextDisplayName,
          nextUsername || null,
          nextRole,
          nextActive,
          nextStaffId,
          nextStaffName,
          nextPasswordHash,
          now,
          targetUid
        );

      if (nextActive === 0) {
        sqlite.prepare('DELETE FROM sessions WHERE uid = ?').run(targetUid);
      }

      const updated = sqlite.prepare('SELECT * FROM users WHERE uid = ?').get(targetUid) as Record<
        string,
        unknown
      >;
      res.json({ user: mapUserRow(updated) });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error ? err.message : 'Username or email already in use.',
      });
    }
  });

  app.delete('/api/admin/users/:uid', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const targetUid = String(req.params.uid || '');
    if (req.authUser?.uid === targetUid) {
      res.status(400).json({ error: 'Cannot delete your own active Admin account.' });
      return;
    }
    sqlite.prepare('DELETE FROM users WHERE uid = ?').run(targetUid);
    res.json({ ok: true });
  });

  app.post('/api/admin/provision-demo', requireAuth, requireAdmin, (req, res) => {
    const accounts = Array.isArray(req.body?.accounts) ? req.body.accounts : [];
    const results: Array<{
      role: ActiveRole;
      label: string;
      username: string;
      email: string;
      displayName: string;
      password: string;
      status: 'created' | 'synced' | 'error';
      message?: string;
    }> = [];

    const now = new Date().toISOString();
    for (const acc of accounts) {
      const cleanUser = normalizeUsername(String(acc?.username || ''));
      const cleanEmail = String(acc?.email || '').trim().toLowerCase().slice(0, 200);
      const displayName = String(acc?.displayName || '').trim().slice(0, 120);
      const password = String(acc?.password || '');
      const role = String(acc?.role || 'controller') as ActiveRole;
      const label = String(acc?.label || role);
      const staffId = String(acc?.staffId || '').slice(0, 128);
      const staffName = String(acc?.staffName || '').slice(0, 120);

      if (
        !['admin', 'controller', 'hr', 'finance', 'sheq'].includes(role) ||
        !VALID_USERNAME_RE.test(cleanUser) ||
        !cleanEmail.includes('@') ||
        password.length < 6
      ) {
        results.push({
          role,
          label,
          username: cleanUser,
          email: cleanEmail,
          displayName,
          password,
          status: 'error',
          message: 'Invalid role, username, email, or password.',
        });
        continue;
      }

      const existing = sqlite
        .prepare('SELECT uid FROM users WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1')
        .get(cleanEmail, cleanUser) as { uid?: string } | undefined;

      const pwdHash = hashPassword(password);
      if (existing?.uid) {
        sqlite
          .prepare(
            `UPDATE users
             SET display_name = ?, username = ?, email = ?, role = ?, active = 1, staff_id = ?, staff_name = ?, password_hash = ?, updated_at = ?
             WHERE uid = ?`
          )
          .run(displayName, cleanUser, cleanEmail, role, staffId, staffName, pwdHash, now, existing.uid);
        results.push({
          role,
          label,
          username: cleanUser,
          email: cleanEmail,
          displayName,
          password,
          status: 'synced',
        });
      } else {
        const uid = makeUid('usr');
        sqlite
          .prepare(
            `INSERT INTO users (uid, email, username, display_name, role, active, staff_id, staff_name, password_hash, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
          )
          .run(uid, cleanEmail, cleanUser, displayName, role, staffId, staffName, pwdHash, now, now);
        results.push({
          role,
          label,
          username: cleanUser,
          email: cleanEmail,
          displayName,
          password,
          status: 'created',
        });
      }
    }

    res.json({ results });
  });

  // --- Protected Business Data Endpoints ---
  app.post('/api/db/query', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const collection = String(req.body?.collection || '');
    const filters = Array.isArray(req.body?.filters) ? req.body.filters : [];
    const order = req.body?.orderBy as { field?: string; dir?: 'asc' | 'desc' } | undefined;
    const maxLimit = Math.max(1, Math.min(2000, Number(req.body?.limit) || 500));

    const check = checkCollectionPermission({ user, collection, op: 'list' });
    if (!check.ok) {
      res.status(403).json({ error: check.reason });
      return;
    }

    const rows = sqlite
      .prepare('SELECT id, data FROM records WHERE collection = ?')
      .all(collection) as Array<{ id: string; data: string }>;

    let docs = rows.map((r) => ({
      id: r.id,
      data: JSON.parse(r.data) as Record<string, unknown>,
    }));

    // Apply query filters
    for (const f of filters) {
      const field = String(f?.field || '');
      const op = String(f?.op || '==');
      const val = f?.value;
      docs = docs.filter((d) => {
        const cur = field === '__name__' ? d.id : getFieldValue(d.data, field);
        if (op === '==') return cur === val;
        if (op === '!=') return cur !== val;
        if (op === '>=') return (cur as string | number) >= (val as string | number);
        if (op === '<=') return (cur as string | number) <= (val as string | number);
        if (op === '>') return (cur as string | number) > (val as string | number);
        if (op === '<') return (cur as string | number) < (val as string | number);
        if (op === 'in' && Array.isArray(val)) return val.includes(cur);
        return true;
      });
    }

    if (order?.field) {
      const dir = order.dir === 'desc' ? -1 : 1;
      const fld = order.field;
      docs.sort((a, b) => {
        const va = getFieldValue(a.data, fld);
        const vb = getFieldValue(b.data, fld);
        if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
        return String(va ?? '').localeCompare(String(vb ?? '')) * dir;
      });
    }

    res.json({ docs: docs.slice(0, maxLimit) });
  });

  app.get('/api/db/doc/:collection/:id', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const collection = String(req.params.collection || '');
    const id = String(req.params.id || '');
    const existing = getRecord(collection, id);

    const check = checkCollectionPermission({
      user,
      collection,
      op: 'get',
      id,
      existing,
    });
    if (!check.ok) {
      res.status(403).json({ error: check.reason });
      return;
    }

    res.json({ exists: Boolean(existing), id, data: existing });
  });

  app.put('/api/db/doc/:collection/:id', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const collection = String(req.params.collection || '');
    const id = String(req.params.id || '');
    const data = req.body?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      res.status(400).json({ error: 'Document payload must be an object.' });
      return;
    }

    const previousData = getRecord(collection, id);
    const existedBefore = Boolean(previousData);
    const result = upsertRecord(user, collection, id, data as Record<string, unknown>, false);
    if (!result.ok) {
      res.status(result.status).json({ error: result.reason });
      return;
    }
    handleRecordNotifications({
      user,
      collection,
      id,
      previousData,
      savedData: result.data,
    });
    if (collection === 'deploymentSheets' && !existedBefore) {
      try {
        const staffId = String(result.data.staffId || '');
        if (staffId) {
          const targetUsers = sqlite
            .prepare("SELECT uid FROM users WHERE staff_id = ? AND active = 1 AND role != 'pending'")
            .all(staffId) as Array<{ uid: string }>;
          const now = new Date().toISOString();
          const excerpt = `Deployment assigned for ${String(result.data.date)} (${String(
            result.data.shift
          )} shift) at ${String(result.data.siteName)} by ${user.displayName}.`;
          const stmt = sqlite.prepare(
            `INSERT INTO chat_notifications (
              id, recipient_uid, sender_uid, sender_name, sender_role,
              channel_id, channel_label, message_id, excerpt, kind, read, created_at
            ) VALUES (?, ?, ?, ?, ?, 'dispatch', 'Control & Guard Dispatch', ?, ?, 'direct', 0, ?)`
          );
          for (const tu of targetUsers) {
            if (tu.uid === user.uid) continue;
            const notifId = makeUid('ntf');
            stmt.run(
              notifId,
              tu.uid,
              user.uid,
              user.displayName,
              user.role,
              id,
              excerpt.slice(0, 140),
              now
            );
            sendToUid(tu.uid, {
              type: 'notification:new',
              notification: {
                id: notifId,
                recipientUid: tu.uid,
                senderUid: user.uid,
                senderName: user.displayName,
                senderRole: user.role,
                channelId: 'dispatch',
                channelLabel: 'Control & Guard Dispatch',
                messageId: id,
                excerpt: excerpt.slice(0, 140),
                kind: 'direct',
                read: false,
                createdAt: now,
              },
            });
          }
        }
      } catch {
        // Non-fatal notification failure
      }
    }
    res.json({ ok: true, id, data: result.data });
  });

  app.patch('/api/db/doc/:collection/:id', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const collection = String(req.params.collection || '');
    const id = String(req.params.id || '');
    const data = req.body?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      res.status(400).json({ error: 'Update payload must be an object.' });
      return;
    }
    const existing = getRecord(collection, id);
    if (!existing) {
      res.status(404).json({ error: `Document ${collection}/${id} not found.` });
      return;
    }

    const result = upsertRecord(user, collection, id, data as Record<string, unknown>, true);
    if (!result.ok) {
      res.status(result.status).json({ error: result.reason });
      return;
    }
    handleRecordNotifications({
      user,
      collection,
      id,
      previousData: existing,
      savedData: result.data,
    });
    res.json({ ok: true, id, data: result.data });
  });

  app.delete('/api/db/doc/:collection/:id', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const collection = String(req.params.collection || '');
    const id = String(req.params.id || '');
    const existing = getRecord(collection, id);

    const check = checkCollectionPermission({
      user,
      collection,
      op: 'delete',
      id,
      existing,
    });
    if (!check.ok) {
      res.status(403).json({ error: check.reason });
      return;
    }

    sqlite.prepare('DELETE FROM records WHERE collection = ? AND id = ?').run(collection, id);
    if (collection === 'documents' && existing && typeof existing.fileId === 'string' && existing.fileId) {
      sqlite.prepare('DELETE FROM document_files WHERE file_id = ?').run(existing.fileId);
    }
    res.json({ ok: true });
  });

  app.post('/api/db/batch', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const ops = Array.isArray(req.body?.ops) ? req.body.ops : [];
    if (ops.length === 0) {
      res.json({ ok: true, count: 0 });
      return;
    }

    try {
      const pendingNotifs: Array<{
        collection: string;
        id: string;
        previousData: Record<string, unknown> | null;
        savedData: Record<string, unknown>;
      }> = [];
      sqlite.exec('BEGIN IMMEDIATE');
      for (const opItem of ops) {
        const type = String(opItem?.type || '');
        const collection = String(opItem?.collection || '');
        const id = String(opItem?.id || '');
        if (type === 'set' || type === 'update') {
          const data = opItem?.data;
          if (!data || typeof data !== 'object' || Array.isArray(data)) {
            throw new Error('Batch write requires an object payload.');
          }
          const previousData = getRecord(collection, id);
          const resOp = upsertRecord(
            user,
            collection,
            id,
            data as Record<string, unknown>,
            type === 'update'
          );
          if (!resOp.ok) {
            throw new Error(resOp.reason);
          }
          pendingNotifs.push({ collection, id, previousData, savedData: resOp.data });
        } else if (type === 'delete') {
          const existing = getRecord(collection, id);
          const check = checkCollectionPermission({
            user,
            collection,
            op: 'delete',
            id,
            existing,
          });
          if (!check.ok) {
            throw new Error(check.reason);
          }
          sqlite.prepare('DELETE FROM records WHERE collection = ? AND id = ?').run(collection, id);
        } else {
          throw new Error(`Unsupported batch operation: ${type}`);
        }
      }
      sqlite.exec('COMMIT');
      for (const item of pendingNotifs) {
        handleRecordNotifications({ user, ...item });
      }
      res.json({ ok: true, count: ops.length });
    } catch (err) {
      try {
        sqlite.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Batch operation failed.',
      });
    }
  });

  // --- Document File Vault Upload & Download ---
  const ALLOWED_UPLOAD_MIMES = new Set([
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/webp',
    'text/plain',
    'text/csv',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ]);

  app.post('/api/documents/upload', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!isOfficeRole(user.role)) {
      res.status(403).json({ error: 'Office access required to upload company documents.' });
      return;
    }

    const rawName = String(req.body?.fileName || 'document')
      .replace(/[/\\?%*:|"<>]/g, '_')
      .trim()
      .slice(0, 140);
    const mimeType = String(req.body?.mimeType || '').trim().toLowerCase();
    const base64Data = String(req.body?.base64Data || '').trim();

    if (!rawName || !base64Data) {
      res.status(400).json({ error: 'File name and file payload are required.' });
      return;
    }
    if (!ALLOWED_UPLOAD_MIMES.has(mimeType)) {
      res.status(400).json({
        error: 'Unsupported file type. Upload PDF, Word, Excel, CSV, TXT, PNG, or JPG files.',
      });
      return;
    }

    const cleanB64 = base64Data.includes(',') ? base64Data.split(',')[1] || '' : base64Data;
    const buffer = Buffer.from(cleanB64, 'base64');
    if (buffer.length === 0) {
      res.status(400).json({ error: 'Uploaded file is empty.' });
      return;
    }
    if (buffer.length > 5 * 1024 * 1024) {
      res.status(413).json({ error: 'File exceeds the 5 MB upload limit.' });
      return;
    }

    const fileId = makeUid('fil');
    const now = new Date().toISOString();
    sqlite
      .prepare(
        `INSERT INTO document_files (file_id, file_name, mime_type, size_bytes, content, uploaded_by_uid, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(fileId, rawName, mimeType, buffer.length, buffer, user.uid, now);

    res.json({
      fileId,
      fileName: rawName,
      fileMime: mimeType,
      fileSizeBytes: buffer.length,
    });
  });

  app.get('/api/documents/file/:fileId', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!isOfficeRole(user.role)) {
      res.status(403).json({ error: 'Office access required.' });
      return;
    }
    const fileId = String(req.params.fileId || '');
    if (!VALID_ID_RE.test(fileId)) {
      res.status(400).json({ error: 'Invalid file ID.' });
      return;
    }

    const row = sqlite
      .prepare('SELECT file_name, mime_type, content FROM document_files WHERE file_id = ?')
      .get(fileId) as { file_name: string; mime_type: string; content: Uint8Array } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Document file not found.' });
      return;
    }

    const safeFileName = row.file_name.replace(/"/g, '');
    const inlineOk = row.mime_type === 'application/pdf' || row.mime_type.startsWith('image/');
    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `${inlineOk ? 'inline' : 'attachment'}; filename="${safeFileName}"`
    );
    res.send(Buffer.from(row.content));
  });

  // --- Real-Time Chat, Reserved Messages, Notifications & Gemini AI ---
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const userSockets = new Map<string, Set<WebSocket>>();
  const socketMeta = new WeakMap<WebSocket, { uid: string; role: UserRole }>();

  function getOnlineUids(): string[] {
    return Array.from(userSockets.keys());
  }

  function sendWs(ws: WebSocket, payload: unknown) {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function sendToUid(uid: string, payload: unknown) {
    const set = userSockets.get(uid);
    if (!set) return;
    for (const sock of set) {
      sendWs(sock, payload);
    }
  }

  function broadcastPresence() {
    const payload = { type: 'presence:update', onlineUids: getOnlineUids() };
    for (const set of userSockets.values()) {
      for (const sock of set) {
        sendWs(sock, payload);
      }
    }
  }

  function makeDmChannelId(uidA: string, uidB: string): string {
    return uidA < uidB ? `dm:${uidA}:${uidB}` : `dm:${uidB}:${uidA}`;
  }

  function parseDmParticipants(channelId: string): [string, string] | null {
    if (!channelId.startsWith('dm:')) return null;
    const parts = channelId.split(':');
    if (parts.length !== 3 || !parts[1] || !parts[2]) return null;
    if (!VALID_ID_RE.test(parts[1]) || !VALID_ID_RE.test(parts[2])) return null;
    return [parts[1], parts[2]];
  }

  function canAccessChatChannel(user: AuthUserRecord, channelId: string): { ok: boolean; label: string; reason?: string } {
    const dm = parseDmParticipants(channelId);
    if (dm) {
      if (dm[0] !== user.uid && dm[1] !== user.uid) {
        return { ok: false, label: 'Direct Message', reason: 'You are not a participant in this conversation.' };
      }
      return { ok: true, label: 'Direct Message' };
    }
    const ch = CHAT_CHANNELS.find((c) => c.id === channelId);
    if (!ch) {
      return { ok: false, label: 'Unknown', reason: 'Unknown chat channel.' };
    }
    if (ch.officeOnly && !isOfficeRole(user.role)) {
      return { ok: false, label: ch.name, reason: 'Management channel requires office access.' };
    }
    return { ok: true, label: ch.name };
  }

  function mapChatMessageRow(row: Record<string, unknown>) {
    let reservedByUids: string[] = [];
    try {
      const parsed = JSON.parse(String(row.reserved_by_uids || '[]'));
      if (Array.isArray(parsed)) {
        reservedByUids = parsed.map((x) => String(x));
      }
    } catch {
      reservedByUids = [];
    }
    return {
      id: String(row.id),
      channelId: String(row.channel_id),
      senderUid: String(row.sender_uid),
      senderName: String(row.sender_name),
      senderRole: String(row.sender_role) as ActiveRole,
      recipientUid: String(row.recipient_uid || '') || undefined,
      recipientName: String(row.recipient_name || '') || undefined,
      body: String(row.body),
      kind: (String(row.kind || 'text') as 'text' | 'ai_reply' | 'system'),
      replyToId: String(row.reply_to_id || '') || undefined,
      replyToSenderName: String(row.reply_to_sender_name || '') || undefined,
      replyToExcerpt: String(row.reply_to_excerpt || '') || undefined,
      reservedByUids,
      isTeamReserved: Number(row.is_team_reserved) === 1,
      reservedNote: String(row.reserved_note || '') || undefined,
      scheduledFor: String(row.scheduled_for || '') || undefined,
      deliveryStatus: (String(row.delivery_status || 'sent') as 'sent' | 'reserved_draft'),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  function mapNotificationRow(row: Record<string, unknown>) {
    return {
      id: String(row.id),
      recipientUid: String(row.recipient_uid),
      senderUid: String(row.sender_uid),
      senderName: String(row.sender_name),
      senderRole: String(row.sender_role) as ActiveRole,
      channelId: String(row.channel_id),
      channelLabel: String(row.channel_label),
      messageId: String(row.message_id),
      excerpt: String(row.excerpt),
      kind: String(row.kind) as
        | 'reply'
        | 'direct'
        | 'channel'
        | 'mention'
        | 'reserved'
        | 'request'
        | 'approval',
      read: Number(row.read) === 1,
      createdAt: String(row.created_at),
    };
  }

  function broadcastChatEvent(eventType: 'chat:message' | 'chat:updated', msg: ReturnType<typeof mapChatMessageRow>) {
    if (msg.deliveryStatus === 'reserved_draft' || msg.channelId === 'ai_copilot') {
      sendToUid(msg.senderUid, { type: eventType, message: msg });
      return;
    }
    const dm = parseDmParticipants(msg.channelId);
    if (dm) {
      sendToUid(dm[0], { type: eventType, message: msg });
      if (dm[1] !== dm[0]) sendToUid(dm[1], { type: eventType, message: msg });
      return;
    }
    const ch = CHAT_CHANNELS.find((c) => c.id === msg.channelId);
    for (const [, set] of userSockets.entries()) {
      for (const sock of set) {
        const meta = socketMeta.get(sock);
        if (!meta) continue;
        if (ch?.officeOnly && !isOfficeRole(meta.role)) continue;
        sendWs(sock, { type: eventType, message: msg });
      }
    }
  }

  function dispatchNotificationsForMessage(
    msg: ReturnType<typeof mapChatMessageRow>,
    channelLabel: string,
    replyParentSenderUid?: string
  ) {
    if (msg.deliveryStatus !== 'sent' || msg.channelId === 'ai_copilot') return;
    const dm = parseDmParticipants(msg.channelId);
    const activeUsers = sqlite
      .prepare("SELECT uid, username, role FROM users WHERE active = 1 AND role != 'pending'")
      .all() as Array<{ uid: string; username: string; role: UserRole }>;

    const ch = CHAT_CHANNELS.find((c) => c.id === msg.channelId);
    const bodyLower = msg.body.toLowerCase();
    const excerpt = msg.body.slice(0, 140);
    const now = new Date().toISOString();

    const recipients: Array<{ uid: string; kind: 'reply' | 'direct' | 'channel' | 'mention' }> = [];

    if (dm) {
      const targetUid = dm[0] === msg.senderUid ? dm[1] : dm[0];
      if (targetUid && targetUid !== msg.senderUid) {
        recipients.push({
          uid: targetUid,
          kind: msg.replyToId ? 'reply' : 'direct',
        });
      }
    } else if (ch) {
      for (const u of activeUsers) {
        if (u.uid === msg.senderUid) continue;
        if (ch.officeOnly && !isOfficeRole(u.role)) continue;
        let kind: 'reply' | 'mention' | 'channel' = 'channel';
        if (replyParentSenderUid && u.uid === replyParentSenderUid) {
          kind = 'reply';
        } else if (
          (u.username && bodyLower.includes(`@${u.username.toLowerCase()}`)) ||
          bodyLower.includes(`@${u.role.toLowerCase()}`) ||
          bodyLower.includes('@all')
        ) {
          kind = 'mention';
        }
        recipients.push({ uid: u.uid, kind });
      }
    }

    if (recipients.length === 0) return;

    const insertStmt = sqlite.prepare(
      `INSERT INTO chat_notifications (
        id, recipient_uid, sender_uid, sender_name, sender_role,
        channel_id, channel_label, message_id, excerpt, kind, read, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    );

    const created: Array<ReturnType<typeof mapNotificationRow>> = [];
    for (const r of recipients) {
      const notifId = makeUid('ntf');
      insertStmt.run(
        notifId,
        r.uid,
        msg.senderUid,
        msg.senderName,
        msg.senderRole,
        msg.channelId,
        channelLabel,
        msg.id,
        excerpt,
        r.kind,
        now
      );
      created.push({
        id: notifId,
        recipientUid: r.uid,
        senderUid: msg.senderUid,
        senderName: msg.senderName,
        senderRole: msg.senderRole,
        channelId: msg.channelId,
        channelLabel,
        messageId: msg.id,
        excerpt,
        kind: r.kind,
        read: false,
        createdAt: now,
      });
    }

    for (const notif of created) {
      sendToUid(notif.recipientUid, { type: 'notification:new', notification: notif });
    }
  }

  function emitSystemNotifications(params: {
    recipientUids: string[];
    senderUid: string;
    senderName: string;
    senderRole: ActiveRole;
    channelId: string;
    channelLabel: string;
    messageId: string;
    excerpt: string;
    kind: 'request' | 'approval' | 'direct';
  }) {
    const uniqueRecipients = Array.from(
      new Set(params.recipientUids.filter((uid) => uid && uid !== params.senderUid))
    );
    if (uniqueRecipients.length === 0) return;

    const now = new Date().toISOString();
    const cleanExcerpt = params.excerpt.trim().slice(0, 140);
    const stmt = sqlite.prepare(
      `INSERT INTO chat_notifications (
        id, recipient_uid, sender_uid, sender_name, sender_role,
        channel_id, channel_label, message_id, excerpt, kind, read, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    );

    for (const recipientUid of uniqueRecipients) {
      const notifId = makeUid('ntf');
      stmt.run(
        notifId,
        recipientUid,
        params.senderUid,
        params.senderName,
        params.senderRole,
        params.channelId,
        params.channelLabel,
        params.messageId,
        cleanExcerpt,
        params.kind,
        now
      );
      sendToUid(recipientUid, {
        type: 'notification:new',
        notification: {
          id: notifId,
          recipientUid,
          senderUid: params.senderUid,
          senderName: params.senderName,
          senderRole: params.senderRole,
          channelId: params.channelId,
          channelLabel: params.channelLabel,
          messageId: params.messageId,
          excerpt: cleanExcerpt,
          kind: params.kind,
          read: false,
          createdAt: now,
        },
      });
    }
  }

  function handleRecordNotifications(params: {
    user: AuthUserRecord;
    collection: string;
    id: string;
    previousData: Record<string, unknown> | null;
    savedData: Record<string, unknown>;
  }) {
    const { user, collection, id, previousData, savedData } = params;
    if (user.role === 'pending') return;
    const senderRole = user.role as ActiveRole;

    try {
      if (collection === 'moneyRequests') {
        const title = String(savedData.title || 'Money Request').trim();
        const currency = String(savedData.currency || 'USD');
        const amount = Number(savedData.amount || 0).toFixed(2);
        const prevStatus = String(previousData?.status || '');
        const nextStatus = String(savedData.status || 'pending');

        if (!previousData && nextStatus === 'pending') {
          const approvers = sqlite
            .prepare("SELECT uid FROM users WHERE active = 1 AND role IN ('finance', 'admin')")
            .all() as Array<{ uid: string }>;
          emitSystemNotifications({
            recipientUids: approvers.map((r) => r.uid),
            senderUid: user.uid,
            senderName: user.displayName,
            senderRole,
            channelId: 'page:requests',
            channelLabel: 'Money Request · Needs Approval',
            messageId: id,
            excerpt: `${title} (${currency} ${amount})`,
            kind: 'request',
          });
        } else if (
          previousData &&
          prevStatus !== nextStatus &&
          (nextStatus === 'approved' || nextStatus === 'declined')
        ) {
          const requesterUid = String(savedData.requestedByUid || '');
          const verb = nextStatus === 'approved' ? 'Approved' : 'Declined';
          emitSystemNotifications({
            recipientUids: requesterUid ? [requesterUid] : [],
            senderUid: user.uid,
            senderName: user.displayName,
            senderRole,
            channelId: 'page:requests',
            channelLabel: `Request ${verb}`,
            messageId: id,
            excerpt: `${verb}: ${title} (${currency} ${amount})`,
            kind: 'approval',
          });
        }
        return;
      }

      if (collection === 'documents') {
        const docNumber = String(savedData.docNumber || 'DOC').trim();
        const title = String(savedData.title || 'Company Document').trim();
        const prevStatus = String(previousData?.approvalStatus || 'stored');
        const nextStatus = String(savedData.approvalStatus || 'stored');

        if (nextStatus === 'pending_md_approval' && prevStatus !== 'pending_md_approval') {
          const admins = sqlite
            .prepare("SELECT uid FROM users WHERE active = 1 AND role = 'admin'")
            .all() as Array<{ uid: string }>;
          const urgency = String(savedData.approvalUrgency || '') === 'urgent' ? '[URGENT] ' : '';
          emitSystemNotifications({
            recipientUids: admins.map((r) => r.uid),
            senderUid: user.uid,
            senderName: user.displayName,
            senderRole,
            channelId: 'page:documents',
            channelLabel: 'MD Approval & Signature Requested',
            messageId: id,
            excerpt: `${urgency}${docNumber}: ${title}`,
            kind: 'approval',
          });
        } else if (
          previousData &&
          prevStatus !== nextStatus &&
          (nextStatus === 'approved_signed' || nextStatus === 'declined')
        ) {
          const submitterUid = String(savedData.submittedForApprovalByUid || '');
          const uploaderUid = String(savedData.uploadedByUid || '');
          const label =
            nextStatus === 'approved_signed' ? 'Document Signed & Approved' : 'Document Declined';
          const verb = nextStatus === 'approved_signed' ? 'Signed & approved' : 'Declined';
          emitSystemNotifications({
            recipientUids: [submitterUid, uploaderUid],
            senderUid: user.uid,
            senderName: user.displayName,
            senderRole,
            channelId: 'page:documents',
            channelLabel: label,
            messageId: id,
            excerpt: `${verb}: ${docNumber} — ${title}`,
            kind: 'approval',
          });
        }
      }
    } catch {
      // Non-fatal notification failure
    }
  }

  wss.on('connection', (ws) => {
    let authedUid: string | null = null;
    const authTimer = setTimeout(() => {
      if (!authedUid) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 10000);

    ws.on('message', (raw) => {
      let msg: Record<string, unknown> = {};
      try {
        msg = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'auth') {
        const token = String(msg.token || '').trim();
        if (!token) {
          ws.close(4001, 'Missing token');
          return;
        }
        const tokenHash = hashToken(token);
        const row = sqlite
          .prepare(
            `SELECT u.uid, u.role, u.active, s.expires_at
             FROM sessions s
             JOIN users u ON u.uid = s.uid
             WHERE s.token_hash = ?`
          )
          .get(tokenHash) as
          | { uid: string; role: UserRole; active: number; expires_at: string }
          | undefined;

        if (!row || Number(row.active) !== 1 || row.role === 'pending' || row.expires_at < new Date().toISOString()) {
          ws.close(4003, 'Unauthorized');
          return;
        }

        clearTimeout(authTimer);
        authedUid = row.uid;
        socketMeta.set(ws, { uid: row.uid, role: row.role });
        let set = userSockets.get(row.uid);
        if (!set) {
          set = new Set();
          userSockets.set(row.uid, set);
        }
        set.add(ws);
        sendWs(ws, { type: 'auth:ok', uid: row.uid, onlineUids: getOnlineUids() });
        broadcastPresence();
      } else if (msg.type === 'ping') {
        sendWs(ws, { type: 'pong' });
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (authedUid) {
        const set = userSockets.get(authedUid);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            userSockets.delete(authedUid);
          }
        }
        broadcastPresence();
      }
    });
  });

  httpServer.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath === '/ws/chat') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  // Server-side scheduled / reserved message dispatcher (checks every 15s)
  const scheduledDispatcher = setInterval(() => {
    try {
      const now = new Date().toISOString();
      const dueRows = sqlite
        .prepare(
          `SELECT * FROM chat_messages
           WHERE delivery_status = 'reserved_draft' AND scheduled_for != '' AND scheduled_for <= ?`
        )
        .all(now) as Array<Record<string, unknown>>;

      for (const row of dueRows) {
        const id = String(row.id);
        sqlite
          .prepare(
            `UPDATE chat_messages
             SET delivery_status = 'sent', scheduled_for = '', updated_at = ?
             WHERE id = ?`
          )
          .run(now, id);
        const updatedRow = sqlite.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id) as Record<
          string,
          unknown
        >;
        if (!updatedRow) continue;
        const msg = mapChatMessageRow(updatedRow);
        const ch = CHAT_CHANNELS.find((c) => c.id === msg.channelId);
        const label = ch ? ch.name : 'Direct Message';
        broadcastChatEvent('chat:updated', msg);
        let parentUid: string | undefined;
        if (msg.replyToId) {
          const p = sqlite
            .prepare('SELECT sender_uid FROM chat_messages WHERE id = ?')
            .get(msg.replyToId) as { sender_uid?: string } | undefined;
          parentUid = p?.sender_uid;
        }
        dispatchNotificationsForMessage(msg, label, parentUid);
      }
    } catch (err) {
      console.error('Scheduled message dispatcher error:', err);
    }
  }, 15000);
  scheduledDispatcher.unref();

  app.get('/api/chat/colleagues', requireAuth, requireActiveUser, (_req, res) => {
    const rows = sqlite
      .prepare(
        `SELECT uid, display_name, username, email, role
         FROM users
         WHERE active = 1 AND role != 'pending'
         ORDER BY display_name ASC`
      )
      .all() as Array<Record<string, unknown>>;
    const onlineSet = new Set(getOnlineUids());
    const colleagues = rows.map((r) => ({
      uid: String(r.uid),
      displayName: String(r.display_name),
      username: String(r.username || ''),
      email: String(r.email),
      role: String(r.role) as ActiveRole,
      online: onlineSet.has(String(r.uid)),
    }));
    res.json({ colleagues, onlineUids: getOnlineUids() });
  });

  app.get('/api/chat/channels', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const channels = CHAT_CHANNELS.filter((c) => !c.officeOnly || isOfficeRole(user.role));
    res.json({ channels });
  });

  app.get('/api/chat/messages', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const reservedOnly = String(req.query.reservedOnly || '') === '1';
    const channelId = String(req.query.channelId || 'operations');

    if (reservedOnly) {
      const rows = sqlite
        .prepare('SELECT * FROM chat_messages ORDER BY created_at DESC LIMIT 250')
        .all() as Array<Record<string, unknown>>;
      const filtered = rows
        .map(mapChatMessageRow)
        .filter((m) => {
          const access = canAccessChatChannel(user, m.channelId);
          if (!access.ok) return false;
          if (m.channelId === 'ai_copilot' && m.senderUid !== user.uid) return false;
          if (m.deliveryStatus === 'reserved_draft') return m.senderUid === user.uid;
          return m.isTeamReserved || m.reservedByUids.includes(user.uid);
        });
      res.json({ messages: filtered });
      return;
    }

    const access = canAccessChatChannel(user, channelId);
    if (!access.ok) {
      res.status(403).json({ error: access.reason || 'Access denied to channel.' });
      return;
    }

    const rows = sqlite
      .prepare('SELECT * FROM chat_messages WHERE channel_id = ? ORDER BY created_at ASC LIMIT 250')
      .all(channelId) as Array<Record<string, unknown>>;
    const messages = rows
      .map(mapChatMessageRow)
      .filter((m) => {
        if (m.channelId === 'ai_copilot' && m.senderUid !== user.uid) return false;
        if (m.deliveryStatus === 'reserved_draft' && m.senderUid !== user.uid) return false;
        return true;
      });

    res.json({ messages });
  });

  app.post('/api/chat/messages', requireAuth, requireActiveUser, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const channelId = String(req.body?.channelId || '').trim();
    const body = String(req.body?.body || '').trim().slice(0, 2000);
    const replyToId = String(req.body?.replyToId || '').trim();
    const reservePin = Boolean(req.body?.reservePin);
    const reservedNote = String(req.body?.reservedNote || '').trim().slice(0, 240);
    const holdAsDraft = Boolean(req.body?.holdAsDraft);
    const scheduledFor = String(req.body?.scheduledFor || '').trim().slice(0, 64);

    if (!channelId || !body) {
      res.status(400).json({ error: 'Channel and message text are required.' });
      return;
    }

    const access = canAccessChatChannel(user, channelId);
    if (!access.ok) {
      res.status(403).json({ error: access.reason || 'Access denied.' });
      return;
    }

    let recipientUid = '';
    let recipientName = '';
    const dm = parseDmParticipants(channelId);
    if (dm) {
      recipientUid = dm[0] === user.uid ? dm[1] : dm[0];
      const targetRow = sqlite
        .prepare('SELECT uid, display_name, active, role FROM users WHERE uid = ?')
        .get(recipientUid) as { uid: string; display_name: string; active: number; role: UserRole } | undefined;
      if (!targetRow || Number(targetRow.active) !== 1 || targetRow.role === 'pending') {
        res.status(404).json({ error: 'Recipient user is unavailable.' });
        return;
      }
      recipientName = targetRow.display_name;
    }

    let replyToSenderName = '';
    let replyToExcerpt = '';
    let replyParentUid: string | undefined;
    if (replyToId) {
      const parent = sqlite
        .prepare(
          'SELECT id, channel_id, sender_uid, sender_name, body, delivery_status FROM chat_messages WHERE id = ?'
        )
        .get(replyToId) as
        | {
            id: string;
            channel_id: string;
            sender_uid: string;
            sender_name: string;
            body: string;
            delivery_status: string;
          }
        | undefined;
      if (
        !parent ||
        parent.channel_id !== channelId ||
        (parent.delivery_status === 'reserved_draft' && parent.sender_uid !== user.uid)
      ) {
        res.status(400).json({ error: 'Parent message for reply not found in this conversation.' });
        return;
      }
      replyToSenderName = parent.sender_name;
      replyToExcerpt = parent.body.slice(0, 120);
      replyParentUid = parent.sender_uid;
    }

    const now = new Date().toISOString();
    const deliveryStatus = holdAsDraft || (scheduledFor && scheduledFor > now) ? 'reserved_draft' : 'sent';
    const id = makeUid('msg');
    const reservedByUids = reservePin ? [user.uid] : [];
    const isTeamReserved = reservePin && !holdAsDraft && !dm ? 1 : 0;

    sqlite
      .prepare(
        `INSERT INTO chat_messages (
          id, channel_id, sender_uid, sender_name, sender_role,
          recipient_uid, recipient_name, body, kind,
          reply_to_id, reply_to_sender_name, reply_to_excerpt,
          reserved_by_uids, is_team_reserved, reserved_note, scheduled_for, delivery_status,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'text', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        channelId,
        user.uid,
        user.displayName,
        user.role,
        recipientUid,
        recipientName,
        body,
        replyToId,
        replyToSenderName,
        replyToExcerpt,
        JSON.stringify(reservedByUids),
        isTeamReserved,
        reservedNote,
        deliveryStatus === 'reserved_draft' ? scheduledFor : '',
        deliveryStatus,
        now,
        now
      );

    const insertedRow = sqlite.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id) as Record<
      string,
      unknown
    >;
    const message = mapChatMessageRow(insertedRow);
    broadcastChatEvent('chat:message', message);

    if (deliveryStatus === 'sent') {
      dispatchNotificationsForMessage(message, access.label, replyParentUid);
    }

    res.json({ message });
  });

  app.post('/api/chat/messages/:id/reserve', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const id = String(req.params.id || '');
    const row = sqlite.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const existing = mapChatMessageRow(row);
    const access = canAccessChatChannel(user, existing.channelId);
    if (!access.ok) {
      res.status(403).json({ error: access.reason || 'Access denied.' });
      return;
    }
    if (existing.channelId === 'ai_copilot' && existing.senderUid !== user.uid) {
      res.status(403).json({ error: 'Private AI assistant conversations cannot be accessed by other users.' });
      return;
    }
    if (existing.deliveryStatus === 'reserved_draft' && existing.senderUid !== user.uid) {
      res.status(403).json({ error: 'Reserved drafts are private to their author.' });
      return;
    }

    const scope = String(req.body?.scope || 'personal'); // 'personal' | 'team'
    const reserved = typeof req.body?.reserved === 'boolean' ? req.body.reserved : undefined;
    const note = typeof req.body?.reservedNote === 'string' ? req.body.reservedNote.trim().slice(0, 240) : existing.reservedNote || '';
    const now = new Date().toISOString();

    let nextPersonal = [...existing.reservedByUids];
    let nextTeam = existing.isTeamReserved;

    if (scope === 'team' && !existing.channelId.startsWith('dm:') && existing.channelId !== 'ai_copilot') {
      if (isOfficeRole(user.role) || existing.senderUid === user.uid) {
        nextTeam = reserved !== undefined ? reserved : !existing.isTeamReserved;
      }
    }

    const hasMe = nextPersonal.includes(user.uid);
    const targetPersonal = reserved !== undefined ? reserved : !hasMe;
    if (targetPersonal && !hasMe) nextPersonal.push(user.uid);
    if (!targetPersonal && hasMe) nextPersonal = nextPersonal.filter((u) => u !== user.uid);

    sqlite
      .prepare(
        `UPDATE chat_messages
         SET reserved_by_uids = ?, is_team_reserved = ?, reserved_note = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(JSON.stringify(nextPersonal), nextTeam ? 1 : 0, note, now, id);

    const updatedRow = sqlite.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id) as Record<
      string,
      unknown
    >;
    const updated = mapChatMessageRow(updatedRow);
    broadcastChatEvent('chat:updated', updated);
    res.json({ message: updated });
  });

  app.post('/api/chat/messages/:id/release', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const id = String(req.params.id || '');
    const row = sqlite.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const existing = mapChatMessageRow(row);
    const access = canAccessChatChannel(user, existing.channelId);
    if (!access.ok) {
      res.status(403).json({ error: access.reason || 'Access denied.' });
      return;
    }
    if (existing.senderUid !== user.uid) {
      res.status(403).json({ error: 'Only the sender can release this reserved draft.' });
      return;
    }
    if (existing.deliveryStatus === 'sent') {
      res.json({ message: existing });
      return;
    }

    const now = new Date().toISOString();
    sqlite
      .prepare(
        `UPDATE chat_messages
         SET delivery_status = 'sent', scheduled_for = '', created_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(now, now, id);

    const updatedRow = sqlite.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id) as Record<
      string,
      unknown
    >;
    const updated = mapChatMessageRow(updatedRow);
    broadcastChatEvent('chat:updated', updated);
    let parentUid: string | undefined;
    if (updated.replyToId) {
      const p = sqlite
        .prepare('SELECT sender_uid FROM chat_messages WHERE id = ?')
        .get(updated.replyToId) as { sender_uid?: string } | undefined;
      parentUid = p?.sender_uid;
    }
    dispatchNotificationsForMessage(updated, access.label, parentUid);
    res.json({ message: updated });
  });

  app.delete('/api/chat/messages/:id', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const id = String(req.params.id || '');
    const row = sqlite.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const existing = mapChatMessageRow(row);
    const access = canAccessChatChannel(user, existing.channelId);
    if (!access.ok) {
      res.status(403).json({ error: access.reason || 'Access denied.' });
      return;
    }
    const isPrivateConversation =
      existing.channelId.startsWith('dm:') ||
      existing.channelId === 'ai_copilot' ||
      existing.deliveryStatus === 'reserved_draft';
    if (existing.senderUid !== user.uid && (isPrivateConversation || user.role !== 'admin')) {
      res.status(403).json({
        error: isPrivateConversation
          ? 'Private messages can only be deleted by the sender.'
          : 'Only the sender or Admin can delete a team channel message.',
      });
      return;
    }
    sqlite.prepare('DELETE FROM chat_messages WHERE id = ?').run(id);
    sqlite.prepare('DELETE FROM chat_notifications WHERE message_id = ?').run(id);
    if (existing.deliveryStatus === 'reserved_draft' || existing.channelId === 'ai_copilot') {
      sendToUid(existing.senderUid, { type: 'chat:deleted', id, channelId: existing.channelId });
    } else {
      const dm = parseDmParticipants(existing.channelId);
      if (dm) {
        sendToUid(dm[0], { type: 'chat:deleted', id, channelId: existing.channelId });
        if (dm[1] !== dm[0]) {
          sendToUid(dm[1], { type: 'chat:deleted', id, channelId: existing.channelId });
        }
      } else {
        const ch = CHAT_CHANNELS.find((c) => c.id === existing.channelId);
        for (const [, set] of userSockets.entries()) {
          for (const sock of set) {
            const meta = socketMeta.get(sock);
            if (!meta) continue;
            if (ch?.officeOnly && !isOfficeRole(meta.role)) continue;
            sendWs(sock, { type: 'chat:deleted', id, channelId: existing.channelId });
          }
        }
      }
    }
    res.json({ ok: true });
  });

  app.get('/api/chat/notifications', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const rows = sqlite
      .prepare(
        `SELECT * FROM chat_notifications
         WHERE recipient_uid = ?
         ORDER BY created_at DESC
         LIMIT 50`
      )
      .all(user.uid) as Array<Record<string, unknown>>;
    const notifications = rows.map(mapNotificationRow);
    const unreadRow = sqlite
      .prepare('SELECT COUNT(*) as cnt FROM chat_notifications WHERE recipient_uid = ? AND read = 0')
      .get(user.uid) as { cnt?: number } | undefined;
    res.json({
      notifications,
      unreadCount: Number(unreadRow?.cnt || 0),
    });
  });

  app.post('/api/chat/notifications/read', requireAuth, requireActiveUser, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const notificationId = String(req.body?.notificationId || '').trim();
    const channelId = String(req.body?.channelId || '').trim();
    const all = Boolean(req.body?.all);

    if (all) {
      sqlite.prepare('UPDATE chat_notifications SET read = 1 WHERE recipient_uid = ?').run(user.uid);
    } else if (channelId) {
      sqlite
        .prepare('UPDATE chat_notifications SET read = 1 WHERE recipient_uid = ? AND channel_id = ?')
        .run(user.uid, channelId);
    } else if (notificationId) {
      sqlite
        .prepare('UPDATE chat_notifications SET read = 1 WHERE recipient_uid = ? AND id = ?')
        .run(user.uid, notificationId);
    }

    const unreadRow = sqlite
      .prepare('SELECT COUNT(*) as cnt FROM chat_notifications WHERE recipient_uid = ? AND read = 0')
      .get(user.uid) as { cnt?: number } | undefined;
    res.json({ ok: true, unreadCount: Number(unreadRow?.cnt || 0) });
  });

  app.post('/api/ai/chat', requireAuth, requireActiveUser, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const mode = String(req.body?.mode || 'assist'); // 'assist' | 'draft_reply' | 'summarize'
    const prompt = String(req.body?.prompt || '').trim().slice(0, 2000);
    const channelId = String(req.body?.channelId || 'ai_copilot').trim();
    const targetMessage = String(req.body?.targetMessage || '').trim().slice(0, 1200);
    const targetSender = String(req.body?.targetSender || '').trim().slice(0, 120);
    const saveToAiChannel = Boolean(req.body?.saveToAiChannel);

    if (!prompt && mode === 'assist') {
      res.status(400).json({ error: 'Enter a question or prompt for Cliff AI Assistant.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Gemini AI is not yet active because GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const { companyName } = getCompanySettings();
    const systemInstruction = `You are Cliff AI Assistant for ${companyName}, a private security operations company in Zimbabwe operating in USD and ZiG. Current user: ${user.displayName} (role: ${user.role}).
Be concise, practical, and professional. Use plain text with clean bullet points when helpful. Never invent payroll numbers, invoice totals, or claim actions were executed in the database unless the user enters them. Support Zimbabwe security ops context: guard rosters (Harare pool vs fixed sites), NSSA, PAYE, 3% AIDS Levy, SHEQ risk assessments, fire drills, PRAZ tenders, and client communication.`;

    let fullInput = prompt;
    if (mode === 'draft_reply') {
      fullInput = `Draft a clear, polite, concise reply from ${user.displayName} (${user.role}) to this colleague message from ${targetSender || 'a team member'}:\n"${targetMessage}"\n${prompt ? `Extra guidance: ${prompt}` : 'Keep it under 3 sentences and ready to send in team chat.'}`;
    } else if (mode === 'summarize') {
      const access = canAccessChatChannel(user, channelId);
      if (!access.ok) {
        res.status(403).json({ error: access.reason || 'Access denied.' });
        return;
      }
      const recentRows = (
        channelId === 'ai_copilot'
          ? sqlite
              .prepare(
                `SELECT sender_name, sender_role, body, created_at
                 FROM chat_messages
                 WHERE channel_id = 'ai_copilot' AND sender_uid = ? AND delivery_status = 'sent'
                 ORDER BY created_at DESC LIMIT 20`
              )
              .all(user.uid)
          : sqlite
              .prepare(
                `SELECT sender_name, sender_role, body, created_at
                 FROM chat_messages
                 WHERE channel_id = ? AND delivery_status = 'sent'
                 ORDER BY created_at DESC LIMIT 20`
              )
              .all(channelId)
      ) as Array<{
        sender_name: string;
        sender_role: string;
        body: string;
        created_at: string;
      }>;
      const transcript = recentRows
        .reverse()
        .map((r) => `${r.sender_name} (${r.sender_role}): ${r.body}`)
        .join('\n');
      fullInput = transcript
        ? `Summarize key updates, decisions, and pending follow-up replies from this team chat thread in 3-5 concise bullets:\n\n${transcript}`
        : 'There are no sent messages in this channel yet.';
    } else if (saveToAiChannel) {
      // Include brief recent personal AI conversation context for continuity
      const historyRows = sqlite
        .prepare(
          `SELECT kind, body FROM chat_messages
           WHERE channel_id = 'ai_copilot' AND sender_uid = ?
           ORDER BY created_at DESC LIMIT 6`
        )
        .all(user.uid) as Array<{ kind: string; body: string }>;
      if (historyRows.length > 0) {
        const hist = historyRows
          .reverse()
          .map((h) => `${h.kind === 'ai_reply' ? 'Assistant' : user.displayName}: ${h.body}`)
          .join('\n');
        fullInput = `Recent conversation:\n${hist}\n\nUser request:\n${prompt}`;
      }
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: fullInput,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const replyText = (interaction.output_text || '').trim();
      if (!replyText) {
        res.status(502).json({ error: 'Gemini AI returned an empty response. Please try again.' });
        return;
      }

      if (saveToAiChannel) {
        const nowUser = new Date().toISOString();
        const userMsgId = makeUid('msg');
        sqlite
          .prepare(
            `INSERT INTO chat_messages (
              id, channel_id, sender_uid, sender_name, sender_role,
              recipient_uid, recipient_name, body, kind,
              reply_to_id, reply_to_sender_name, reply_to_excerpt,
              reserved_by_uids, is_team_reserved, reserved_note, scheduled_for, delivery_status,
              created_at, updated_at
            ) VALUES (?, 'ai_copilot', ?, ?, ?, '', '', ?, 'text', '', '', '', '[]', 0, '', '', 'sent', ?, ?)`
          )
          .run(userMsgId, user.uid, user.displayName, user.role, prompt, nowUser, nowUser);

        const nowAi = new Date(Date.now() + 2).toISOString();
        const aiMsgId = makeUid('msg');
        sqlite
          .prepare(
            `INSERT INTO chat_messages (
              id, channel_id, sender_uid, sender_name, sender_role,
              recipient_uid, recipient_name, body, kind,
              reply_to_id, reply_to_sender_name, reply_to_excerpt,
              reserved_by_uids, is_team_reserved, reserved_note, scheduled_for, delivery_status,
              created_at, updated_at
            ) VALUES (?, 'ai_copilot', ?, 'Cliff AI Assistant', ?, '', '', ?, 'ai_reply', ?, ?, ?, '[]', 0, '', '', 'sent', ?, ?)`
          )
          .run(
            aiMsgId,
            user.uid,
            user.role,
            replyText.slice(0, 4000),
            userMsgId,
            user.displayName,
            prompt.slice(0, 120),
            nowAi,
            nowAi
          );

        const uRow = sqlite.prepare('SELECT * FROM chat_messages WHERE id = ?').get(userMsgId) as Record<
          string,
          unknown
        >;
        const aRow = sqlite.prepare('SELECT * FROM chat_messages WHERE id = ?').get(aiMsgId) as Record<
          string,
          unknown
        >;
        const uMsg = mapChatMessageRow(uRow);
        const aMsg = mapChatMessageRow(aRow);
        broadcastChatEvent('chat:message', uMsg);
        broadcastChatEvent('chat:message', aMsg);
        res.json({ reply: replyText, userMessage: uMsg, aiMessage: aMsg });
        return;
      }

      res.json({ reply: replyText });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini AI request failed.';
      res.status(502).json({ error: msg });
    }
  });

  // --- Vite Dev Middleware / Static Production Assets ---
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Cliff Security Management server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    clearInterval(scheduledDispatcher);
    httpServer.close(() => {
      try {
        sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        sqlite.close();
      } catch {
        // ignore close errors during shutdown
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void startServer();
