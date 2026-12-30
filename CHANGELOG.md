# Changelog

## Initial build
- Created Cloudflare Workers application foundation.
- Added D1 identity and moderation schema.
- Added passwordless registration and credential verification.
- Added Login Code verifier storage.
- Added Durable Object WebSocket relay baseline.
- Added per-user two-second slowmode.
- Added mobile-first vanilla JavaScript interface.
- Documented incomplete integrations and deployment steps.

## Core chat integration (2026-12-30)
- Added matchmaking, authenticated chat WebSockets and Login Code login.
- Fixed: partner received the sender's internal User ID; room state was lost on hibernation; PBKDF2 exceeded the Workers limit; a Filipino threat pattern missed matches.
- Critical flags are stored with a 30-day expiry date (no cleanup job yet).
- Tested only with fakes in Node; not type-checked or run in Wrangler.

## Owner authentication and moderator management (2026-12-30)
- Added `readthis.md` to the project root as a requirement.
- Added separate Owner login, sessions, lockouts and console (`/owner.html`); no registration route.
- Added moderator appointment by internal User ID, seven enforced permissions, revocation, and Owner account status controls.
- Added case APIs (open from flag, assign, notes, evidence, resolve), temporary restrictions and append-only audit log. Migration `0003`.
- Restrictions, suspensions and bans block matching and chat, and end a conversation at the user's next message.
- Changed: internal User IDs are no longer returned to or shown to ordinary users.
- Replaced the unused `OWNER_BOOTSTRAP_SECRET` setting with `OWNER_USERNAME` and `OWNER_PASSWORD_HASH`.
- Verified in Node with SQLite (`npm run test:node`) and the Owner console in headless Chromium. Not run in Wrangler or real D1; type check was partial (Cloudflare types not installed); Vitest not run.

## 2026-12-30
- Added moderator dashboard (/mod) and hourly expired-flag cleanup.
- Still to do: user reporting and screenshots, appeals, evidence download, new permissions, legal holds.
- Added in-chat user reporting (verified messages, one per conversation, 5 per day). Screenshots and report-evidence retention still to do.
- Added appeals (migration 0004; apply before deploying). Restrictions created earlier cannot be appealed in-app.
- Added audited evidence download (new evidence.download permission; evidence.review remains the view permission).

- UI refresh: public homepage, sign-in only on Start matching, simpler chat and less text.
