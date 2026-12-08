# Cliff Security Management — Firestore Security Specification

## 1. Data Invariants
- Default-deny catch-all rule (`allow read, write: if false`).
- All write operations require `request.auth != null && request.auth.token.email_verified == true`.
- Roles (`admin`, `controller`, `hr`, `finance`) are looked up from `/users/{uid}` (never client claims). Bootstrapped admin email `ptkdenhere@gmail.com` requires `email_verified == true`.
- Users cannot self-assign privileged roles on registration; self-created non-admin profiles must be `role == 'pending'` and `active == false`, unless promoted by an Admin.
- `auditLogs` are append-only for active authenticated staff (`actorUid == request.auth.uid`), strictly **Admin-read-only**, and immutable (`update` and `delete` denied for all clients).
- `moneyRequests` can only be created with `status == 'pending'` and `requestedByUid == request.auth.uid`. Only `finance` or `admin` can transition `status` to `approved` or `declined`. Once terminal (`declined`), non-admins cannot alter status.
- Every string is length-bounded; every document ID is validated with `isValidId()` on single-doc operations; `invoices.items` array is strictly bounded (`<= 25`).
- PII (`users` profiles) is restricted to `isOwner(uid)` or `isAdmin()`.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated read** on `/staff/s1` -> denied (`request.auth == null`).
2. **Email spoof** where `email == 'ptkdenhere@gmail.com'` and `email_verified == false` -> denied.
3. **Self-assigned admin role** creating `/users/{uid}` with `role: 'admin'` -> denied.
4. **Privilege escalation update** where Controller updates own `/users/{uid}` `role` to `'admin'` -> denied.
5. **Shadow field injection** creating `/staff/s1` with extra key `isSuperUser: true` -> denied (`hasOnly`).
6. **Cross-role write** where HR attempts to create `/payrollRuns/2026-12` -> denied (only Finance/Admin).
7. **Cross-role write** where Controller attempts to create `/expenses/e1` -> denied (only Finance/Admin).
8. **Audit log tampering** where Finance attempts to read, update, or delete `/auditLogs/a1` -> denied.
9. **Audit actor spoofing** creating `/auditLogs/a1` with `actorUid != request.auth.uid` -> denied.
10. **Money request self-approval** where HR creates `/moneyRequests/r1` with `status: 'approved'` -> denied.
11. **Terminal state bypass** where Finance edits `amount` on a `declined` `/moneyRequests/r1` -> denied.
12. **ID & value poisoning** creating `/sites/` with a 200-character ID or 50-item array in `/invoices/inv1` -> denied.
