# Chattie Roadmap

## Phase 1 — Foundation
- [x] Workers entry point
- [x] D1 initial schema
- [x] Passwordless registration credential
- [x] Credential verification and revocation
- [x] Login Code verifier storage
- [x] Durable Object WebSocket relay foundation
- [x] Two-second per-user slowmode foundation
- [x] Mobile-first UI shell

## Phase 2 — Identity security
- [ ] Device authorization request/approval
- [ ] Login Code alternate-device authentication
- [ ] Failed-attempt counters and lockouts
- [ ] Recovery code setup and verification
- [ ] One-time recovery link lifecycle
- [ ] Security notifications

## Phase 3 — Matching and chat
- [ ] Atomic matchmaking coordinator DO
- [ ] Conversation assignment and cancellation
- [ ] Reconnection and participant departure handling
- [ ] Report message/context flow
- [ ] Slowmode and chat integration tests

## Phase 4 — Moderation
- [ ] Evaluated multilingual moderation provider
- [ ] Flag evidence retention and expiry
- [ ] Report consolidation and case workflow
- [x] Moderator RBAC (backend enforced; tested in Node only)
- [x] Owner authentication, sessions, lockouts and Owner console
- [x] Manual moderator appointment, permission changes and revocation
- [x] Case opening from flags, assignment, notes, resolution and audit log
- [x] Temporary restrictions
- [ ] Moderator dashboard UI
- [ ] Verify migration 0003 and admin APIs in Wrangler and real D1
- [ ] Owner second factor
- [ ] Appeals and enforcement workflow

## Phase 5 — Live Support
- [ ] Support room coordination
- [ ] Staff assignment and notifications
- [ ] Screenshot upload validation and WebP re-encoding
- [ ] EXIF stripping and temporary cleanup
- [ ] Explicit evidence submission flow

## Phase 6 — Launch readiness
- [ ] Security review
- [ ] Abuse/rate limiting and Turnstile
- [ ] Accessibility and mobile QA
- [ ] Retention policy verification
- [ ] Production deployment checklist

## 2026-12-30
- Added moderator dashboard (/mod) and hourly expired-flag cleanup.
- Still to do: user reporting and screenshots, appeals, evidence download, new permissions, legal holds.
- Added in-chat user reporting (verified messages, one per conversation, 5 per day). Screenshots and report-evidence retention still to do.
- Added appeals (migration 0004; apply before deploying). Restrictions created earlier cannot be appealed in-app.
- Added audited evidence download (new evidence.download permission; evidence.review remains the view permission).
