# Chattie Development Instructions

Priority: this file governs implementation decisions.

1. Preserve Chattie's product philosophy: anonymous to other users, internally accountable, ephemeral ordinary conversations.
2. Use Cloudflare Workers, D1, Durable Objects, and vanilla JavaScript. Do not introduce React or WebRTC.
3. Do not create persistent ordinary message storage or a persistent session-history table.
4. Enforce two-second per-user slowmode server-side in the active conversation Durable Object.
5. Keep Login Codes secret from staff and owner. Store only a verifier; never log the code.
6. Never treat a one-time recovery URL as proof of ownership. Verify ownership first.
7. Do not automatically permanently ban based only on an automated classifier.
8. Preserve only relevant evidence explicitly flagged or submitted for moderation.
9. Do not store raw device identifiers or stable browser fingerprints.
10. Enforce all permissions on the backend.
11. Use current, verified Cloudflare APIs and package versions.
12. Do not claim incomplete features are implemented.
13. Inspect existing files before changing an existing repository. Avoid unrelated rewrites.
14. Keep the frontend mobile-first, accessible, lightweight, and free of unnecessary trackers or ads.
15. Update progress.md and CHANGELOG.md as implementation proceeds.
