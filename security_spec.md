# CampusNav Security Specification (Payload-First TDD)

## 1. Data Invariants
1. Admin privileges (`admins/{uid}`) can only be granted by an existing admin or the initial verified project owner email (`amruthsu725@gmail.com` with `email_verified == true`).
2. User profile PII (`users/{uid}`) is strictly readable and writable only by the owning user or an admin.
3. Permanent building structure (`buildings`, `nodes`, `edges`) is writable strictly by admins. Users never overwrite the original floor plan.
4. User-submitted facilities (`facilities/{id}`) always start as `status: 'pending'`, `isAccessible: false`, and `accessibilityVerified: false`. Uploading a photo or selecting "ramp" never automatically marks a facility accessible.
5. Only admins can approve/reject facilities, verify accessibility properties, or approve/reject photos.
6. Blockage reports (`blockageReports/{id}`) can only be created when the building's `emergencyState/{buildingId}.emergencyMode == true`. Their `autoApplied` flag must match the active building emergency policy (`immediate_block` vs `require_approval`).
7. Audit logs (`facilityAudit/{id}`) are append-only and cannot be updated or deleted.
8. Every document ID matches `^[a-zA-Z0-9_\-]+$` (<= 128 chars), every string enforces `.size()` limits, every list enforces a bounded `.size()`, and every mutation uses `affectedKeys().hasOnly(...)`.

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. **Self-assign admin** (`admins/attackerUid` with `role: 'super_admin'`, non-admin email).
2. **Spoofed admin email** (`email: 'amruthsu725@gmail.com'`, `email_verified: false`).
3. **Read another user's PII** (`get /users/otherUid`).
4. **Role escalation in profile** (`update /users/myUid` setting `role: 'admin'`).
5. **Non-admin building edit** (`update /buildings/block-a` as regular user).
6. **Fake verified facility on create** (`create /facilities/f1` with `status: 'approved'` and `accessibilityVerified: true` as regular user).
7. **Shadow ghost field on facility** (`create /facilities/f1` with extra key `isAdminApproved: true`).
8. **Modify approved facility as non-admin** (`update /facilities/fApproved` as original submitter).
9. **Report blockage outside emergency mode** (`create /blockageReports/r1` when `emergencyMode == false`).
10. **Spoof `autoApplied: true` under `require_approval` policy** (`create /blockageReports/r1`).
11. **Mutate or delete audit history** (`delete /facilityAudit/a1`).
12. **ID poisoning / oversized string** (`create /facilities/${'a'.repeat(300)}` or `description` > 600 chars).
