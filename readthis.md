# READ THIS — Chattie Owner Authentication & Moderator Management

Priority: Mandatory project requirement.

This document establishes the Owner authentication and moderator appointment rules. Follow these requirements when implementing administration, moderation, and access control.

## 1. Owner Authentication

The Owner uses a completely separate administrative login platform. This is independent of ordinary Chattie user authentication.

Requirements:
- Dedicated Owner login interface.
- Independent Owner username and password.
- No public Owner registration.
- Secure password hashing and verification.
- Server-side login attempt limits and temporary lockouts.
- Secure authentication tokens or sessions.
- Backend authorization on every administrative route and API.
- Significant authentication and administrative actions recorded in audit logs.

The Owner has full administrative authority over Chattie.

## 2. Manual Moderator Appointment

Moderators are appointed exclusively by the Owner.

There is no public moderator registration, automatic promotion, or self-assignment.

### Appointment workflow

1. Owner opens Moderator Management.
2. Owner enters or selects an existing Chattie internal User ID.
3. Backend verifies that the User ID belongs to a valid account.
4. Owner manually assigns the moderator role.
5. Owner configures that moderator's individual permissions.
6. The appointment and permission assignments are recorded in the audit log.

### Moderator management

The Owner can:
- Appoint moderators using existing internal User IDs.
- View currently appointed moderators.
- Modify individual moderator permissions.
- Revoke moderator appointments.
- Review moderator administrative activity.

Moderators cannot appoint other moderators, promote themselves, or grant themselves additional permissions.

## 3. Permission Enforcement

Moderator permissions must be enforced by the backend, not merely by hiding frontend controls.

Support granular permissions, such as:
- View assigned reports.
- Review submitted evidence.
- Review automated moderation flags.
- Add internal case notes.
- Assign or transfer cases, if authorized.
- Apply temporary restrictions, if authorized.
- Review appeals, if authorized.
- Resolve cases, if authorized.

The Owner retains authority to grant, modify, and revoke these permissions.

## 4. Identity and Privacy

- Use the permanent internal Chattie User ID to identify moderator accounts.
- Do not use usernames as the sole identity reference because usernames may change.
- Do not expose internal User IDs to ordinary users.
- Do not merge Owner credentials with ordinary Chattie account credentials.
- Never store plaintext passwords or authentication tokens.
- Do not log passwords, tokens, or other authentication secrets.

## 5. Audit Requirements

Record significant events, including:
- Owner login successes and failures, without recording credentials.
- Moderator appointments and removals.
- Moderator permission changes.
- Administrative actions performed by moderators.
- Changes to case assignments and decisions.
- Evidence access and downloads.

Audit records must be protected against modification by ordinary moderators.

## 6. Implementation Instructions

Before implementing this system:
1. Inspect the existing repository and database schema.
2. Reuse existing authentication, moderation, and audit infrastructure where appropriate.
3. Avoid creating duplicate tables or parallel permission systems.
4. Add migrations only when necessary.
5. Protect all administrative endpoints with server-side authorization.
6. Test Owner isolation, moderator appointment, permission boundaries, revocation, and audit logging.

Do not replace the existing Chattie architecture or modify unrelated functionality.

These requirements are mandatory and must be reflected in the implementation and project documentation.
