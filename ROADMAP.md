# DropLag stabilization roadmap

This document tracks the work needed to make the existing DropLag app more reliable, faster, and easier to change before adding major new product features.

## Quality target

> A business can create a delivery, find and assign a reliable rider, track it live on a phone, complete it with verified proof, and everyone gets correct updates — even on weak networks — without support intervention.

We will measure progress using:

- Delivery assignment success rate.
- Time from delivery creation to rider acceptance.
- Percentage of stale or missing GPS updates.
- Delivery completion rate.
- API error rate and outage recovery.
- Mobile load time and battery behaviour.
- Support tickets caused by confusing UI or failed updates.

## Current baseline

Verified on 2026-12-20:

- `npm run lint` passes.
- `npm test` passes: 108 passed, 0 failed, 14 skipped. PostgreSQL integration tests are skipped unless `DISPATCH_TEST_DATABASE_URL` is configured.
- `npm run build` completes, with large-chunk warnings for the main bundle and MapLibre.
- Local smoke check passed for frontend serving, API health, admin login/session/CSRF/logout, protected routes, geocoding, and Socket.IO handshake.
- Maintainability hotspots: `server.js` is about 6.7k lines and `src/App.jsx` is about 8.3k lines.

## Sprint 1 — Guardrails and reliability

Status: in progress.

- [x] Add this roadmap.
- [ ] Add CI for lint, unit tests, build, and API smoke test.
- [ ] Run PostgreSQL integration tests in CI against a disposable database.
- [ ] Add an admin-facing diagnostics endpoint with no secret values.
- [ ] Split the Super Admin dashboard out of the initial bundle.
- [ ] Add a repeatable local API smoke test.
- [ ] Document CI, smoke testing, and diagnostics in `README.md`.

Definition of done:

- A pull request cannot merge locally without lint, tests, build, and smoke passing.
- PostgreSQL dispatch tests run automatically in CI.
- An admin can see integration configuration status without exposing secrets.

## Sprint 2 — Core delivery flow confidence

- [ ] Add an end-to-end test for the full delivery lifecycle using a disposable database.
- [x] Let admins refresh nearby available-rider results between deliveries and choose from all fresh candidates instead of defaulting to the active rider.
- [ ] Cover concurrent offer acceptance, expiry, rejection, cancellation, reassignment, and stale GPS.
- [ ] Add audit records for assignment, pickup, proof, completion, cancellation, and reassignment events.
- [ ] Validate weak-network retry and idempotency behaviour under simulated failures.
- [ ] Add a staging environment with production-like environment variable validation.

Definition of done:

- The main dispatch loop can be exercised automatically from creation to proof of delivery.
- Critical state changes are traceable by admin/support staff.

## Sprint 3 — Mobile and performance

- [ ] Lazy-load non-critical panels and large dependencies.
- [ ] Reduce the main JavaScript bundle and track bundle size in CI.
- [ ] Add error boundaries around major dashboard surfaces.
- [ ] Improve offline, retry, stale-GPS, and permission-denied states.
- [ ] Test on low-end Android phones, Safari, background tabs, and locked screens.

Definition of done:

- The rider dashboard remains usable on weak networks and after app resume.
- No single component error produces a blank screen.

## Sprint 4 — Maintainability

- [ ] Split `server.js` into domain routers and services without changing API behaviour.
- [ ] Split `src/App.jsx` into feature folders, hooks, and shared components.
- [ ] Add shared request/response validation for API boundaries.
- [ ] Centralize error handling and logging.
- [ ] Keep existing tests green throughout the refactor.

Definition of done:

- New features can be added without editing multi-thousand-line files.
- Routes and features have clear ownership.

## Sprint 5 — Operations and security

- [ ] Add error tracking and structured server logs.
- [ ] Add uptime monitoring and alerts for failed integrations.
- [ ] Document database backups and restore procedures.
- [ ] Add access logs for encrypted rider PII and payout details.
- [ ] Document encryption key rotation.
- [ ] Review CORS, CSRF, rate limits, and privileged-account protection in staging.

Definition of done:

- Production failures are detected before users report them.
- Sensitive data access is auditable.

## Product ideas after stabilization

High value:

- Customer tracking link with limited, token-based data.
- Dispatcher analytics: offers sent, accepted, rejected, expired, and average pickup time.
- Rider earnings summary.
- Proof-of-delivery history with privacy controls.
- One-click reassignment when a rider fails to pick up.

Do not prioritize yet:

- OR-Tools optimization.
- Automated payouts.
- SMS notifications.
- Cross-business batch assignment.
- Large visual redesign.

Those require prerequisite data fields, consent flows, and operational policies that are not yet present.

## Working rules

- Prefer small, testable changes over rewrites.
- Keep API behaviour stable while refactoring internals.
- Never commit secrets or production database URLs.
- Run `npm run lint`, `npm test`, `npm run build`, and `npm run smoke` before major merges.
- Use a disposable PostgreSQL database for `npm run test:pg`; never the application database.
