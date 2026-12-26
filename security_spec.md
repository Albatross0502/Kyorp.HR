# KYORP Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Default-Deny Baseline**: Every unspecified collection path (including `test/connection`) denies all reads and writes.
2. **Verified Admin Only**: Admin privileges require `request.auth != null && request.auth.token.email_verified == true` AND either the bootstrapped owner email (`hardikgautam.2002@gmail.com`) OR an existing document at `/admins/{request.auth.uid}`. Client tokens or self-written roles never grant admin access.
3. **Zero PII Exposure**:
   - `/orders/{referenceId}`, `/enquiries/{referenceId}`, `/newsletterSubscribers/{emailHash}`, and `/sheetsOutbox/{eventId}` strictly forbid public `get` and `list`.
   - `/orderTracking/{lookupKey}` stores **no** email, phone, or street address. Public access is restricted to single-document `get` with a 64-character hex SHA-256 key (`sha256(REF:email)`). `list` is always denied.
4. **Authoritative Pricing & Shipping Invariant**: Every order creation must satisfy `subtotalINR >= 0`, `shippingINR == (subtotalINR >= 1999 ? 0 : 150)`, and `totalINR == subtotalINR + shippingINR`.
5. **Atomic Write Integrity**:
   - Creating `/orders/{referenceId}` requires `existsAfter(/orderTracking/{lookupKey})` in the same batch.
   - Creating `/orderTracking/{lookupKey}` requires `existsAfter(/orders/{referenceId})` in the same batch.
6. **Temporal & Immutability Integrity**:
   - `createdAt == request.time` and `updatedAt == request.time` on create.
   - `updatedAt == request.time` and immutable `createdAt`, `referenceId`, `kind`, `email`, `items`, totals on admin updates.
   - `activityLogs` are strictly append-only (no update or delete even for admins).
7. **No Secrets in Firestore or Client Bundle**: Integration settings store only the non-secret Apps Script `/exec` URL, label, Drive folder link, and boolean alert preference.

## 2. The "Dirty Dozen" Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated Order List Scraping**: `list /orders` without auth.
2. **Unauthenticated Enquiry Read**: `get /enquiries/KY-MSG-20261225-ABC123` without auth.
3. **Tracking Enumeration Attack**: `list /orderTracking` (even when authenticated as non-admin).
4. **Email Spoofing Admin Escalation**: `get /orders` with `email: "hardikgautam.2002@gmail.com"` and `email_verified: false`.
5. **Self-Assigned Admin Write**: Signed-in non-admin writes `/admins/{uid}` with `role: "super_admin"`.
6. **Shadow Field Injection on Order Create**: `create /orders/{ref}` adding `isPaid: true` (blocked by `hasOnly`).
7. **Shipping Fee Tampering**: `create /orders/{ref}` with `subtotalINR: 500, shippingINR: 0, totalINR: 500`.
8. **Orphaned Order Without Tracking Doc**: `create /orders/{ref}` without batch-creating `/orderTracking/{lookupKey}` (blocked by `existsAfter`).
9. **Value Poisoning on Catalog Override**: Non-admin or admin writing `priceINR: -10` or `status: "free"` to `/catalogOverrides/001`.
10. **Status Shortcutting on Order Create**: `create /orders/{ref}` with `status: "delivered"` instead of `"pending"`.
11. **Backdated Timestamp Attack**: `create /enquiries/{ref}` with client-supplied `createdAt: 2020-01-01T00:00:00Z`.
12. **Activity Log Tampering**: Admin attempts `delete /activityLogs/{id}` or `update /activityLogs/{id}`.
