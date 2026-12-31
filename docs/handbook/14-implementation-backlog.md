# 1.0 Implementation Backlog

**Status:** Planned
**Last Updated:** 2026-12-31
**Owner:** Vörðr Project

This is the public milestone-level TODO list, ordered by dependencies. It is
not the existing developer-local `tasks/` directory, which stays ignored.
IDs below are roadmap references; do not assume they correspond to local
TASK numbers. Before starting a task, reconcile it with any existing local
task specification. Keep each implementation PR focused and use the checks
below as acceptance criteria. No box is checked until the work is merged and
its acceptance evidence is recorded.

See [roadmap](10-release-roadmap.md), [status](00-project-status.md),
[testing](13-testing-and-code-quality.md) and [ADR 0001](../adr/0001-local-administrator-and-session-revocation.md).

## v0.4.0 — Safe private remote access

- [x] **04-A — Baseline and characterization tests.** Pin the current working
  behavior before refactoring. Cover explicit camera start, permission denial,
  successful local/remote playback, peer-capacity rejection, peer leave,
  sign-out and revoked-session teardown. Test pending camera permission when a
  connection closes; tracks returned after closure must not remain active.
  Keep isolated test storage, fake media in CI and current loopback defaults.
  **Acceptance:** existing tests still pass, new relevant characterization
  tests reproduce the behavior, and no broad feature or dependency change.
  Evidence: [PR #21](https://github.com/teemulin/Vordr/pull/21),
  [main CI](https://github.com/teemulin/Vordr/actions/runs/51626323810)
  (10 backend tests and 5 Chromium tests passed), and
  [CodeQL](https://github.com/teemulin/Vordr/actions/runs/51626323950).
- [x] **04-B — Refactor browser camera module.** After 04-A, separate UI and
  status rendering, local media ownership/start/stop, and peer connection plus
  signaling lifecycle in small focused modules under `apps/web/src/`.
  Keep `main.ts`, protocol types, login and API behavior compatible; avoid a
  new UI framework or global state framework. Consider deduplicating message
  validation only where the existing shared protocol can express the contract
  without importing server code into the client. No remote-access change in
  this PR. **Acceptance:** tests demonstrate no behavior regressions,
  cleanup occurs on relevant lifecycle events including asynchronous races,
  typecheck/lint/build/backend/E2E pass, and diff review confirms scope.
  Evidence: [PR #22](https://github.com/teemulin/Vordr/pull/22),
  [main CI](https://github.com/teemulin/Vordr/actions/runs/51637405573)
  (10 backend tests and 6 Chromium tests passed), and
  [CodeQL](https://github.com/teemulin/Vordr/actions/runs/51637405255).
- [x] **04-C — Remote access ADR and threat model.** After 04-B, define
  explicitly authorized HTTPS deployment, canonical origin and proxy trust,
  local defaults, validated forwarded request metadata, cookie/CSP policy,
  session revocation, and expected WebRTC connection path. Specify the boundary
  between HTTP/WebSocket signaling and media; document operator consent/visible
  camera indicators and what session teardown can and cannot guarantee for
  modified clients. Review before implementation; do not introduce independent
  viewer accounts or a central video relay as implied MVP requirements.
  **Acceptance:** reviewed ADR with allowed/denied access, trust assumptions,
  privacy and network constraints, and testable success/failure scenarios.
  Decision specification: [ADR 0002](../adr/0002-private-https-reverse-proxy.md).
  Evidence: [PR #23](https://github.com/teemulin/Vordr/pull/23), explicit
  maintainer design acceptance, approving review, [main CI](https://github.com/teemulin/Vordr/actions/runs/51642654447)
  (10 backend tests, 6 Chromium tests), and [CodeQL](https://github.com/teemulin/Vordr/actions/runs/51642654414).
- [x] **04-D — Implement and test HTTPS proxy support.** After 04-C, make
  remote mode explicit and fail closed; local mode remains working without
  deployment services. Keep server binding restricted to loopback in supported
  reverse-proxy deployment. Validate configured origin and proxy boundary for
  HTTP and WebSocket requests; maintain secure cookies, rate limiting,
  security headers and revocable sessions. Test permitted deployment, rejected
  origins/unauthenticated requests, spoofed forwarding metadata and revocation.
  **Acceptance:** local regressions and proxy-mode integration tests pass;
  no public listener, auth bypass, sensitive logs or blanket origin allowances.
  Evidence: [PR #24](https://github.com/teemulin/Vordr/pull/24),
  [main CI](https://github.com/teemulin/Vordr/actions/runs/51648773476)
  (70 backend tests and 6 Chromium tests passed), and
  [CodeQL](https://github.com/teemulin/Vordr/actions/runs/51648772779).
- [ ] **04-E — Private Tailscale Serve pilot.** After 04-D, document a private
  HTTPS deployment with authorized devices, not public sharing. Record the
  exact tested OS/browser/network configurations and verified installation steps.
  Use a non-identifying hostname because TLS certificate names can appear in
  public certificate-transparency logs (see vendor documentation).
  On a real phone and a separate computer, one operator signs into both peers;
  explicitly start the camera, film a moving inanimate object and verify fresh
  remotely rendered frames for at least 5 minutes. Exercise permission
  denial, phone lock/background, network interruption, peer disconnect,
  sign-out and restart. A loss must be visible to the viewer; no frozen image
  may be presented as live. Recovery must be clear (manual restart is
  acceptable if documented), and normal clients must stop camera/media on
  teardown. Verify unauthorized devices cannot reach the private deployment;
  test application-level rejection without exposing ports or private data.
  **Acceptance:** a recorded pass/fail matrix of actual device tests, proof of
  secure HTTPS/WSS and streaming separately, no credentials or private footage
  in reports, reviewed deployment guide and green CI.
  Candidate procedure: [private Tailscale Serve pilot](15-private-access-pilot.md).
  Actual device evidence is still pending.
- [ ] **04-F — Release stable v0.4.0.** All 04 tasks complete; review scope, support
  limitations, security checks, clean install instructions, current version
  and changelog/release notes. **Acceptance:** reviewed CI and actual
  two-device acceptance evidence on the release candidate; no unresolved
  release-blocking security/functional issue. The v0.4.0-rc.1 evaluation
  candidate does not complete this task; actual 04-E evidence is still required.

## v0.5.0 — Connectivity and reliability

- [ ] **05-A — Connection lifecycle and recovery.** Separate and test camera,
  signaling and peer states; represent connected, connecting, interrupted,
  disconnected and failed clearly. Validate cleanup of tracks, listeners,
  timers and peer connections across reload, peer leave, session expiration,
  repeated attempts and loss/recovery. Avoid silent background reactivation of
  the camera. **Acceptance:** automated tests cover the transitions and
  real-device tests show honest live/loss status and documented recovery.
- [ ] **05-B — WebRTC network compatibility decision.** Measure supported
  direct connectivity with the chosen deployment path on distinct networks.
  Determine whether explicit ICE configuration, STUN or TURN is needed; assess
  addresses/metadata disclosed, credentials, relay cost and self-hosting.
  Do not hard-code an external relay or enable an unapproved paid service.
  **Acceptance:** reviewed decision and support matrix with reproducible
  outcomes, including a clear failure for unsupported paths. If a relay is
  separately approved, require authentication and a verified privacy model.
- [ ] **05-C — Validate Cloudflare Tunnel as a second option.** After 05-A/B,
  evaluate a private/restricted-access deployment and verify origin/trust,
  credentials, authentication, cookies and HTTPS/WSS, plus actual media
  connectivity. Cloudflare's HTTP proxy alone is not proof of media delivery.
  If not viable under defined security/cost constraints, document the blocker
  and get explicit scope approval rather than advertise support.
  **Acceptance:** repeatable two-device testing and reviewed operator guide,
  or reviewed deferral recorded in roadmap and limitations.
- [ ] **05-D — Release v0.5.0.** All applicable 05 gates pass; local and private
  deployment regressions pass on supported paths. **Acceptance:** reviewed
  repeatability and clear limitations, release notes and CI.

## v0.9.0 — Release candidate

- [ ] **09-A — Reproducible deployment and data lifecycle.** Test clean setup,
  local administrator provisioning, startup/shutdown, stable database location,
  backups/restoration, upgrade and rollback. Evaluate a container package if
  it simplifies supported server deployment without requiring hardware access
  from the server. No secret defaults or exposed database. **Acceptance:**
  repeatable documented installation on the declared host platforms.
- [ ] **09-B — Device and browser acceptance matrix.** Define supported
  sender/viewer browsers and host operating systems; test the supported phone
  and desktop combinations with real camera permission, fresh playback,
  lock/background, loss, re-entry and teardown. Check small-screen usability
  and accessible status/error feedback. Desktop Chromium CI is not evidence
  of mobile Safari or any other untested browser. **Acceptance:** recorded
  device/browser/network pass matrix and explicit unsupported combinations.
- [ ] **09-C — Security, quality and operations review.** Revisit ADR and
  deployment assumptions; check session expiry/revocation, origin validation,
  network exposure, resource limits, log privacy and dependency vulnerabilities.
  Add lockfile-based dependency audits to CI if not already present; review
  production advisories, retain typecheck, lint, build, backend and Chromium
  E2E. Document known risks and resolve release blockers without weakening
  controls. **Acceptance:** independent review or documented maintainer
  review, CI evidence, no unresolved high/critical release blockers.
- [ ] **09-D — Release candidate and stabilization.** README, status,
  architecture, supported setup, troubleshooting, version metadata and release
  notes agree; no unsupported security or platform claims. **Acceptance:**
  a reviewed release candidate, reproducible clean installation and evidence
  for every 1.0 acceptance criterion.

## v1.0.0 — Stable MVP

- [ ] **10-A — Final go/no-go.** Verify one operator, one explicitly started
  camera and one authorized viewer on two browsers; secure private access,
  clear connection state and teardown, working documented installer,
  repeatable CI, security review and supported-device evidence. Check
  roadmap and backlog; any deferred scope has explicit approval.
- [ ] **10-B — Publish 1.0 after review.** Tag only the verified reviewed
  release commit and publish release notes with support and privacy
  limitations. Keep rollback steps documented.

## Verification for each implementation PR

- Run relevant tests plus `pnpm typecheck`, `pnpm exec tsc -p tsconfig.test.json`,
  `pnpm lint`, `pnpm build`, `pnpm test`, and `pnpm test:e2e` when the browser
  path or behavior is affected. Reproduce relevant regressions before fixing.
- Review `git diff --check` and final diff; use small logical commits,
  topic branches and reviewed PRs only. Update docs/ADRs and this checklist
  when appropriate. Do not claim real-device coverage from CI fake media.
- Keep local task files, secrets, private AI tooling and personal data out of
  the public repository. Share only anonymized, reproducible lessons.

## References

- [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)
- [Tailscale HTTPS and certificate transparency](https://tailscale.com/docs/how-to/set-up-https-certificates)
- [WebRTC connectivity protocols](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Protocols)
- [Cloudflare Tunnel fundamentals](https://developers.cloudflare.com/tunnel/concepts/)
