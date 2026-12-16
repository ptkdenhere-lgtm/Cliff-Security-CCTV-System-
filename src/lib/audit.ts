import { getCurrentAuthUser } from '../lib/authSession';
import { db, doc, handleDbError, OperationType, setDoc } from './dataClient';
import { makeId, todayIso } from './format';

export async function logAudit(params: {
  actorName: string;
  actorRole: string;
  module: string;
  action: string;
  summary: string;
  targetId?: string;
}) {
  const user = getCurrentAuthUser();
  if (!user) return;
  const id = makeId('aud');
  const now = new Date().toISOString();
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      timestamp: now,
      date: todayIso(),
      actorUid: user.uid,
      actorName: (params.actorName || user.displayName || 'Staff').slice(0, 120),
      actorEmail: (user.email || 'unknown@cliffsecurity.co.zw').slice(0, 200),
      actorRole: params.actorRole.slice(0, 40),
      module: params.module.slice(0, 40),
      action: params.action.slice(0, 40),
      summary: params.summary.slice(0, 400),
      ...(params.targetId ? { targetId: params.targetId.slice(0, 128) } : {}),
    });
  } catch (error) {
    handleDbError(error, OperationType.CREATE, `auditLogs/${id}`);
  }
}
