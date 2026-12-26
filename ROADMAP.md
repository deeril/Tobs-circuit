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

Verified on 2026-12-25:

- `npm run lint` passes.
- `npm test` passes: 121 passed, 0 failed, 14 skipped when `DISPATCH_TEST_DATABASE_URL` is not configured.
- `npm run build` completes, with large-chunk warnings for the main bundle and MapLibre.
- GitHub Actions runs lint, tests, build, API smoke checks, and PostgreSQL integration tests against a disposable database.
- The production build and API smoke check pass for frontend serving, API health, admin login/session/CSRF/logout, and protected routes.
- Maintainability hotspots: `server.js` is about 6.7k lines and `src/App.jsx` is about 8.3k lines.

## Sprint 1 — Guardrails and reliability

Status: in progress.

- [x] Add this roadmap.
- [x] Add CI for lint, unit tests, build, and API smoke test.
- [x] Run PostgreSQL integration tests in CI against a disposable database.
- [ ] Add an admin-facing diagnostics endpoint with no secret values.
- [ ] Split the Super Admin dashboard out of the initial bundle.
- [x] Add a repeatable API smoke test.
- [ ] Document CI, smoke testing, and diagnostics in `README.md`.

Definition of done:

- A pull request cannot merge locally without lint, tests, build, and smoke passing.
- PostgreSQL dispatch tests run automatically in CI.
- An admin can see integration configuration status without exposing secrets.

## Sprint 2 — Core delivery flow confidence

- [x] Let admins refresh nearby available-rider results between deliveries and choose from all fresh candidates instead of defaulting to the active rider.
- [ ] Add an end-to-end test for the full delivery lifecycle using a disposable database.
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

## Product expansion — passenger ride-hailing

The current product is delivery dispatch. Keep passenger rides as a separate domain from delivery stops. Complete the scope decision before implementing ride-specific flows.

### Stage 0 — Product and operating model

- [x] Add passenger rides alongside delivery as distinct services; do not model passenger rides as delivery stops.
- [x] Choose Lagos, Nigeria as the first pilot city.
- [ ] Choose a bounded first service area within Lagos.
- [ ] Define supported vehicle classes, operating hours, service rules, and pilot capacity.
- [ ] Define fare rules, driver commission, cancellation/no-show rules, cash handling, and refund policy.
- [ ] Review local transport, insurance, driver screening, privacy, and tax requirements with qualified local advisors.
- [ ] Define pilot success metrics: completed-trip rate, request-to-match time, pickup ETA accuracy, cancellations, incidents, and support contacts.

### Stage 1 — Passenger trip foundation

- [x] Add a passenger-trip schema and status transition model separate from delivery stops, with pickup/drop-off coordinates, rider and driver identities, and an auditable event history.
- [x] Add passenger account registration and keep passenger ride APIs separate from existing dispatch operations.
- [x] Add independently configurable, disabled-by-default passenger pricing; do not reuse delivery rates.
- [ ] Build passenger booking: pickup/drop-off search, supported vehicle selection, fare estimate, request confirmation, and clear cancellation rules.
- [ ] Build the driver ride flow: online/available state, offer details, accept/decline, navigation, pickup, trip start/end, and cancellation/no-show handling.
- [ ] Implement reliable matching, offer timeouts, retry/reassignment, duplicate-request protection, and concurrency tests.
- [ ] Add passenger live tracking, pickup communication, trip receipts, and clear stale-location and network-loss states.

### Stage 2 — Mobile, payments, and safety

- [ ] Package the rider and driver experiences for Android and iOS, including push notifications and location behavior that works while the app is backgrounded.
- [ ] Integrate a suitable payment provider with an auditable ledger, idempotent payment webhooks, commissions, refunds, and reconciliation.
- [ ] Implement driver earnings and real payout processing; replace cashout and payment previews with verified transactions.
- [ ] Add ride safety tools: emergency assistance, trip sharing, incident reporting, and clear escalation to support.
- [ ] Add passenger and driver ratings, complaints, and review/moderation workflows.
- [ ] Complete store privacy disclosures, account/data deletion flows, reviewer access, and mobile permission explanations.

### Stage 3 — Operations and controlled pilot

- [ ] Replace Customers, Fleet Management, Payments, and Settings placeholders with the controls required by the launch operations team.
- [ ] Add support workflows for ride cancellations, payment disputes, safety reports, and account restrictions.
- [ ] Configure production monitoring, alerts, backups, restore drills, and operational on-call ownership.
- [ ] Test end-to-end on real devices and weak networks; run a closed pilot in one service area before opening wider access.
- [ ] Review pilot metrics and fix reliability and safety issues before expanding to additional areas or vehicle classes.

Definition of done:

- A passenger can request and pay for a ride, follow the assigned driver, complete the trip, and receive a receipt.
- A driver can reliably receive and complete trips, see recorded earnings, and receive supported payouts.
- Critical trip, payment, and safety events are auditable and covered by automated tests.
- Support and operations can investigate incidents and resolve common trip and payment problems.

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
