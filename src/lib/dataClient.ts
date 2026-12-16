import { apiFetch, getCurrentAuthUser } from './authSession';

export const db = { kind: 'local-sqlite-api' } as const;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface DbErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
  };
}

export function handleDbError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const current = getCurrentAuthUser();
  const errInfo: DbErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: current?.uid ?? null,
      email: current?.email ?? null,
    },
    operationType,
    path,
  };
  console.error('Database Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Keep alias so existing catch handlers continue working seamlessly
export const handleFirestoreError = handleDbError;

export interface CollectionRef {
  kind: 'collection';
  name: string;
}

export interface DocRef {
  kind: 'doc';
  collection: string;
  id: string;
}

export type QueryConstraint =
  | { kind: 'where'; field: string; op: string; value: unknown }
  | { kind: 'limit'; value: number }
  | { kind: 'orderBy'; field: string; dir: 'asc' | 'desc' };

export interface QueryRef {
  kind: 'query';
  collection: string;
  filters: Array<{ field: string; op: string; value: unknown }>;
  limit?: number;
  orderBy?: { field: string; dir: 'asc' | 'desc' };
}

export interface DocSnapshot<T = Record<string, unknown>> {
  id: string;
  exists: () => boolean;
  data: () => T;
}

export interface QuerySnapshot<T = Record<string, unknown>> {
  docs: Array<DocSnapshot<T>>;
  empty: boolean;
  size: number;
}

// Simple listener registry for document updates (e.g. settings/company)
const docListeners = new Map<string, Set<() => void>>();

function notifyDocListeners(collectionName: string, id: string) {
  const key = `${collectionName}/${id}`;
  const set = docListeners.get(key);
  if (set) {
    set.forEach((cb) => cb());
  }
}

export function collection(_db: typeof db, name: string): CollectionRef {
  return { kind: 'collection', name };
}

export function doc(_db: typeof db, collectionName: string, id: string): DocRef {
  return { kind: 'doc', collection: collectionName, id };
}

export function where(field: string, op: string, value: unknown): QueryConstraint {
  return { kind: 'where', field, op, value };
}

export function limit(value: number): QueryConstraint {
  return { kind: 'limit', value };
}

export function orderBy(field: string, dir: 'asc' | 'desc' = 'asc'): QueryConstraint {
  return { kind: 'orderBy', field, dir };
}

export function query(
  target: CollectionRef | QueryRef,
  ...constraints: QueryConstraint[]
): QueryRef {
  const base: QueryRef =
    target.kind === 'collection'
      ? { kind: 'query', collection: target.name, filters: [] }
      : {
          kind: 'query',
          collection: target.collection,
          filters: [...target.filters],
          limit: target.limit,
          orderBy: target.orderBy,
        };

  for (const c of constraints) {
    if (c.kind === 'where') {
      base.filters.push({ field: c.field, op: c.op, value: c.value });
    } else if (c.kind === 'limit') {
      base.limit = c.value;
    } else if (c.kind === 'orderBy') {
      base.orderBy = { field: c.field, dir: c.dir };
    }
  }
  return base;
}

export async function getDoc<T = Record<string, unknown>>(ref: DocRef): Promise<DocSnapshot<T>> {
  const res = await apiFetch<{ exists: boolean; id: string; data: T | null }>(
    `/api/db/doc/${encodeURIComponent(ref.collection)}/${encodeURIComponent(ref.id)}`
  );
  return {
    id: res.id,
    exists: () => Boolean(res.exists && res.data !== null),
    data: () => (res.data ?? {}) as T,
  };
}

export async function getDocs<T = Record<string, unknown>>(
  target: CollectionRef | QueryRef
): Promise<QuerySnapshot<T>> {
  const payload =
    target.kind === 'collection'
      ? { collection: target.name, filters: [], limit: 500 }
      : {
          collection: target.collection,
          filters: target.filters,
          orderBy: target.orderBy,
          limit: target.limit ?? 500,
        };

  const res = await apiFetch<{ docs: Array<{ id: string; data: T }> }>('/api/db/query', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  const docs: Array<DocSnapshot<T>> = res.docs.map((item) => ({
    id: item.id,
    exists: () => true,
    data: () => item.data,
  }));

  return {
    docs,
    empty: docs.length === 0,
    size: docs.length,
  };
}

export async function setDoc(ref: DocRef, data: object): Promise<void> {
  await apiFetch(`/api/db/doc/${encodeURIComponent(ref.collection)}/${encodeURIComponent(ref.id)}`, {
    method: 'PUT',
    body: JSON.stringify({ data }),
  });
  notifyDocListeners(ref.collection, ref.id);
}

export async function updateDoc(ref: DocRef, data: object): Promise<void> {
  await apiFetch(`/api/db/doc/${encodeURIComponent(ref.collection)}/${encodeURIComponent(ref.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ data }),
  });
  notifyDocListeners(ref.collection, ref.id);
}

export async function deleteDoc(ref: DocRef): Promise<void> {
  await apiFetch(`/api/db/doc/${encodeURIComponent(ref.collection)}/${encodeURIComponent(ref.id)}`, {
    method: 'DELETE',
  });
  notifyDocListeners(ref.collection, ref.id);
}

export function writeBatch(_db: typeof db) {
  const ops: Array<{
    type: 'set' | 'update' | 'delete';
    collection: string;
    id: string;
    data?: object;
  }> = [];

  return {
    set(ref: DocRef, data: object) {
      ops.push({ type: 'set', collection: ref.collection, id: ref.id, data });
    },
    update(ref: DocRef, data: object) {
      ops.push({ type: 'update', collection: ref.collection, id: ref.id, data });
    },
    delete(ref: DocRef) {
      ops.push({ type: 'delete', collection: ref.collection, id: ref.id });
    },
    async commit() {
      if (ops.length === 0) return;
      await apiFetch('/api/db/batch', {
        method: 'POST',
        body: JSON.stringify({ ops }),
      });
      const seen = new Set<string>();
      for (const op of ops) {
        const key = `${op.collection}/${op.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          notifyDocListeners(op.collection, op.id);
        }
      }
    },
  };
}

export function onSnapshot<T = Record<string, unknown>>(
  ref: DocRef,
  onNext: (snap: DocSnapshot<T>) => void,
  onError?: (err: Error) => void
): () => void {
  const key = `${ref.collection}/${ref.id}`;
  let cancelled = false;

  const fetchLatest = async () => {
    try {
      const snap = await getDoc<T>(ref);
      if (!cancelled) onNext(snap);
    } catch (err) {
      if (!cancelled && onError) {
        onError(err instanceof Error ? err : new Error(String(err)));
      }
    }
  };

  let set = docListeners.get(key);
  if (!set) {
    set = new Set();
    docListeners.set(key, set);
  }
  const listener = () => {
    void fetchLatest();
  };
  set.add(listener);
  void fetchLatest();

  return () => {
    cancelled = true;
    set?.delete(listener);
  };
}
