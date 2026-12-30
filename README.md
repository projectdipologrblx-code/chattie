# Chattie — Initial Build

This repository contains the initial Cloudflare Workers + D1 + Durable Objects implementation foundation and a mobile-first vanilla JavaScript interface.

## Included now

- D1 schema for identities, credentials, Login Codes, recovery requests, reports, evidence, cases, actions, support requests, and audit events.
- Passwordless identity registration with a server-generated opaque bearer credential.
- Credential verification and logout/revocation.
- Optional 8–12 digit Login Code storage using PBKDF2-HMAC-SHA-256.
- Public unauthenticated support request intake.
- Durable Object conversation relay foundation with participant checks, WebSocket handling, message size validation, basic moderation rules, and independent two-second per-user slowmode.
- Mobile-first frontend shell.
- Separate Owner login and console (`/owner.html`), manual moderator appointment, per-moderator permissions, case handling APIs, temporary restrictions and audit log. See "Owner and moderators".

## Not yet production-complete

This is an initial engineering build, not a claim that every feature in the full product specification is finished.

The following require further implementation before public launch:

1. Atomic matching coordinator Durable Object and queue lifecycle.
2. Secure Login Code-based device replacement flow, attempt counters, and notification delivery.
3. Complete recovery verification and one-time recovery-link issuance/redemption workflow.
4. A moderator dashboard (moderator APIs exist, but there is no moderator screen yet), appeals, and filling cases from user reports.
5. Full report submission and evidence workflows.
6. Real-time Live Support rooms, staff assignment, screenshot processing, WebP conversion, and cleanup.
7. Production-grade language moderation for English, Filipino, and Taglish. The included rules are intentionally a tiny baseline, not an AI classifier.
8. Durable Object lifecycle/reconnection tests and security review.
9. Turnstile/rate-limiting configuration and abuse monitoring.
10. Data retention jobs and explicit evidence retention policies.

Do not expose this build publicly as a finished service until these items are completed and tested.

## Owner and moderators

Rules are defined in `readthis.md`.

### Owner setup

There is no Owner registration. The credential is held only in Worker secrets.

```bash
npm run owner:hash                              # enter a 16+ character password; prints salt:hash
npx wrangler secret put OWNER_USERNAME
npx wrangler secret put OWNER_PASSWORD_HASH     # paste the value after "OWNER_PASSWORD_HASH="
npm run db:remote                               # applies migration 0003
```

For local development put both values in `.dev.vars`. Then open `/owner.html`. Changing the hash signs out every Owner session.

### Security behaviour

- Session cookie: `__Host-`, HttpOnly, Secure, SameSite=Strict; 30-minute idle and 8-hour absolute limit. Only its SHA-256 hash is stored.
- State-changing Owner requests must carry the site's own `Origin`.
- Login limit: 5 attempts per IP (IPv6 /64) per 15-minute window, then locked until the window ends. After 50 attempts overall in a window, each network gets one attempt. A distributed attacker is slowed, not stopped, so use a long random password and consider Cloudflare Access or a WAF rule on `/api/admin/*`.
- Password hashing is PBKDF2-HMAC-SHA-256 at 100,000 iterations (the Workers limit). This is below current OWASP guidance for that algorithm, which is another reason to use a long random password. There is no second factor.
- `owner_audit_logs` is append-only (database triggers).

### Moderators

The Owner appoints an existing, active account by internal User ID. Moderators sign in with their ordinary Chattie credential; their role is re-read on every request. No moderator route can change roles or permissions.

| Permission | Allows |
| --- | --- |
| `reports.view` | Open cases assigned to them |
| `evidence.review` | Read evidence on assigned cases (logged) |
| `flags.review` | Read automated flags, including flagged text (logged) |
| `cases.note` | Add notes to assigned cases |
| `cases.assign` | List all cases; open (with `flags.review`), assign and transfer. This includes assigning a case to themselves |
| `restrictions.apply` | Restrict the subject of an assigned case for up to 72 hours per action; lift their own restrictions |
| `cases.resolve` | Resolve assigned cases |

Moderators cannot act on cases about themselves or restrict another moderator. The Owner may restrict for up to 720 hours per action and set accounts to active, suspended or banned.

### Moderator API

Send `Authorization: Bearer <credential>`.

- `GET /api/mod/me`, `GET /api/mod/moderators`, `GET /api/mod/flags`
- `GET /api/mod/cases`, `POST /api/mod/cases` `{flagId}`
- `GET /api/mod/cases/:id`, `GET /api/mod/cases/:id/evidence`
- `PUT /api/mod/cases/:id/assignee` `{userId | null}`
- `POST /api/mod/cases/:id/notes` `{note}`
- `POST` / `DELETE /api/mod/cases/:id/restrictions` `{hours, reason}`
- `POST /api/mod/cases/:id/resolve` `{resolution}`

## Requirements

- Node.js current LTS
- npm
- Cloudflare account
- Wrangler CLI (installed through the package manifest)

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create a D1 database:

   ```bash
   npx wrangler d1 create chattie-db
   ```

3. Put the returned database ID into `wrangler.jsonc`, replacing `REPLACE_WITH_D1_DATABASE_ID`.

4. Apply the migration locally:

   ```bash
   npm run db:local
   ```

5. For local development, copy `.dev.vars.example` to `.dev.vars` and set an appropriate `APP_ORIGIN`.

6. Start the local server:

   ```bash
   npm run dev
   ```

7. Apply the migration remotely after reviewing it:

   ```bash
   npm run db:remote
   ```

8. Deploy:

   ```bash
   npm run deploy
   ```

## Important implementation notes

- Never commit `.dev.vars` or real secrets.
- The Login Code is not returned by any API after it is set.
- The Login Code feature currently stores a verifier; full alternate-device authentication is not yet implemented.
- The current registration credential is returned once and held in browser `sessionStorage`. This is a development baseline, not the final persistent device-bound credential design.
- Do not claim end-to-end encryption. The server must inspect message plaintext for server-side moderation.
- Ordinary message content is not written to D1.
- The Durable Object example keeps active conversation state in memory. Production deployment needs a tested lifecycle and recovery design for active rooms.
- The current `/api/match/queue` endpoint is an explicit integration boundary, not a working matcher.

## Migrations and tests
Run `npm run db:local` or `npm run db:remote` (applies all migrations). Offline tests (Node 22+, no install needed): `npm run test:node`. They run the real Worker code and migrations against SQLite in Node, not against Cloudflare D1 or the Workers runtime.

## Session restoration (web client)

- The bearer token is kept in `sessionStorage`. It survives reloads in the same tab, and a failed `/api/me` check is retried when the network returns or on Start matching.
- It does not carry over to new tabs, and is normally lost when the tab or browser closes (some browsers restore it when reopening a closed tab). Users then sign in with username and Login Code; an identity without a Login Code cannot be recovered that way.
- Each account has one token. Signing in elsewhere replaces it.
- Longer persistence needs a security decision: storing the token in `localStorage` exposes it to any injected script for longer, while an HttpOnly cookie requires backend changes, including CSRF handling.
