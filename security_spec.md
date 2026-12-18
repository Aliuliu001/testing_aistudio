# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants & Access Model

1. **Default-Deny Global Gate:** All unmatched paths deny read and write (`allow read, write: if false;`).
2. **Pinned Owner Account (No First-User-Wins):** Only verified Google user `tuanngoctruong2710@gmail.com` (`request.auth.token.email == 'tuanngoctruong2710@gmail.com' && request.auth.token.email_verified == true`) can bootstrap/own the workspace, manage invite tokens, list members, revoke or unban members, or delete shared vocab documents.
3. **Verified Member Gate:** Reading or mutating `/workspaces/{workspaceId}/vocab/{vocabId}` or `/history/{historyId}` requires `isPinnedOwner()` OR an existing `/workspaces/{workspaceId}/members/{request.auth.uid}` document with `status == 'active'`.
4. **Revoked Member Lockout:** Revoking a member sets `status = 'revoked'` (never deletes the member doc). Because `members/{uid}` forbids `delete` (`allow delete: if false;`) and restricts `update` strictly to `isPinnedOwner()`, a revoked user loses all vocab/history access synchronously AND cannot self-delete or re-join via an active invite token. Only the pinned owner can unban (`status: 'active'`).
5. **Invite Secrecy & Anti-Enumeration:** `invites` forbids `list` (`allow list: if false;`) and restricts `get`/`create`/`update` strictly to `isPinnedOwner()`. Joining teachers cannot enumerate invite tokens; Firestore Rules validates `get(.../invites/$(joinedViaInviteToken)).data.active == true` directly on the server when creating `members/{request.auth.uid}`.
6. **Self-Only & Member-Only Join:** A non-owner creating `members/{memberUid}` MUST satisfy `memberUid == request.auth.uid`, `role == 'member'`, `status == 'active'`, and present an active invite token.
7. **Canonical Version & Immutable History:** Every `vocab` update MUST increment `version == existing().version + 1` and enforce `updatedAt == request.time`. `history` entries are append-only (`allow update, delete: if false;`) so historical Wayground URLs are never erased.
8. **Strict Schema & Size Guards:** Every write checks `hasAll` + `hasOnly` (blocking ghost/shadow fields), validates path IDs (`^[a-zA-Z0-9_-]+$`, `<= 128`), and bounds every string length.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return `PERMISSION_DENIED`)

1. **Unauthenticated read/write** (`auth = null`) on `/workspaces/shared/vocab/v_apple` → `PERMISSION_DENIED`.
2. **Signed-in non-member read/write** (`uid = stranger`, no `members/stranger`) on `/workspaces/shared/vocab/v_apple` → `PERMISSION_DENIED`.
3. **Email spoofing without verification** (`email = tuanngoctruong2710@gmail.com`, `email_verified = false`) trying to create workspace or read vocab → `PERMISSION_DENIED`.
4. **Outsider listing invites** (`uid = stranger` or `uid = teacher1`) running `LIST /workspaces/shared/invites` → `PERMISSION_DENIED`.
5. **Joining with disabled invite** (`invites/revoked_tok.active == false`) creating `members/teacher2` → `PERMISSION_DENIED`.
6. **Self-assigning owner role** (`uid = teacher2` with valid active invite) creating `members/teacher2` with `role: 'owner'` → `PERMISSION_DENIED`.
7. **Creating member doc for another UID** (`uid = teacher2` with valid active invite) creating `members/victim_uid` → `PERMISSION_DENIED`.
8. **Revoked member reading/writing vocab** (`members/revoked_user.status == 'revoked'`) on `/workspaces/shared/vocab/v_apple` → `PERMISSION_DENIED`.
9. **Revoked member self-deleting member doc to rejoin** (`uid = revoked_user` calling `DELETE /workspaces/shared/members/revoked_user`) → `PERMISSION_DENIED`.
10. **Revoked member updating own status back to active** (`uid = revoked_user` calling `UPDATE /workspaces/shared/members/revoked_user` with `status: 'active'` and active invite) → `PERMISSION_DENIED`.
11. **Teacher trying to manage invites or other members** (`uid = teacher1` with `role: 'member'`, `status: 'active'` calling `CREATE /workspaces/shared/invites/evil` or `UPDATE /workspaces/shared/members/teacher2`) → `PERMISSION_DENIED`.
12. **Shadow field / Version skip / History tamper** (active teacher writing `vocab` with extra ghost field `isAdmin: true`, OR updating `vocab` without `version == existing.version + 1`, OR calling `DELETE /workspaces/shared/vocab/v_apple/history/h1`) → `PERMISSION_DENIED`.
